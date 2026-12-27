import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { DEBT_CURRENCIES } from './customers.js';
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
  /** الطرف مكتب (4د-2). لا يجتمع مع زبون. */
  officeId: uuid.optional(),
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
  /** «حوالة» أو «سداد دين» (للزبون المسجّل الذي عليه دين). */
  kind: z.enum(['normal', 'repay']).default('normal'),
  /** «سداد دين»: أي دين يُسدَّد، المؤقت (من الحوالات) أو القديم (القاعدة 48). بلا قيمة: الوحيد الموجود بالعملة. */
  debtClass: z.enum(['temp', 'legacy']).optional(),
  /** هل استلمنا المبلغ؟ كاملاً، أو جزءاً والباقي دين، أو لا شيء والكل دين. */
  received: z.enum(['full', 'part', 'none']).default('full'),
  /** المبلغ الكلي للحوالة: ما يجب أن يدفعه الزبون، بعملة ما سلّمناه. */
  total: amountInput,
  /** سعر الصرف (جنيه لكل 1 دولار) لدين الجنيه. */
  debtRate: amountInput,
  /** «استلمنا من» مكتب: حوّل لنا مبلغاً (in) أو خصم من رصيده لدينا (bal). */
  officeMode: z.enum(['in', 'bal']).default('in'),
  /** ماذا يريد المكتب بالصافي؟ نسلّمه كاملاً (all)، جزءاً والباقي لرصيده (part)، أو كله لرصيده (bal). */
  officeUse: z.enum(['all', 'part', 'bal']).default('all'),
  /** سعر الصرف عند اختلاف عملة الحساب المستلِم عن عملة المكتب (عملة الحساب لكل 1 من عملة المكتب). */
  officeInRate: amountInput,
  /** سعر الصرف عند اختلاف عملة ما سلّمناه عن عملة المكتب. */
  officeRate: amountInput,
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
  /** معرّف المكتب إن كان الطرف مكتباً. */
  officeId: string | null;
  name: string | null;
  phone: string | null;
  amount: string;
  currency: string;
  account: string;
  provider: string;
}

/** أثر الحوالة على رصيد المكتب: الإضافة (الصافي بعد العمولة) والخصم (ما سلّمناه). */
interface OperationOffice {
  id: string;
  name: string;
  currency: string;
  in: { amount: string; gross: string; grossCurrency: string; pct: string; commission: string; rate: string | null } | null;
  out: { amount: string; source: string; sourceCurrency: string; rate: string | null } | null;
}

/** حركة الدين المربوطة بالعملية: دين على الزبون، أو سداد دين. */
interface OperationDebt {
  kind: 'debt' | 'pay';
  customerId: string;
  name: string;
  phone: string;
  amount: string;
  currency: string;
  /** المبلغ الكلي للحوالة (للدين فقط). */
  total: string | null;
  /** دين الجنيه: الباقي بالجنيه وسعر الصرف. */
  sourceAmount: string | null;
  sourceCurrency: string | null;
  rate: string | null;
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
  officeId: string | null;
  source: string | null;
  sourceProvider: string | null;
  destination: string | null;
  destinationProvider: string | null;
  /** عملة الحساب المستلِم: تطابق عملة الحركة، إلا من PayPal بالدولار إلى تطبيق بطاقات (يصل USDT). */
  destinationCurrency: string | null;
}

