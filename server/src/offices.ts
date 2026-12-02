import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, parseAmount } from './money.js';

// المكاتب (المرحلة 4د-1، لوحة Office.dc.html): البيانات، الرصيد الافتتاحي، ونسبة العمولة بسجلها.
// القواعد (العملة لا تتغير، قفل الرصيد الافتتاحي، الحذف لمكتب بلا حركات، تاريخ سريان النسبة)
// تفرضها القاعدة في migration 0021 (MD028). حركات المكتب تُسجَّل من نموذج الحوالة (4د-2، migration 0023) وتظهر هنا في الكشف.

/** حساب المكتب بالدولار فقط (قرار 02/12/2026، يحل محل عملات اللوحة). تفرضه القاعدة أيضاً (0024). */
export const OFFICE_CURRENCIES = ['USD'] as const;

const uuid = z.string().uuid();
const amountInput = z.union([z.string().max(40), z.number()]).optional();
const day = z.string().max(10).optional();
const officeBody = z.object({
  name: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).nullish(),
  /** عند الإضافة فقط. */
  currency: z.string().trim().max(10).optional(),
  /** نسبة العمولة الأولى، عند الإضافة فقط. */
  pct: amountInput,
  /** الرصيد الافتتاحي: مبلغ موجب مع «له» أو «عليه»، وتاريخه. */
  opening: amountInput,
  side: z.enum(['له', 'عليه']).default('له'),
  openingDate: day,
});
const rateBody = z.object({ pct: amountInput, from: day });
const activeBody = z.object({ active: z.boolean() });
const portalBody = z.object({ enabled: z.boolean() });
const portalOpen = z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) });

/** حدّ محاولات فتح الصفحة الخارجية لكل عنوان: يمنع تجربة الرموز. */
const PORTAL_LIMIT = 60;
const PORTAL_WINDOW_MS = 60_000;
const portalHits = new Map<string, { count: number; resetAt: number }>();
function allowPortal(ip: string): boolean {
  const now = Date.now();
  if (portalHits.size > 5000) for (const [key, hit] of portalHits) if (hit.resetAt <= now) portalHits.delete(key);
  const hit = portalHits.get(ip);
  if (!hit || hit.resetAt <= now) {
    portalHits.set(ip, { count: 1, resetAt: now + PORTAL_WINDOW_MS });
    return true;
  }
  hit.count += 1;
  return hit.count <= PORTAL_LIMIT;
}
/** للاختبارات: يصفّر عدّاد المحاولات. */
export const resetPortalLimit = () => portalHits.clear();

class InputError extends Error {}

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });
const isDay = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const PCT = /^\d{1,3}(\.\d{1,2})?$/;

/** نسبة بين 0 و100 بخانتين عشريتين على الأكثر، أو null. */
function readPct(input: unknown): string | null {
  const text = String(input ?? '').replace(/[,\s%]/g, '');
  if (!PCT.test(text) || Number(text) > 100) return null;
  return text;
}

