import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, formatAmount, parseAmount, sumAmounts } from './money.js';

// الحوالات والنقل الداخلي (المرحلة الثالثة).
// القواعد المالية (العملة، حالة الحساب، التاريخ، رصيد المصدر، الإلغاء) تفرضها القاعدة في migration 0014.
// هنا رسائل لوحات التصميم بترتيبها.

const uuid = z.string().uuid();
const amountInput = z.union([z.string().max(40), z.number()]).optional();
const internalBody = z.object({
  sourceId: uuid,
  destinationId: uuid.optional(),
  amount: amountInput,
  discount: amountInput,
  /** تاريخ ووقت العملية بتوقيت القدس: YYYY-MM-DDTHH:MM. بدونه: الآن. */
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  notes: z.string().trim().max(1000).nullish(),
});

const party = z.object({
  /** زبون مسجّل: اسمه وجواله يؤخذان من ملفه. بدونه: زبون عابر بالاسم المكتوب. */
  customerId: uuid.optional(),
  name: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).nullish(),
  accountId: uuid.optional(),
  amount: amountInput,
});
const transferBody = z.object({
  /** تاريخ ووقت العملية بتوقيت القدس: YYYY-MM-DDTHH:MM. بدونه: الآن. */
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  from: party,
  to: party,
  profit: amountInput,
  notes: z.string().trim().max(1000).nullish(),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const listQuery = z.object({
  range: z.enum(['today', 'yesterday', 'week', 'month', 'custom']).default('month'),
  from: day.optional(),
  to: day.optional(),
});
const cancelBody = z.object({ reason: z.string().trim().max(500).default('') });

/** طرف العملية في السجل: «استلمنا من» أو «سلّمنا إلى». */
interface OperationSide {
  /** معرّف الزبون المسجّل، أو null للزبون العابر. */
  customerId: string | null;
  name: string | null;
  phone: string | null;
  amount: string;
  currency: string;
  account: string;
  provider: string;
}

interface MoveRow {
  type: 'IN' | 'OUT' | 'INTERNAL';
  amount: string;
  net: string;
  commission: string;
  currency: string;
  name: string | null;
  phone: string | null;
  customerId: string | null;
  source: string | null;
  sourceProvider: string | null;
  destination: string | null;
  destinationProvider: string | null;
}

/** عمليات المدى [from, to] بالتاريخ التجاري (القدس)، الأحدث أولاً، ومعها الملغاة. */
async function loadOperations(pool: Pool, from: string, to: string) {
  const result = await pool.query<{
    id: string; number: string; kind: 'TRANSFER' | 'INTERNAL_TRANSFER'; date: string; time: string; by: string | null;
    profit: string | null; profitCurrency: string | null; notes: string | null;
    cancelReason: string | null; cancelledBy: string | null; cancelledAt: string | null; moves: MoveRow[];
  }>(
    `SELECT g.id, g.number, g.kind,
            to_char(g.operation_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS date,
            to_char(g.operation_at AT TIME ZONE 'Asia/Jerusalem', 'HH24:MI') AS time,
            u.full_name AS by, g.profit::text AS profit, g.profit_currency AS "profitCurrency", g.notes,
            g.cancel_reason AS "cancelReason", cu.full_name AS "cancelledBy",
            to_char(g.cancelled_at AT TIME ZONE 'Asia/Jerusalem', 'DD/MM/YYYY HH24:MI') AS "cancelledAt",
            (SELECT json_agg(json_build_object(
                      'type', t.type, 'amount', t.amount::text, 'net', (t.amount - t.commission)::text,
                      'commission', t.commission::text, 'currency', t.currency,
                      'name', t.party_name, 'phone', t.party_phone, 'customerId', t.customer_id,
                      'source', sp.name || ' – ' || sa.name, 'sourceProvider', sp.name,
                      'destination', dp.name || ' – ' || da.name, 'destinationProvider', dp.name) ORDER BY t.id)
             FROM transfers t
             LEFT JOIN account_currencies sc ON sc.id = t.source_account_currency_id
             LEFT JOIN accounts sa ON sa.id = sc.account_id
             LEFT JOIN providers sp ON sp.id = sa.provider_id
             LEFT JOIN account_currencies dc ON dc.id = t.destination_account_currency_id
             LEFT JOIN accounts da ON da.id = dc.account_id
             LEFT JOIN providers dp ON dp.id = da.provider_id
             WHERE t.group_id = g.id) AS moves
     FROM operation_groups g
     LEFT JOIN users u ON u.id = g.created_by
     LEFT JOIN users cu ON cu.id = g.cancelled_by
     WHERE (g.operation_at AT TIME ZONE 'Asia/Jerusalem')::date BETWEEN $1::date AND $2::date
     ORDER BY g.operation_at DESC, g.created_at DESC, g.id DESC`,
    [from, to],
  );
  return result.rows.map(({ moves, kind, ...row }) => {
    const list = moves ?? [];
    const internal = list.find((move) => move.type === 'INTERNAL');
    const incoming = list.find((move) => move.type === 'IN');
    const outgoing = list.find((move) => move.type === 'OUT');
    // النقل الداخلي حركة واحدة: خرج المبلغ من المصدر، ووصل الصافي (بعد الخصم) إلى الوجهة.
    const received: OperationSide | null = internal
      ? { customerId: null, name: null, phone: null, amount: internal.net, currency: internal.currency, account: internal.destination!, provider: internal.destinationProvider! }
      : incoming
        ? { customerId: incoming.customerId, name: incoming.name, phone: incoming.phone, amount: incoming.amount, currency: incoming.currency, account: incoming.destination!, provider: incoming.destinationProvider! }
        : null;
    const delivered: OperationSide | null = internal
      ? { customerId: null, name: null, phone: null, amount: internal.amount, currency: internal.currency, account: internal.source!, provider: internal.sourceProvider! }
      : outgoing
        ? { customerId: outgoing.customerId, name: outgoing.name, phone: outgoing.phone, amount: outgoing.amount, currency: outgoing.currency, account: outgoing.source!, provider: outgoing.sourceProvider! }
        : null;
    return {
      ...row,
      kind: kind === 'TRANSFER' ? ('tr' as const) : ('int' as const),
      in: received,
      out: delivered,
      discount: internal ? internal.commission : null,
    };
  });
}

class InputError extends Error {
  constructor(readonly messages: string[]) {
    super(messages[0]);
  }
}

const fail = (reply: FastifyReply, status: number, code: string, message: string, errors?: string[]) =>
  reply.code(status).send({ error: { code, message, ...(errors ? { errors } : {}) } });

/** مبلغ موجب صالح، أو null. */
function positive(input: unknown): string | null {
  if (input === undefined || input === null || String(input).trim() === '') return null;
  const value = parseAmount(input);
  return value !== null && compareAmounts(value, '0') > 0 ? value : null;
}

interface AccountRow {
  id: string;
  currency: string;
  title: string;
  balance: string;
}

export function registerTransfers(app: FastifyInstance, pool: Pool): void {
  // حسابات الحوالات والنقل الداخلي: عملات الحسابات النشطة فقط، مع أرصدتها.
  app.get('/api/transfer-accounts', { preHandler: requireAuth }, async () => {
    const [accounts, next] = await Promise.all([
      pool.query(
        `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance,
                to_char(b.opening_date, 'YYYY-MM-DD') AS "openingDate", p.type AS "providerType", p.id AS "providerId"
         FROM v_account_currency_balances b
         JOIN accounts a ON a.id = b.account_id
         JOIN providers p ON p.id = a.provider_id
         WHERE a.status = 'ACTIVE'
         ORDER BY p.is_builtin DESC, p.created_at, p.name, a.created_at, b.account_currency_id`,
      ),
      // الرقم المتوقع للعملية القادمة، للعرض فقط. الرقم الفعلي يُحجز عند الحفظ.
      pool.query<{ transfer: string; internal: string }>(
        `SELECT (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM transfer_number_seq)::text AS transfer,
                (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM internal_number_seq)::text AS internal`,
      ),
    ]);
    // مسارات النقل الداخلي المسموحة (من جهة ← إلى جهة)، لتعرض الشاشة الوجهات المسموحة فقط
    const routes = await pool.query<{ from: string; to: string }>(
      'SELECT from_provider_id AS "from", to_provider_id AS "to" FROM internal_transfer_routes',
    );
    return {
      accounts: accounts.rows,
      routes: routes.rows,
      nextNumbers: {
        transfer: `TR-${next.rows[0]!.transfer}`,
        internal: `NT-${next.rows[0]!.internal.padStart(4, '0')}`,
      },
    };
  });

  // ───────────── سجل الحوالات (لوحة TransfersList.dc.html) ─────────────
  // كل العمليات في المدى المطلوب (بتوقيت القدس) مع الملغاة، وعمليات اليوم لبطاقتي الملخص.
  // الفلاتر الأخرى (الطرف، الجهة، العملة، النوع، البحث) في الواجهة.
  app.get<{ Querystring: Record<string, string | undefined> }>('/api/transfers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = listQuery.safeParse(request.query ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'التاريخ غير صالح.');
    const query = parsed.data;
    const days = (
      await pool.query<{ today: string; yesterday: string; week: string; month: string }>(
        `SELECT t::text AS today, (t - 1)::text AS yesterday, (t - 6)::text AS week, date_trunc('month', t)::date::text AS month
         FROM (SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date AS t) x`,
      )
    ).rows[0]!;
    const span: Record<string, [string, string]> = {
      today: [days.today, days.today],
      yesterday: [days.yesterday, days.yesterday],
      week: [days.week, days.today],
      month: [days.month, days.today],
      custom: [query.from ?? '-infinity', query.to ?? 'infinity'],
    };
    const [from, to] = span[query.range]!;
    const [rows, todayRows, providers] = await Promise.all([
      loadOperations(pool, from, to),
      query.range === 'today' ? null : loadOperations(pool, days.today, days.today),
      pool.query<{ name: string }>(
        `SELECT p.name FROM providers p WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.provider_id = p.id)
         ORDER BY p.is_builtin DESC, p.created_at, p.name`,
      ),
    ]);
    return { today: days.today, rows, todayRows: todayRows ?? rows, providers: providers.rows.map((row) => row.name) };
  });

  // ───────────── إلغاء عملية (حوالة أو نقل داخلي) ─────────────
  // الإلغاء على العملية كلها، مع سبب إلزامي. لا حذف: تبقى في السجل بحالة «ملغاة» ويُعكس أثرها (تفرضه القاعدة).
  app.post<{ Params: { id: string } }>('/api/transfers/:id/cancel', { preHandler: requireAuth }, async (request, reply) => {
    const id = uuid.safeParse(request.params.id);
    const body = cancelBody.safeParse(request.body ?? {});
    if (!id.success) return fail(reply, 404, 'NOT_FOUND', 'العملية غير موجودة.');
    const reason = body.success ? body.data.reason : '';
    if (!reason) return fail(reply, 400, 'INVALID_INPUT', 'اكتب سبب الإلغاء.');
    const cancelled = await withTransaction(pool, request.user!.id, (client) =>
      client.query<{ number: string }>(
        'UPDATE operation_groups SET cancelled_at = now(), cancel_reason = $2 WHERE id = $1 RETURNING number',
        [id.data, reason],
      ),
    );
    if (!cancelled.rowCount) return fail(reply, 404, 'NOT_FOUND', 'العملية غير موجودة.');
    return { number: cancelled.rows[0]!.number };
  });

  // ───────────── حوالة جديدة (لوحة Transfer.dc.html) ─────────────
  // كل طرف زبون عابر (بالاسم) أو زبون مسجّل (4أ). الدين وسداده في 4ب، والمكتب في 4د.
  app.post('/api/transfers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = transferBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    try {
      return await withTransaction(pool, request.user!.id, async (client) => {
        const found = await client.query<AccountRow>(
          `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance
           FROM v_account_currency_balances b
           JOIN accounts a ON a.id = b.account_id JOIN providers p ON p.id = a.provider_id
           WHERE b.account_currency_id = ANY ($1)`,
          [[body.from.accountId, body.to.accountId].filter(Boolean)],
        );
        const inAccount = found.rows.find((row) => row.id === body.from.accountId);
        const outAccount = found.rows.find((row) => row.id === body.to.accountId);

        // الزبون المسجّل: اسمه وجواله من ملفه. الموقوف لا تُسجَّل عليه حركة جديدة.
        const customerIds = [body.from.customerId, body.to.customerId].filter(Boolean);
        const customers = customerIds.length
          ? (await client.query<{ id: string; name: string; phone: string; active: boolean }>(
              'SELECT id, full_name AS name, phone, is_active AS active FROM customers WHERE id = ANY ($1)',
              [customerIds],
            )).rows
          : [];
        const errors: string[] = [];
        for (const [label, side] of [['استلمنا من', body.from], ['سلّمنا إلى', body.to]] as const) {
          if (!side.customerId) continue;
          const customer = customers.find((row) => row.id === side.customerId);
          if (!customer) errors.push(`${label}: الزبون غير موجود في قائمة الزبائن.`);
          else if (!customer.active) errors.push(`${label}: الزبون «${customer.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
          else {
            side.name = customer.name;
            side.phone = customer.phone;
          }
        }
        // استلمنا من
        if (!body.from.name) errors.push('استلمنا من: اسم الزبون إلزامي، حتى لو كان عابراً.');
        if (!inAccount) errors.push('استلمنا من: اختر الحساب الذي دخل عليه المبلغ.');
        const inAmount = positive(body.from.amount);
        if (inAmount === null) errors.push('استلمنا من: أدخل المبلغ المستلم.');
        // سلّمنا إلى
        if (!body.to.name) errors.push('سلّمنا إلى: اسم الزبون إلزامي، حتى لو كان عابراً.');
        if (!outAccount) errors.push('سلّمنا إلى: اختر الحساب الذي خرج منه المبلغ.');
        const outAmount = positive(body.to.amount);
        if (outAmount === null) errors.push('سلّمنا إلى: أدخل المبلغ المسلَّم.');
        // الربح اليدوي الاختياري
        const profitText = body.profit === undefined || String(body.profit).trim() === '' ? null : parseAmount(body.profit);
        if (body.profit !== undefined && String(body.profit).trim() !== '' && profitText === null) errors.push('قيمة الربح ليست رقماً.');
        else if (profitText !== null && compareAmounts(profitText, '0') < 0) errors.push('الربح لا يمكن أن يكون سالباً.');
        // التسليم لا يتجاوز رصيد الحساب (مع ما دخل عليه في الحوالة نفسها)
        if (outAccount && outAmount !== null) {
          const available = inAccount && inAmount !== null && inAccount.id === outAccount.id ? sumAmounts([outAccount.balance, inAmount]) : outAccount.balance;
          if (compareAmounts(outAmount, available) > 0) {
            errors.push(`المبلغ أكبر من رصيد حساب المصدر (${formatAmount(available)} ${outAccount.currency}).`);
          }
        }
        if (errors.length) throw new InputError(errors);

        // في الحوالة USDT بأي طرف: الربح بالـ USDT (صندوق ربح USDT). وإلا بالدولار (الأرباح العادية).
        const hasUsdt = inAccount!.currency === 'USDT' || outAccount!.currency === 'USDT';
        const profit = profitText !== null && compareAmounts(profitText, '0') > 0 ? profitText : null;
        const at = body.at ?? null;
        const group = await client.query<{ id: string; number: string }>(
          `INSERT INTO operation_groups (kind, operation_at, profit, profit_currency, notes)
           VALUES ('TRANSFER', COALESCE(($1::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()), $2, $3, $4)
           RETURNING id, number`,
          [at, profit, profit ? (hasUsdt ? 'USDT' : 'USD') : null, body.notes || null],
        );
        const insert = (type: 'IN' | 'OUT', amount: string, account: AccountRow, party: { name: string; phone?: string | null; customerId?: string }) =>
          client.query(
            `INSERT INTO transfers (group_id, type, amount, currency, party_name, party_phone,
                                    source_account_currency_id, destination_account_currency_id, transfer_at, customer_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(($9::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()), $10)`,
            [group.rows[0]!.id, type, amount, account.currency, party.name, party.phone || null,
             type === 'OUT' ? account.id : null, type === 'IN' ? account.id : null, at, party.customerId ?? null],
          );
        // الدخول أولاً، فيُحتسب في رصيد التسليم إن كان الحساب نفسه
        await insert('IN', inAmount!, inAccount!, body.from);
        await insert('OUT', outAmount!, outAccount!, body.to);
        reply.code(201);
        return { id: group.rows[0]!.id, number: group.rows[0]!.number };
      });
    } catch (error) {
      if (error instanceof InputError) return fail(reply, 400, 'INVALID_INPUT', error.messages[0]!, error.messages);
      throw error;
    }
  });

  // ───────────── نقل داخلي (لوحة Internal.dc.html) ─────────────
  app.post('/api/internal-transfers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = internalBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    try {
      return await withTransaction(pool, request.user!.id, async (client) => {
        const found = await client.query<AccountRow & { providerId: string; provider: string }>(
          `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance,
                  p.id AS "providerId", p.name AS provider
           FROM v_account_currency_balances b
           JOIN accounts a ON a.id = b.account_id JOIN providers p ON p.id = a.provider_id
           WHERE b.account_currency_id = ANY ($1)`,
          [[body.sourceId, body.destinationId].filter(Boolean)],
        );
        const source = found.rows.find((row) => row.id === body.sourceId);
        const destination = found.rows.find((row) => row.id === body.destinationId);
        if (!source) throw new InputError(['حساب المصدر غير موجود.']);

        // الأخطاء كلها معاً، بنصوص اللوحة وترتيبها
        const errors: string[] = [];
        const amount = positive(body.amount);
        const discountText = body.discount === undefined || String(body.discount).trim() === '' ? '0' : parseAmount(body.discount);
        if (amount === null) errors.push('أدخل مبلغاً صحيحاً أكبر من صفر.');
        else if (compareAmounts(amount, source.balance) > 0) {
          errors.push(`المبلغ أكبر من رصيد حساب المصدر (${formatAmount(source.balance)} ${source.currency}).`);
        }
        if (discountText === null || compareAmounts(discountText, '0') < 0) errors.push('قيمة الخصم يجب أن تكون صفراً أو أكثر.');
        else if (amount !== null && compareAmounts(discountText, amount) >= 0) errors.push('الخصم يجب أن يكون أقل من المبلغ قبل الخصم.');
        if (!destination || destination.id === source.id) errors.push('لا يوجد حساب يمكن النقل إليه من هذا الحساب.');
        else if (destination.currency !== source.currency) errors.push('النقل الداخلي بنفس العملة فقط.');
        else {
          // المسار (من جهة ← إلى جهة) من جدول المسارات. القاعدة تفرضه أيضاً (MD026).
          const route = await client.query(
            'SELECT 1 FROM internal_transfer_routes WHERE from_provider_id = $1 AND to_provider_id = $2',
            [source.providerId, destination.providerId],
          );
          if (!route.rowCount) errors.push(`النقل الداخلي من «${source.provider}» إلى «${destination.provider}» غير مسموح.`);
        }
        if (errors.length) throw new InputError(errors);

        const at = body.at ?? null;
        const group = await client.query<{ id: string; number: string }>(
          `INSERT INTO operation_groups (kind, notes, operation_at)
           VALUES ('INTERNAL_TRANSFER', $1, COALESCE(($2::timestamp AT TIME ZONE 'Asia/Jerusalem'), now())) RETURNING id, number`,
          [body.notes || null, at],
        );
        // التاريخ: المستقبل وما قبل الرصيد الافتتاحي لأيٍّ من الحسابين ترفضه القاعدة (MD022)
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, commission, source_account_currency_id, destination_account_currency_id, transfer_at)
           VALUES ($1, 'INTERNAL', $2, $3, $4, $5, $6, COALESCE(($7::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()))`,
          [group.rows[0]!.id, amount, source.currency, discountText, source.id, destination!.id, at],
        );
        reply.code(201);
        return { id: group.rows[0]!.id, number: group.rows[0]!.number, source: source.title, destination: destination!.title, currency: source.currency };
      });
    } catch (error) {
      if (error instanceof InputError) return fail(reply, 400, 'INVALID_INPUT', error.messages[0]!, error.messages);
      throw error;
    }
  });
}