/** عمليات المدى [from, to] بالتاريخ التجاري (القدس)، الأحدث أولاً، ومعها الملغاة. */
async function loadOperations(pool: Pool, from: string, to: string) {
  const result = await pool.query<{
    id: string; number: string; kind: 'TRANSFER' | 'INTERNAL_TRANSFER'; date: string; time: string; by: string | null;
    profit: string | null; profitCurrency: string | null; notes: string | null;
    cancelReason: string | null; cancelledBy: string | null; cancelledAt: string | null; moves: MoveRow[];
    debt: OperationDebt | null; office: OperationOffice | null;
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
                      'name', t.party_name, 'phone', t.party_phone, 'customerId', t.customer_id, 'officeId', t.office_id,
                      'source', sp.name || ' – ' || sa.name, 'sourceProvider', sp.name,
                      'destination', dp.name || ' – ' || da.name, 'destinationProvider', dp.name,
                      'destinationCurrency', dc.currency) ORDER BY t.id)
             FROM transfers t
             LEFT JOIN account_currencies sc ON sc.id = t.source_account_currency_id
             LEFT JOIN accounts sa ON sa.id = sc.account_id
             LEFT JOIN providers sp ON sp.id = sa.provider_id
             LEFT JOIN account_currencies dc ON dc.id = t.destination_account_currency_id
             LEFT JOIN accounts da ON da.id = dc.account_id
             LEFT JOIN providers dp ON dp.id = da.provider_id
             WHERE t.group_id = g.id) AS moves,
            (SELECT json_build_object(
                      'kind', CASE m.kind WHEN 'DEBT' THEN 'debt' ELSE 'pay' END,
                      'customerId', m.customer_id, 'name', c.full_name, 'phone', c.phone,
                      'amount', m.amount::text, 'currency', m.currency, 'total', m.total_amount::text,
                      'sourceAmount', m.source_amount::text, 'sourceCurrency', m.source_currency,
                      'rate', trim_scale(m.rate)::text)
             FROM customer_debt_movements m JOIN customers c ON c.id = m.customer_id
             WHERE m.group_id = g.id) AS debt,
            (SELECT json_build_object(
                      'id', o.id, 'name', o.name, 'currency', o.currency,
                      'in', (SELECT json_build_object('amount', m.amount::text, 'gross', m.source_amount::text,
                                      'grossCurrency', m.source_currency, 'pct', trim_scale(m.commission_rate)::text,
                                      'commission', m.commission::text, 'rate', trim_scale(m.rate)::text)
                             FROM office_movements m WHERE m.group_id = g.id AND m.kind = 'IN'),
                      'out', (SELECT json_build_object('amount', m.amount::text, 'source', m.source_amount::text,
                                       'sourceCurrency', m.source_currency, 'rate', trim_scale(m.rate)::text)
                              FROM office_movements m WHERE m.group_id = g.id AND m.kind = 'OUT'))
             FROM offices o
             WHERE o.id = (SELECT m.office_id FROM office_movements m WHERE m.group_id = g.id LIMIT 1)) AS office
     FROM operation_groups g
     LEFT JOIN users u ON u.id = g.created_by
     LEFT JOIN users cu ON cu.id = g.cancelled_by
     WHERE g.kind <> 'DEBT_UNIFY'  -- توحيد الديون يظهر في كشف الزبون، لا في سجل الحوالات
       AND (g.operation_at AT TIME ZONE 'Asia/Jerusalem')::date BETWEEN $1::date AND $2::date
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
      ? { customerId: null, officeId: null, name: null, phone: null, amount: internal.net, currency: internal.destinationCurrency ?? internal.currency, account: internal.destination!, provider: internal.destinationProvider! }
      : incoming
        ? { customerId: incoming.customerId, officeId: incoming.officeId, name: incoming.name, phone: incoming.phone, amount: incoming.amount, currency: incoming.currency, account: incoming.destination!, provider: incoming.destinationProvider! }
        : null;
    const delivered: OperationSide | null = internal
      ? { customerId: null, officeId: null, name: null, phone: null, amount: internal.amount, currency: internal.currency, account: internal.source!, provider: internal.sourceProvider! }
      : outgoing
        ? { customerId: outgoing.customerId, officeId: outgoing.officeId, name: outgoing.name, phone: outgoing.phone, amount: outgoing.amount, currency: outgoing.currency, account: outgoing.source!, provider: outgoing.sourceProvider! }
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