const SELECT_OFFICES = `
  SELECT o.id, o.name, o.phone, o.currency, o.is_active AS active,
         to_char(o.created_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS "createdAt",
         o.opening_balance::text AS "openingBalance", to_char(o.opening_date, 'YYYY-MM-DD') AS "openingDate",
         office_has_movements(o.id) AS "hasMovements",
         b.balance::text AS balance,
         trim_scale(office_rate_at(o.id, (now() AT TIME ZONE 'Asia/Jerusalem')::date))::text AS pct,
         (SELECT json_agg(json_build_object('pct', trim_scale(r.rate)::text, 'from', to_char(r.effective_from, 'YYYY-MM-DD'))
                          ORDER BY r.effective_from)
          FROM office_commission_rates r WHERE r.office_id = o.id) AS rates,
         -- صفحة المكتب الخارجية (4هـ)
         (SELECT json_build_object('token', pt.token, 'enabled', pt.enabled,
                   'createdAt', to_char(pt.token_at AT TIME ZONE 'Asia/Jerusalem', 'DD/MM/YYYY'),
                   'lastVisit', to_char(pt.last_visit_at AT TIME ZONE 'Asia/Jerusalem', 'DD/MM/YYYY HH24:MI'))
          FROM office_portals pt WHERE pt.office_id = o.id) AS portal,
         -- كشف الحساب: حركات الحوالات السارية (الملغاة ينعكس أثرها فلا تظهر)، الأقدم أولاً
         COALESCE((SELECT json_agg(json_build_object(
                     'id', m.id, 'kind', lower(m.kind::text), 'date', to_char(m.business_date, 'YYYY-MM-DD'),
                     'number', g.number, 'amount', m.amount::text,
                     'source', m.source_amount::text, 'sourceCurrency', m.source_currency,
                     'pct', trim_scale(m.commission_rate)::text, 'commission', m.commission::text,
                     'rate', trim_scale(m.rate)::text,
                     'account', x.account, 'party', x.party, 'toOffice', COALESCE(x.to_office, false))
                     ORDER BY m.movement_at, m.id)
                   FROM office_movements m
                   JOIN operation_groups g ON g.id = m.group_id
                   LEFT JOIN LATERAL (
                     SELECT p.name || ' – ' || a.name AS account, t.party_name AS party, (m.kind = 'OUT' AND t.office_id = m.office_id) AS to_office
                     FROM transfers t
                     JOIN account_currencies ac ON ac.id = COALESCE(t.source_account_currency_id, t.destination_account_currency_id)
                     JOIN accounts a ON a.id = ac.account_id
                     JOIN providers p ON p.id = a.provider_id
                     WHERE t.group_id = m.group_id AND t.type::text = m.kind::text
                     ORDER BY t.id LIMIT 1) x ON true
                   WHERE m.office_id = o.id AND m.cancelled_at IS NULL), '[]'::json) AS moves
  FROM offices o
  JOIN v_office_balances b ON b.office_id = o.id`;

