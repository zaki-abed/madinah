import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool, type PoolClient } from './db.js';
import { compareAmounts, parseAmount, sumAmounts } from './money.js';

// الزبائن (المرحلة 4أ): لوحة Clients.dc.html وبطاقة «بيانات الزبون» من Customer.dc.html.
// القواعد (الحذف لزبون بلا حركات، الزبون الموقوف، قفل الدين الافتتاحي) تفرضها القاعدة في migration 0016.
// الدين من الحوالة وسداده (4ب) يُسجَّلان من نموذج الحوالة، وهنا كشف حساب الزبون.

/** عملات دين الزبون بترتيب اللوحات. دين الجنيه يُسجَّل بالدولار. */
export const DEBT_CURRENCIES = ['USD', 'ILS', 'JOD', 'EUR'] as const;

const uuid = z.string().uuid();
const customerBody = z.object({
  name: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).default(''),
  work: z.string().trim().max(120).nullish(),
  address: z.string().trim().max(200).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  /** الدين الافتتاحي لكل عملة. العملة غير المذكورة (أو بمبلغ فارغ) بلا دين افتتاحي. */
  openings: z
    .array(
      z.object({
        currency: z.enum(DEBT_CURRENCIES),
        amount: z.union([z.string().max(40), z.number()]).optional(),
        date: z.string().max(10).optional(),
      }),
    )
    .max(DEBT_CURRENCIES.length)
    .default([]),
});
const activeBody = z.object({ active: z.boolean() });
const unifyBody = z.object({
  /** العملات المختارة للتوحيد، وسعر كل منها (العملة لكل 1 دولار). */
  currencies: z
    .array(z.object({ currency: z.enum(['ILS', 'JOD', 'EUR']), rate: z.union([z.string().max(40), z.number()]).optional() }))
    .max(3)
    .default([]),
  /** المجموع المتفق عليه مع الزبون بالدولار: دين الدولار بعد التوحيد. */
  agreed: z.union([z.string().max(40), z.number()]).optional(),
  notes: z.string().trim().max(1000).nullish(),
});

class InputError extends Error {}

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

interface Opening {
  currency: string;
  amount: string;
  date: string;
}

const SELECT_CUSTOMERS = `
  SELECT c.id, c.full_name AS name, c.phone, c.work, c.address, c.notes, c.is_active AS active,
         to_char(c.created_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS "createdAt",
         customer_has_movements(c.id) AS "hasMovements",
         COALESCE((SELECT json_agg(json_build_object('currency', b.currency, 'amount', b.balance::text,
                                                     'oldest', to_char(b.oldest_date, 'YYYY-MM-DD')))
                   FROM v_customer_balances b WHERE b.customer_id = c.id AND b.balance > 0), '[]'::json) AS debts,
         COALESCE((SELECT json_agg(json_build_object('currency', d.currency, 'amount', d.amount::text,
                                                     'date', to_char(d.opening_date, 'YYYY-MM-DD'),
                                                     'locked', customer_currency_has_movements(c.id, d.currency)))
                   FROM customer_opening_debts d WHERE d.customer_id = c.id), '[]'::json) AS openings,
         lt.date AS "lastDate", lt.number AS "lastNumber",
         (SELECT json_build_object('date', to_char(m.business_date, 'YYYY-MM-DD'),
                                   'kind', CASE m.kind WHEN 'DEBT' THEN 'debt' WHEN 'PAYMENT' THEN 'pay' ELSE 'unify' END,
                                   'amount', m.amount::text, 'currency', m.currency,
                                   'sourceAmount', m.source_amount::text)
          FROM customer_debt_movements m
          WHERE m.customer_id = c.id AND m.cancelled_at IS NULL
          ORDER BY m.movement_at DESC, m.id DESC LIMIT 1) AS "lastDebt"
  FROM customers c
  LEFT JOIN LATERAL (
    SELECT to_char(t.business_date, 'YYYY-MM-DD') AS date, g.number
    FROM transfers t JOIN operation_groups g ON g.id = t.group_id
    WHERE t.customer_id = c.id AND t.cancelled_at IS NULL
    ORDER BY t.transfer_at DESC, t.id DESC LIMIT 1
  ) lt ON true`;