/** مسار الدولار إلى USDT (القرار 32): من PayPal بالدولار إلى حساب USDT في تطبيق بطاقات. القاعدة تفرضه أيضاً. */
const usdToCardUsdt = (source: { currency: string; providerType: string }, destination: { currency: string; providerType: string }) =>
  source.providerType === 'PAYPAL' && source.currency === 'USD' && destination.providerType === 'CARD_APP' && destination.currency === 'USDT';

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
    // المكاتب النشطة لطرف الحوالة، برصيدها ونسبها (النسبة السارية تُختار حسب تاريخ الحوالة)
    const offices = await pool.query(
      `SELECT o.id, o.name, o.currency, b.balance::text AS balance, to_char(o.opening_date, 'YYYY-MM-DD') AS "openingDate",
              (SELECT json_agg(json_build_object('pct', trim_scale(r.rate)::text, 'from', to_char(r.effective_from, 'YYYY-MM-DD'))
                               ORDER BY r.effective_from)
               FROM office_commission_rates r WHERE r.office_id = o.id) AS rates
       FROM offices o JOIN v_office_balances b ON b.office_id = o.id
       WHERE o.is_active
       ORDER BY o.created_at, o.id`,
    );
    return {
      accounts: accounts.rows,
      offices: offices.rows,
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
  // كل طرف زبون عابر (بالاسم) أو زبون مسجّل أو مكتب (4د-2: حوّل لنا مبلغاً، خصم من رصيده، سلّمنا لمكتب).
  // الدين (4ب، قرار 02/12/2026): بعملة ما سلّمناه. «استلمنا جزءاً» بنفس العملة والباقي دين،
  // و«لم نستلم شيئاً» كله دين. الجنيه يُسجَّل ديناً بالدولار بسعر صرف. «سداد دين» بنفس عملة الدين وبلا تسليم.
  app.post('/api/transfers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = transferBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    try {
      return await withTransaction(pool, request.user!.id, async (client) => {
        // الطرف مكتب (4د-2): لا دين ولا سداد على المكتب، وأثر الحوالة على رصيده في office_movements
        if (body.from.officeId) body.from.customerId = undefined;
        if (body.to.officeId) body.to.customerId = undefined;
        const fromOffice = !!body.from.officeId;
        // المكتب نفسه في الطرفين مسموح (حوّل لنا ونسلّمه، أو يسحب من رصيده). مكتبان مختلفان: ممنوع.
        if (fromOffice && body.to.officeId && body.to.officeId !== body.from.officeId) {
          throw new InputError(['الحوالة بين مكتبين غير متاحة حالياً.']);
        }
        const offIn = fromOffice && body.officeMode === 'in';
        const offBal = fromOffice && body.officeMode === 'bal';
        const repay = !fromOffice && body.kind === 'repay';
        const received = repay || fromOffice ? 'full' : body.received;
        const hasDebt = received !== 'full';
        const takesIn = received !== 'none' && !offBal;
        // «كله يُضاف لرصيده»: لا تسليم
        const delivers = !repay && !(offIn && body.officeUse === 'bal');
        const toOffice = delivers && !!body.to.officeId;
        const officeId = fromOffice ? body.from.officeId! : toOffice ? body.to.officeId! : null;

        // الزبون صاحب الدين أو السداد: يُقفل صفه أولاً، فحركات دينه تُسجَّل واحدة بعد الأخرى
        if ((repay || hasDebt) && body.from.customerId) {
          await client.query('SELECT 1 FROM customers WHERE id = $1 FOR UPDATE', [body.from.customerId]);
        }
        const found = await client.query<AccountRow & { paypal: boolean }>(
          `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance,
                  p.type = 'PAYPAL' AS paypal
           FROM v_account_currency_balances b
           JOIN accounts a ON a.id = b.account_id JOIN providers p ON p.id = a.provider_id
           WHERE b.account_currency_id = ANY ($1)`,
          [[takesIn ? body.from.accountId : undefined, delivers ? body.to.accountId : undefined].filter(Boolean)],
        );
        const inAccount = takesIn ? found.rows.find((row) => row.id === body.from.accountId) : undefined;
        const outAccount = delivers ? found.rows.find((row) => row.id === body.to.accountId) : undefined;

        // الزبون المسجّل: اسمه وجواله من ملفه. الموقوف لا تُسجَّل عليه حركة جديدة.
        const customerIds = [body.from.customerId, delivers ? body.to.customerId : undefined].filter(Boolean);
        const customers = customerIds.length
          ? (await client.query<{ id: string; name: string; phone: string; active: boolean }>(
              'SELECT id, full_name AS name, phone, is_active AS active FROM customers WHERE id = ANY ($1)',
              [customerIds],
            )).rows
          : [];
        const errors: string[] = [];
        // المكتب: اسمه وجواله من ملفه. الموقوف لا تُسجَّل عليه حركة جديدة.
        const office = officeId
          ? (await client.query<{ id: string; name: string; phone: string | null; currency: string; active: boolean; pct: string }>(
              `SELECT o.id, o.name, o.phone, o.currency, o.is_active AS active,
                      trim_scale(office_rate_at(o.id, COALESCE($2::timestamp::date, (now() AT TIME ZONE 'Asia/Jerusalem')::date)))::text AS pct
               FROM offices o WHERE o.id = $1`,
              [officeId, body.at ?? null],
            )).rows[0]
          : undefined;
        if (officeId) {
          const label = fromOffice ? 'استلمنا من' : 'سلّمنا إلى';
          if (!office) errors.push(`${label}: المكتب غير موجود في قائمة المكاتب.`);
          else if (!office.active) errors.push(`${label}: المكتب «${office.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
          else {
            for (const each of [body.from, body.to].filter((x) => x.officeId)) {
              each.name = office.name;
              each.phone = office.phone;
            }
          }
        }
        const sides = delivers ? ([['استلمنا من', body.from], ['سلّمنا إلى', body.to]] as const) : ([['استلمنا من', body.from]] as const);
        for (const [label, side] of sides) {
          if (!side.customerId) continue;
          const customer = customers.find((row) => row.id === side.customerId);
          if (!customer) errors.push(`${label}: الزبون غير موجود في قائمة الزبائن.`);
          else if (!customer.active) errors.push(`${label}: الزبون «${customer.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
          else {
            side.name = customer.name;
            side.phone = customer.phone;
          }
        }
        const debtor = customers.find((row) => row.id === body.from.customerId && row.active);
        // استلمنا من
        if (!fromOffice && !body.from.name) errors.push('استلمنا من: اسم الزبون إلزامي، حتى لو كان عابراً.');
        if ((repay || hasDebt) && !body.from.customerId) {
          errors.push('الزبون العابر يدفع كامل المبلغ. لتسجيل دين على شخص، أضفه كزبون أولاً.');
        }
        if (takesIn && !inAccount) errors.push('استلمنا من: اختر الحساب الذي دخل عليه المبلغ.');
        const inAmount = takesIn ? positive(body.from.amount) : null;
        if (takesIn && inAmount === null) {
          errors.push(
            repay ? 'أدخل المبلغ المسدَّد.'
              : received === 'part' ? 'أدخل المبلغ الذي دفعه الزبون، أو اختر «لم نستلم شيئاً».'
                : offIn ? 'استلمنا من: أدخل المبلغ المحوَّل.'
                  : 'استلمنا من: أدخل المبلغ المستلم.',
          );
        }
        // «حوّل لنا مبلغاً»: العمولة من المبلغ كله وبعملته، وفقط إذا كان الحساب المستلِم PayPal.
        // الصافي يُحوَّل لعملة المكتب بسعر الصرف إن اختلفت العملة. (القاعدة تعيد حسابه وتحفظه.)
        const okOffice = office?.active ? office : undefined;
        let inRate: string | null = null;
        let netOffice: string | null = null;
        if (offIn && okOffice && inAccount && inAmount !== null) {
          const needRate = inAccount.currency !== okOffice.currency;
          inRate = needRate ? positive(body.officeInRate) : null;
          if (needRate && inRate === null) errors.push(`أدخل سعر الصرف (${inAccount.currency} لكل 1 ${okOffice.currency}).`);
          else {
            netOffice = (await client.query<{ net: string }>(
              `SELECT (CASE WHEN $3::numeric IS NULL THEN x.net ELSE round(x.net / $3::numeric, 2) END)::numeric(18,4)::text AS net
               FROM (SELECT $1::numeric - round($1::numeric * $2::numeric / 100, 2) AS net) x`,
              [inAmount, inAccount.paypal ? okOffice.pct : '0', inRate],
            )).rows[0]!.net;
            if (compareAmounts(netOffice, '0') <= 0) {
              errors.push('الصافي للمكتب بعد العمولة وسعر الصرف يجب أن يكون أكبر من صفر.');
              netOffice = null;
            }
          }
        }
        // سلّمنا إلى
        let outAmount: string | null = null;
        if (delivers) {
          if (!toOffice && !body.to.name) errors.push('سلّمنا إلى: اسم الزبون إلزامي، حتى لو كان عابراً.');
          if (!outAccount) errors.push('سلّمنا إلى: اختر الحساب الذي خرج منه المبلغ.');
          // «نسلّمه الصافي كاملاً» بعملة المكتب: المسلَّم = الصافي، ولا يُكتب يدوياً
          const autoNet = offIn && body.officeUse === 'all' && !!okOffice && outAccount?.currency === okOffice.currency;
          if (autoNet) outAmount = netOffice;
          else {
            outAmount = positive(body.to.amount);
            if (outAmount === null) errors.push('سلّمنا إلى: أدخل المبلغ المسلَّم.');
          }
        }
        // ما سلّمناه بغير عملة المكتب: سعر الصرف يُكتب كل مرة
        let outRate: string | null = null;
        if (delivers && okOffice && outAccount && outAccount.currency !== okOffice.currency) {
          outRate = positive(body.officeRate);
          if (outRate === null) errors.push(`أدخل سعر الصرف (${outAccount.currency} لكل 1 ${okOffice.currency}).`);
        }

        // سداد دين: بنفس عملة الدين، ولا يتجاوزه. الدين القديم والمؤقت لا يُجمعان (القاعدة 48):
        // كل سداد على نوع واحد، يُختار إذا كان على الزبون النوعان بالعملة نفسها.
        let debtClass: 'TEMP' | 'LEGACY' = 'TEMP';
        if (repay && debtor && inAccount) {
          const debts = await client.query<{ cls: 'temp' | 'legacy'; currency: string; balance: string }>(
            `SELECT 'temp' AS cls, currency, balance::text AS balance FROM v_customer_balances
             WHERE customer_id = $1 AND balance > 0
             UNION ALL
             SELECT 'legacy', currency, balance::text FROM v_customer_legacy_balances
             WHERE customer_id = $1 AND balance > 0
             ORDER BY 1 DESC, 2`,
            [debtor.id],
          );
          const inCurrency = debts.rows.filter((row) => row.currency === inAccount.currency);
          const label = (cls: 'temp' | 'legacy') => (cls === 'legacy' ? 'دين قديم' : 'دين مؤقت');
          const chosen = body.debtClass
            ? inCurrency.find((row) => row.cls === body.debtClass)
            : inCurrency.length === 1 ? inCurrency[0] : undefined;
          if (!debts.rowCount) errors.push('لا يوجد دين مفتوح على الزبون.');
          else if (!inCurrency.length) {
            const currencies = [...new Set(debts.rows.map((row) => row.currency))];
            errors.push(`لا يوجد على الزبون دين بـ ${inAccount.currency}. اختر حساباً بعملة الدين (${currencies.join('، ')}).`);
          } else if (!body.debtClass && inCurrency.length > 1) {
            errors.push('على الزبون دين قديم ودين مؤقت بهذه العملة. اختر أي دين يُسدَّد.');
          } else if (!chosen) {
            errors.push(`لا يوجد على الزبون ${label(body.debtClass!)} بـ ${inAccount.currency}.`);
          } else {
            debtClass = chosen.cls === 'legacy' ? 'LEGACY' : 'TEMP';
            if (inAmount !== null && compareAmounts(inAmount, chosen.balance) > 0) {
              errors.push(`المبلغ أكبر من ${chosen.cls === 'legacy' ? 'الدين القديم' : 'الدين المؤقت'} (${formatAmount(chosen.balance)} ${inAccount.currency}).`);
            }
          }
        }

        // الدين: بعملة ما سلّمناه
        let debt: { amount: string; currency: string; total: string; sourceAmount: string | null; rate: string | null } | null = null;
        if (hasDebt && outAccount) {
          const currency = outAccount.currency;
          const total = positive(body.total);
          const rate = currency === 'EGP' ? positive(body.debtRate) : null;
          if (currency !== 'EGP' && !(DEBT_CURRENCIES as readonly string[]).includes(currency)) {
            errors.push(`لا يُسجَّل دين بعملة ${currency}. عملات الدين: USD · ILS · JOD · EUR، والجنيه يُسجَّل بالدولار.`);
          } else if (received === 'part' && inAccount && inAccount.currency !== currency) {
            errors.push(`«استلمنا جزءاً» يكون بعملة ما سلّمناه (${currency})، والباقي دين بنفس العملة. اختر حساب استلام بـ ${currency}.`);
          } else if (total === null) errors.push('أدخل المبلغ الكلي للحوالة.');
          else if (received === 'part' && inAmount !== null && compareAmounts(inAmount, total) >= 0) {
            errors.push('المبلغ المدفوع يساوي الكلي أو أكبر منه. اختر «استلمنا كامل المبلغ».');
          } else if (currency === 'EGP' && rate === null) errors.push('أدخل سعر صرف صحيح.');
          else if (received === 'none' || inAmount !== null) {
            const rest = received === 'part' ? sumAmounts([total, `-${inAmount!}`]) : total;
            if (rate === null) debt = { amount: rest, currency, total, sourceAmount: null, rate: null };
            else {
              // الجنيه: الباقي ÷ السعر، بحساب numeric في القاعدة
              const usd = (await client.query<{ usd: string }>('SELECT round($1::numeric / $2::numeric, 2)::text AS usd', [rest, rate])).rows[0]!.usd;
              if (compareAmounts(usd, '0') <= 0) errors.push('أدخل سعر صرف صحيح.');
              else debt = { amount: usd, currency: 'USD', total, sourceAmount: rest, rate };
            }
          }
        }

        // الربح اليدوي الاختياري (لا ربح في سداد الدين)
        const profitInput = repay ? undefined : body.profit;
        const profitText = profitInput === undefined || String(profitInput).trim() === '' ? null : parseAmount(profitInput);
        if (profitInput !== undefined && String(profitInput).trim() !== '' && profitText === null) errors.push('قيمة الربح ليست رقماً.');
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
        const hasUsdt = inAccount?.currency === 'USDT' || outAccount?.currency === 'USDT';
        const profit = profitText !== null && compareAmounts(profitText, '0') > 0 ? profitText : null;
        const at = body.at ?? null;
        const group = await client.query<{ id: string; number: string }>(
          `INSERT INTO operation_groups (kind, operation_at, profit, profit_currency, notes)
           VALUES ('TRANSFER', COALESCE(($1::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()), $2, $3, $4)
           RETURNING id, number`,
          [at, profit, profit ? (hasUsdt ? 'USDT' : 'USD') : null, body.notes || null],
        );
        const insert = (type: 'IN' | 'OUT', amount: string, account: AccountRow, party: { name: string; phone?: string | null; customerId?: string; officeId?: string }) =>
          client.query(
            `INSERT INTO transfers (group_id, type, amount, currency, party_name, party_phone,
                                    source_account_currency_id, destination_account_currency_id, transfer_at, customer_id, office_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(($9::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()), $10, $11)`,
            [group.rows[0]!.id, type, amount, account.currency, party.name, party.phone || null,
             type === 'OUT' ? account.id : null, type === 'IN' ? account.id : null, at, party.customerId ?? null, party.officeId ?? null],
          );
        // الدخول أولاً، فيُحتسب في رصيد التسليم إن كان الحساب نفسه
        if (takesIn) await insert('IN', inAmount!, inAccount!, body.from);
        if (delivers) await insert('OUT', outAmount!, outAccount!, body.to);
        // أثر الحوالة على رصيد المكتب بعد حركتيها: القاعدة تحسب العمولة والمبلغ بعملة المكتب (MD028)
        if (office) {
          const move = (kind: 'IN' | 'OUT', rate: string | null) =>
            client.query('INSERT INTO office_movements (group_id, office_id, kind, rate) VALUES ($1, $2, $3, $4)', [
              group.rows[0]!.id, office.id, kind, rate,
            ]);
          if (offIn) await move('IN', inRate);
          if (delivers) await move('OUT', outRate);
        }
        // حركة الدين أو السداد بعد حركتي الحوالة: القاعدة تطابقها معهما (MD027)
        if (repay) {
          await client.query(
            `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, debt_class)
             VALUES ($1, $2, 'PAYMENT', $3, $4, $5)`,
            [group.rows[0]!.id, body.from.customerId, inAccount!.currency, inAmount, debtClass],
          );
        } else if (debt) {
          await client.query(
            `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, total_amount, source_amount, source_currency, rate)
             VALUES ($1, $2, 'DEBT', $3, $4, $5, $6, $7, $8)`,
            [group.rows[0]!.id, body.from.customerId, debt.currency, debt.amount, debt.total, debt.sourceAmount, debt.rate ? 'EGP' : null, debt.rate],
          );
        }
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
        const found = await client.query<AccountRow & { providerId: string; provider: string; providerType: string }>(
          `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance,
                  p.id AS "providerId", p.name AS provider, p.type AS "providerType"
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
        // الاستثناء الوحيد (القرار 32): من PayPal بالدولار إلى حساب USDT في تطبيق بطاقات. الدولار الواحد = USDT واحد.
        else if (destination.currency !== source.currency && !usdToCardUsdt(source, destination)) errors.push('النقل الداخلي بنفس العملة فقط.');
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
        return { id: group.rows[0]!.id, number: group.rows[0]!.number, source: source.title, destination: destination!.title, currency: source.currency, destinationCurrency: destination!.currency };
      });
    } catch (error) {
      if (error instanceof InputError) return fail(reply, 400, 'INVALID_INPUT', error.messages[0]!, error.messages);
      throw error;
    }
  });
}