export function registerOffices(app: FastifyInstance, pool: Pool): void {
  async function guarded<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof InputError) {
        await fail(reply, 400, 'INVALID_INPUT', error.message);
        return undefined;
      }
      throw error;
    }
  }
  const today = async () =>
    (await pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today")).rows[0]!.today;

  /** الاسم ثم تكراره، بنصوص اللوحة. */
  async function readName(raw: string, exceptId: string | null): Promise<string> {
    const name = raw.replace(/\s+/g, ' ');
    if (!name) throw new InputError('اكتب اسم المكتب.');
    const taken = await pool.query('SELECT 1 FROM offices WHERE name = $1 AND id IS DISTINCT FROM $2', [name, exceptId]);
    if (taken.rowCount) throw new InputError('يوجد مكتب بنفس الاسم.');
    return name;
  }
  /** الرصيد الافتتاحي: رقم موجب (أو فارغ = صفر) مع له/عليه، وتاريخ ليس في المستقبل. يعيده بإشارته. */
  async function readOpening(body: z.infer<typeof officeBody>): Promise<{ balance: string; date: string }> {
    const amount = parseAmount(body.opening);
    if (amount === null || compareAmounts(amount, '0') < 0) {
      throw new InputError('الرصيد الافتتاحي يجب أن يكون رقماً موجباً، واختر له أو عليه.');
    }
    const now = await today();
    const date = body.openingDate || now;
    if (!isDay(date)) throw new InputError('أدخل تاريخ الرصيد الافتتاحي.');
    if (date > now) throw new InputError('تاريخ الرصيد الافتتاحي لا يكون في المستقبل.');
    const zero = compareAmounts(amount, '0') === 0;
    return { balance: body.side === 'عليه' && !zero ? `-${amount}` : amount, date };
  }

  // كل المكاتب بأرصدتها ونسبها وحركات كشفها.
  app.get('/api/offices', { preHandler: requireAuth }, async () => {
    const [offices, now] = await Promise.all([pool.query(`${SELECT_OFFICES} ORDER BY o.created_at, o.id`), today()]);
    return { today: now, currencies: OFFICE_CURRENCIES, offices: offices.rows };
  });

  app.post('/api/offices', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = officeBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, async () => {
      const name = await readName(body.name, null);
      if (body.currency && body.currency !== 'USD') throw new InputError('حساب المكتب بالدولار فقط.');
      const pct = readPct(body.pct === undefined || String(body.pct).trim() === '' ? '0' : body.pct);
      if (pct === null) throw new InputError('نسبة العمولة يجب أن تكون بين 0 و100.');
      const opening = await readOpening(body);
      const id = await withTransaction(pool, request.user!.id, async (client) => {
        const created = await client.query<{ id: string }>(
          'INSERT INTO offices (name, phone, currency, opening_balance, opening_date) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [name, body.phone ?? null, 'USD', opening.balance, opening.date],
        );
        // النسبة الأولى تسري من تاريخ الرصيد الافتتاحي: تغطي كل حوالات المكتب
        await client.query('INSERT INTO office_commission_rates (office_id, rate, effective_from) VALUES ($1, $2, $3)', [
          created.rows[0]!.id, pct, opening.date,
        ]);
        return created.rows[0]!.id;
      });
      reply.code(201);
      return { id, name };
    });
  });

  // تعديل البيانات: الاسم والجوال، والرصيد الافتتاحي وتاريخه ما دام المكتب بلا حركات. العملة لا تتغير.
  app.patch<{ Params: { id: string } }>('/api/offices/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = officeBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, async () => {
      const name = await readName(body.name, request.params.id);
      // الرصيد الافتتاحي يُرسل فقط ما دام مفتوحاً للتعديل. إن أُرسل وهو مقفل ترفضه القاعدة (MD028).
      const opening = body.opening === undefined && body.openingDate === undefined ? null : await readOpening(body);
      const updated = await withTransaction(pool, request.user!.id, (client) =>
        opening
          ? client.query('UPDATE offices SET name = $2, phone = $3, opening_balance = $4, opening_date = $5 WHERE id = $1', [
              request.params.id, name, body.phone ?? null, opening.balance, opening.date,
            ])
          : client.query('UPDATE offices SET name = $2, phone = $3 WHERE id = $1', [request.params.id, name, body.phone ?? null]),
      );
      if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
      return { id: request.params.id, name };
    });
  });

  // نسبة جديدة بتاريخ سريان (اليوم أو بعده، وبعد آخر تاريخ). الحوالات السابقة تبقى بنسبتها.
  app.post<{ Params: { id: string } }>('/api/offices/:id/rate', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = rateBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, async () => {
      const pct = readPct(body.pct);
      if (pct === null) throw new InputError('اكتب نسبة بين 0 و100.');
      if (!isDay(body.from)) throw new InputError('اختر تاريخ السريان.');
      const from = body.from;
      const last = await pool.query<{ exists: boolean; last: string | null; shown: string | null }>(
        `SELECT EXISTS (SELECT 1 FROM offices WHERE id = $1) AS exists,
                max(effective_from)::text AS last, to_char(max(effective_from), 'DD/MM/YYYY') AS shown
         FROM office_commission_rates WHERE office_id = $1`,
        [request.params.id],
      );
      if (!last.rows[0]!.exists) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
      if (from < (await today())) throw new InputError('تاريخ السريان يكون اليوم أو بعده.');
      if (last.rows[0]!.last && from <= last.rows[0]!.last) throw new InputError(`تاريخ السريان يجب أن يكون بعد ${last.rows[0]!.shown}.`);
      await withTransaction(pool, request.user!.id, (client) =>
        client.query('INSERT INTO office_commission_rates (office_id, rate, effective_from) VALUES ($1, $2, $3)', [request.params.id, pct, from]),
      );
      reply.code(201);
      return { id: request.params.id, pct, from };
    });
  });

  // الإيقاف بدل الحذف: المكتب الموقوف لا يظهر في قوائم المكاتب عند تسجيل الحوالات، ورصيده وكشفه يبقيان.
  app.post<{ Params: { id: string } }>('/api/offices/:id/active', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = activeBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query('UPDATE offices SET is_active = $2 WHERE id = $1', [request.params.id, parsed.data.active]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    return { id: request.params.id, active: parsed.data.active };
  });

  // ───────────── صفحة المكتب الخارجية (4هـ) ─────────────
  // رابط جديد: يتوقف الرابط الحالي فوراً. الرمز تولّده القاعدة.
  app.post<{ Params: { id: string } }>('/api/offices/:id/portal/link', { preHandler: requireAuth }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query<{ token: string }>("UPDATE office_portals SET token = '' WHERE office_id = $1 RETURNING token", [request.params.id]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    reply.code(201);
    return { id: request.params.id, token: updated.rows[0]!.token };
  });

  // «عرض الصفحة»: إيقاف أو تفعيل دون تغيير الرابط.
  app.post<{ Params: { id: string } }>('/api/offices/:id/portal', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = portalBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query('UPDATE office_portals SET enabled = $2 WHERE office_id = $1', [request.params.id, parsed.data.enabled]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    return { id: request.params.id, enabled: parsed.data.enabled };
  });

  // الصفحة نفسها: بلا تسجيل دخول، بالرمز فقط. الرمز في جسم الطلب لا في العنوان، حتى لا يدخل سجلات الخادم.
  // للمكتب الصافي فقط: لا نسبة العمولة، ولا المبلغ قبل الخصم، ولا أسماء حساباتنا (اسم الجهة فقط).
  app.post('/api/portal', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow').header('Referrer-Policy', 'no-referrer');
    if (!allowPortal(request.ip)) return fail(reply, 429, 'TOO_MANY', 'محاولات كثيرة. تُعاد المحاولة بعد دقيقة.');
    const parsed = portalOpen.safeParse(request.body ?? {});
    // رمز خاطئ أو صفحة موقوفة: الرد نفسه، فلا يُعرف أيهما
    const closed = () => fail(reply, 404, 'NOT_FOUND', 'هذه الصفحة غير متاحة حالياً. للاستفسار تواصلوا مع مكتب المدينة.');
    if (!parsed.success) return closed();
    // «آخر زيارة من المكتب»: معاينة موظف مسجّل الدخول لا تُحسب زيارة
    const visit = await pool.query<{ id: string }>(
      request.user
        ? 'SELECT office_id AS id FROM office_portals WHERE token = $1 AND enabled'
        : 'UPDATE office_portals SET last_visit_at = now() WHERE token = $1 AND enabled RETURNING office_id AS id',
      [parsed.data.token],
    );
    if (!visit.rowCount) return closed();
    const data = await pool.query(
      `SELECT o.name, o.currency, o.opening_balance::text AS "openingBalance", to_char(o.opening_date, 'YYYY-MM-DD') AS "openingDate",
              b.balance::text AS balance,
              (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today,
              to_char(now() AT TIME ZONE 'Asia/Jerusalem', 'DD/MM/YYYY HH24:MI') AS updated,
              COALESCE((SELECT json_agg(json_build_object(
                          'kind', lower(m.kind::text), 'date', to_char(m.business_date, 'YYYY-MM-DD'), 'number', g.number,
                          'amount', m.amount::text,
                          -- بعملة أخرى: الصافي بتلك العملة وسعر الصرف (الوارد بعد خصم العمولة)
                          'other', CASE WHEN m.rate IS NULL THEN NULL ELSE (m.source_amount - m.commission)::text END,
                          'otherCurrency', CASE WHEN m.rate IS NULL THEN NULL ELSE m.source_currency END,
                          'rate', trim_scale(m.rate)::text,
                          'via', x.provider,
                          -- ما سلّمناه لغير المكتب من رصيده: اسم المستلم
                          'party', CASE WHEN m.kind = 'OUT' AND NOT COALESCE(x.to_office, false) THEN x.party END)
                          ORDER BY m.movement_at, m.id)
                        FROM office_movements m
                        JOIN operation_groups g ON g.id = m.group_id
                        LEFT JOIN LATERAL (
                          SELECT p.name AS provider, t.party_name AS party, t.office_id = m.office_id AS to_office
                          FROM transfers t
                          JOIN account_currencies ac ON ac.id = COALESCE(t.source_account_currency_id, t.destination_account_currency_id)
                          JOIN accounts a ON a.id = ac.account_id
                          JOIN providers p ON p.id = a.provider_id
                          WHERE t.group_id = m.group_id AND t.type::text = m.kind::text
                          ORDER BY t.id LIMIT 1) x ON true
                        WHERE m.office_id = o.id AND m.cancelled_at IS NULL), '[]'::json) AS moves
       FROM offices o JOIN v_office_balances b ON b.office_id = o.id
       WHERE o.id = $1`,
      [visit.rows[0]!.id],
    );
    return data.rows[0];
  });

  // الحذف لمكتب بلا حركات فقط (تفرضه القاعدة: MD028).
  app.delete<{ Params: { id: string } }>('/api/offices/:id', { preHandler: requireAuth }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    const deleted = await withTransaction(pool, request.user!.id, (client) =>
      client.query('DELETE FROM offices WHERE id = $1', [request.params.id]),
    );
    if (!deleted.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المكتب غير موجود.');
    return reply.code(204).send();
  });
}