export function registerCustomers(app: FastifyInstance, pool: Pool): void {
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

  /** الاسم ثم الجوال ثم تكرار الاسم ثم الدين الافتتاحي، بترتيب رسائل اللوحة. */
  async function readBody(body: z.infer<typeof customerBody>, exceptId: string | null) {
    const name = body.name.replace(/\s+/g, ' ');
    if (!name) throw new InputError('اكتب اسم الزبون.');
    if (!body.phone) throw new InputError('اكتب رقم الجوال أو الواتساب.');
    const taken = await pool.query('SELECT 1 FROM customers WHERE full_name = $1 AND id IS DISTINCT FROM $2', [name, exceptId]);
    if (taken.rowCount) throw new InputError('يوجد زبون بنفس الاسم.');

    const now = await today();
    const openings: Opening[] = [];
    for (const row of body.openings) {
      if (row.amount === undefined || String(row.amount).trim() === '') continue;
      const amount = parseAmount(row.amount);
      if (amount === null || compareAmounts(amount, '0') <= 0) {
        throw new InputError(`الدين الافتتاحي بـ ${row.currency} يجب أن يكون رقماً موجباً.`);
      }
      if (openings.some((o) => o.currency === row.currency)) throw new InputError('البيانات المدخلة غير صالحة.');
      const date = row.date ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
        throw new InputError(`أدخل تاريخ الدين الافتتاحي بـ ${row.currency}.`);
      }
      if (date > now) throw new InputError('تاريخ الدين الافتتاحي لا يكون في المستقبل.');
      openings.push({ currency: row.currency, amount, date });
    }
    return { name, openings };
  }

  /** يطابق الديون الافتتاحية المحفوظة مع المطلوبة. الصف غير المتغيّر لا يُلمس، فلا يصطدم بالقفل. */
  async function syncOpenings(client: PoolClient, customerId: string, wanted: Opening[]) {
    const current = await client.query<Opening>(
      `SELECT currency, amount::text AS amount, to_char(opening_date, 'YYYY-MM-DD') AS date
       FROM customer_opening_debts WHERE customer_id = $1`,
      [customerId],
    );
    for (const old of current.rows) {
      const next = wanted.find((o) => o.currency === old.currency);
      if (!next) {
        await client.query('DELETE FROM customer_opening_debts WHERE customer_id = $1 AND currency = $2', [customerId, old.currency]);
      } else if (compareAmounts(next.amount, old.amount) !== 0 || next.date !== old.date) {
        await client.query(
          'UPDATE customer_opening_debts SET amount = $3, opening_date = $4 WHERE customer_id = $1 AND currency = $2',
          [customerId, old.currency, next.amount, next.date],
        );
      }
    }
    for (const next of wanted) {
      if (current.rows.some((old) => old.currency === next.currency)) continue;
      await client.query(
        'INSERT INTO customer_opening_debts (customer_id, currency, amount, opening_date) VALUES ($1, $2, $3, $4)',
        [customerId, next.currency, next.amount, next.date],
      );
    }
  }

  // كل الزبائن مع ديونهم المفتوحة وآخر حركة. البحث والفلترة في الواجهة.
  app.get('/api/customers', { preHandler: requireAuth }, async () => {
    const [customers, now] = await Promise.all([pool.query(`${SELECT_CUSTOMERS} ORDER BY c.full_name`), today()]);
    return { today: now, customers: customers.rows };
  });

  app.get<{ Params: { id: string } }>('/api/customers/:id', { preHandler: requireAuth }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    const [found, now] = await Promise.all([pool.query(`${SELECT_CUSTOMERS} WHERE c.id = $1`, [request.params.id]), today()]);
    if (!found.rows[0]) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    return { today: now, customer: found.rows[0] };
  });

  // كشف حساب الزبون (لوحة Customer.dc.html): حركات الدين والسداد بكل العملات، ومعها الملغاة.
  // الرصيد الجاري يُحسب في الواجهة من الدين الافتتاحي والحركات السارية بترتيبها.
  app.get<{ Params: { id: string } }>('/api/customers/:id/statement', { preHandler: requireAuth }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    const exists = await pool.query('SELECT 1 FROM customers WHERE id = $1', [request.params.id]);
    if (!exists.rowCount) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    const entries = await pool.query(
      `SELECT m.id, g.id AS "operationId", g.number AS ref,
              to_char(m.business_date, 'YYYY-MM-DD') AS date,
              to_char(m.movement_at AT TIME ZONE 'Asia/Jerusalem', 'HH24:MI') AS time,
              CASE m.kind WHEN 'DEBT' THEN 'debt' WHEN 'PAYMENT' THEN 'pay'
                          WHEN 'UNIFY_OUT' THEN 'unify-out' ELSE 'unify-in' END AS kind,
              m.currency, m.amount::text AS amount, m.total_amount::text AS total,
              -- التوحيد: العملات التي حُوّلت في العملية نفسها
              CASE WHEN m.kind = 'UNIFY_IN' THEN
                (SELECT string_agg(o.currency, ' + ' ORDER BY array_position(ARRAY['ILS','JOD','EUR'], o.currency))
                 FROM customer_debt_movements o WHERE o.group_id = m.group_id AND o.kind = 'UNIFY_OUT') END AS unified,
              m.source_amount::text AS "sourceAmount", trim_scale(m.rate)::text AS rate,
              (SELECT p.name || ' – ' || a.name
               FROM transfers t
               JOIN account_currencies ac ON ac.id = COALESCE(t.source_account_currency_id, t.destination_account_currency_id)
               JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
               WHERE t.group_id = g.id AND t.type = (CASE m.kind WHEN 'DEBT' THEN 'OUT' ELSE 'IN' END)::movement_direction
                 AND m.kind IN ('DEBT', 'PAYMENT')
               ORDER BY t.id LIMIT 1) AS account,
              m.cancelled_at IS NOT NULL AS cancelled, m.cancel_reason AS reason
       FROM customer_debt_movements m
       JOIN operation_groups g ON g.id = m.group_id
       WHERE m.customer_id = $1
       ORDER BY m.movement_at, m.id`,
      [request.params.id],
    );
    return { entries: entries.rows };
  });

  app.post('/api/customers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = customerBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, async () => {
      const { name, openings } = await readBody(body, null);
      const id = await withTransaction(pool, request.user!.id, async (client) => {
        const created = await client.query<{ id: string }>(
          'INSERT INTO customers (full_name, phone, work, address, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [name, body.phone, body.work ?? null, body.address ?? null, body.notes ?? null],
        );
        await syncOpenings(client, created.rows[0]!.id, openings);
        return created.rows[0]!.id;
      });
      reply.code(201);
      return { id, name };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/customers/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = customerBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, async () => {
      const { name, openings } = await readBody(body, request.params.id);
      const updated = await withTransaction(pool, request.user!.id, async (client) => {
        const result = await client.query(
          'UPDATE customers SET full_name = $2, phone = $3, work = $4, address = $5, notes = $6 WHERE id = $1',
          [request.params.id, name, body.phone, body.work ?? null, body.address ?? null, body.notes ?? null],
        );
        if (result.rowCount) await syncOpenings(client, request.params.id, openings);
        return result.rowCount;
      });
      if (!updated) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
      return { id: request.params.id, name };
    });
  });

  // ───────────── توحيد الديون بالدولار (4ج، لوحة Customer.dc.html) ─────────────
  // رصيد كل عملة مختارة (ILS · JOD · EUR) يتحول كله إلى الدولار بسعره، ودين الدولار يصير «المجموع المتفق عليه».
  // لا مال يدخل ولا يخرج. عملية واحدة برقم UN-…، وإلغاؤها يلغي حركاتها كلها معاً. القواعد في القاعدة (MD027).
  app.post<{ Params: { id: string } }>('/api/customers/:id/unify', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = unifyBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, () =>
      withTransaction(pool, request.user!.id, async (client) => {
        const customer = await client.query<{ name: string; active: boolean }>(
          'SELECT full_name AS name, is_active AS active FROM customers WHERE id = $1 FOR UPDATE',
          [request.params.id],
        );
        if (!customer.rows[0]) {
          await fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
          return undefined;
        }
        if (!customer.rows[0].active) throw new InputError(`الزبون «${customer.rows[0].name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
        const balances = await client.query<{ currency: string; balance: string }>(
          'SELECT currency, balance::text AS balance FROM v_customer_balances WHERE customer_id = $1 AND balance > 0',
          [request.params.id],
        );
        const debt = (currency: string) => balances.rows.find((row) => row.currency === currency)?.balance ?? '0';

        if (!body.currencies.length) throw new InputError('اختر عملة واحدة على الأقل.');
        const parts: { currency: string; balance: string; rate: string }[] = [];
        for (const row of body.currencies) {
          if (parts.some((part) => part.currency === row.currency)) throw new InputError('البيانات المدخلة غير صالحة.');
          const balance = debt(row.currency);
          if (compareAmounts(balance, '0') <= 0) throw new InputError(`لا يوجد على الزبون دين بـ ${row.currency}.`);
          const rate = row.rate === undefined || String(row.rate).trim() === '' ? null : parseAmount(row.rate);
          if (rate === null || compareAmounts(rate, '0') <= 0) throw new InputError('أدخل سعر صرف صحيح لكل عملة مختارة.');
          parts.push({ currency: row.currency, balance, rate });
        }
        const usdNow = debt('USD');
        const agreed = body.agreed === undefined || String(body.agreed).trim() === '' ? null : parseAmount(body.agreed);
        if (agreed === null) throw new InputError('أدخل المجموع المتفق عليه مع الزبون.');
        if (compareAmounts(agreed, usdNow) <= 0) throw new InputError('المجموع المتفق عليه يجب أن يكون أكبر من دين الدولار الحالي.');

        const group = await client.query<{ id: string; number: string }>(
          "INSERT INTO operation_groups (kind, notes) VALUES ('DEBT_UNIFY', $1) RETURNING id, number",
          [body.notes || null],
        );
        for (const part of parts) {
          await client.query(
            `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, rate) VALUES ($1, $2, 'UNIFY_OUT', $3, $4, $5)`,
            [group.rows[0]!.id, request.params.id, part.currency, part.balance, part.rate],
          );
        }
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, total_amount) VALUES ($1, $2, 'UNIFY_IN', 'USD', $3, $4)`,
          [group.rows[0]!.id, request.params.id, sumAmounts([agreed, `-${usdNow}`]), agreed],
        );
        reply.code(201);
        return { id: group.rows[0]!.id, number: group.rows[0]!.number, agreed };
      }),
    );
  });

  // الإيقاف بدل الحذف: الزبون الموقوف يبقى بسجله، ولا تُسجَّل عليه حركة جديدة.
  app.post<{ Params: { id: string } }>('/api/customers/:id/active', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = activeBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query('UPDATE customers SET is_active = $2 WHERE id = $1', [request.params.id, parsed.data.active]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    return { id: request.params.id, active: parsed.data.active };
  });

  // الحذف لزبون بلا حركات فقط (تفرضه القاعدة: MD024).
  app.delete<{ Params: { id: string } }>('/api/customers/:id', { preHandler: requireAuth }, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    const deleted = await withTransaction(pool, request.user!.id, (client) =>
      client.query('DELETE FROM customers WHERE id = $1', [request.params.id]),
    );
    if (!deleted.rowCount) return fail(reply, 404, 'NOT_FOUND', 'الزبون غير موجود.');
    return reply.code(204).send();
  });
}
