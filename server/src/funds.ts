import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, parseAmount } from './money.js';

// صندوق USDT وصندوق الجنيه (المرحلة D5، لوحتا WeightedAvg.dc.html و Egp.dc.html).
// دفتر يدوي فقط: صفقات شراء وبيع تُدخل يدوياً، ومنها متوسط التكلفة والربح.
// لا قيود ولا ربط بحساب أو حوالة أو دين. الحساب كله في القاعدة (fund_replay) بلا float.
// الصفقة المحفوظة لا تُعدَّل: إلغاء مع سبب ثم إدخال جديد.

const FUNDS = { usdt: 'USDT', egp: 'EGP' } as const;
type FundKey = keyof typeof FUNDS;
const isFund = (value: string): value is FundKey => value === 'usdt' || value === 'egp';

const dealBody = z.object({
  date: z.string().trim().max(20).default(''),
  type: z.string().default(''),
  party: z.string().trim().max(120).default(''),
  amount: z.union([z.string(), z.number()]).default(''),
  rate: z.union([z.string(), z.number()]).default(''),
});
const cancelBody = z.object({ reason: z.string().trim().max(500).default('') });
const uuid = z.string().uuid();

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

function validDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

/** رقم أدخله المستخدم. الفارغ ليس رقماً هنا (الكمية والنسبة إلزاميتان). */
function readNumber(input: string | number): string | null {
  if (String(input).trim() === '') return null;
  return parseAmount(input);
}

export function registerFunds(app: FastifyInstance, pool: Pool): void {
  // ملخص الصندوق وسجل صفقاته، وأرصدة الحسابات الحقيقية بعملته للمقارنة فقط.
  app.get<{ Params: { fund: string } }>('/api/funds/:fund', { preHandler: requireAuth }, async (request, reply) => {
    if (!isFund(request.params.fund)) return fail(reply, 404, 'NOT_FOUND', 'الصندوق غير موجود.');
    const fund = FUNDS[request.params.fund];
    const [summary, deals, accounts, today] = await Promise.all([
      pool.query<{ stock: string; avg: string; cost: string; perUnit: string; pnl: string }>(
        `SELECT round(r.stock_after, 2)::text AS stock,
                round(CASE WHEN $1 = 'USDT' THEN r.avg_after
                           WHEN r.stock_after > 0 AND r.cost_after > 0 THEN r.stock_after / r.cost_after
                           ELSE 0 END, 4)::text AS avg,
                round(COALESCE(r.cost_after, 0), 2)::text AS cost,
                round(CASE WHEN r.stock_after > 0 AND r.cost_after > 0 THEN r.cost_after / r.stock_after ELSE 0 END, 4)::text AS "perUnit",
                round(r.pnl_total, 2)::text AS pnl
         FROM fund_replay($1) r ORDER BY r.ord DESC LIMIT 1`,
        [fund],
      ),
      pool.query(
        `SELECT d.id, to_char(d.deal_date, 'YYYY-MM-DD') AS date, d.kind AS type, d.party,
                d.quantity::text AS amount, trim_scale(d.rate)::text AS rate,
                d.cancelled_at IS NOT NULL AS cancelled, d.cancel_reason AS reason,
                round(CASE WHEN $1 = 'EGP' THEN d.quantity / d.rate END, 2)::text AS usd,
                round(r.sale, 2)::text AS sale, round(r.cost_sold, 2)::text AS "costSold",
                round(r.pnl, 2)::text AS pnl, round(r.avg_after, 4)::text AS avg,
                round(r.stock_after, 2)::text AS "stockAfter"
         FROM fund_deals d
         LEFT JOIN fund_replay($1) r ON r.deal_id = d.id
         WHERE d.fund = $1
         ORDER BY d.deal_date DESC, d.seq DESC`,
        [fund],
      ),
      // الحسابات التي تحمل عملة الصندوق فعلاً (خزنة العملة: بلا PayPal). للمقارنة فقط.
      pool.query<{ name: string; balance: string }>(
        `SELECT p.name || ' – ' || a.name AS name, b.balance::text AS balance
         FROM v_account_currency_balances b
         JOIN accounts a ON a.id = b.account_id
         JOIN providers p ON p.id = a.provider_id
         WHERE b.currency = $1 AND b.vault_key = b.currency AND (a.status <> 'CLOSED' OR b.balance <> 0)
         ORDER BY p.is_builtin DESC, p.created_at, p.name, a.created_at, a.id`,
        [fund],
      ),
      pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today"),
    ]);
    const total = await pool.query<{ total: string; diff: string }>(
      `SELECT round(t.total, 2)::text AS total, round($2::numeric - t.total, 2)::text AS diff
       FROM (SELECT COALESCE(sum(x), 0) AS total FROM unnest($1::numeric[]) x) t`,
      [accounts.rows.map((a) => a.balance), summary.rows[0]?.stock ?? '0'],
    );
    return {
      fund,
      today: today.rows[0]!.today,
      summary: summary.rows[0] ?? { stock: '0.00', avg: '0.0000', cost: '0.00', perUnit: '0.0000', pnl: '0.00' },
      deals: deals.rows,
      accounts: accounts.rows,
      accountsTotal: total.rows[0]!.total,
      // رصيد الصندوق ناقص مجموع الحسابات
      diff: total.rows[0]!.diff,
    };
  });

  // إضافة صفقة (شراء أو بيع). القاعدة ترفض البيع بأكثر من المتاح في تاريخه، والتاريخ في المستقبل.
  app.post<{ Params: { fund: string } }>('/api/funds/:fund/deals', { preHandler: requireAuth }, async (request, reply) => {
    if (!isFund(request.params.fund)) return fail(reply, 404, 'NOT_FOUND', 'الصندوق غير موجود.');
    const fund = FUNDS[request.params.fund];
    const parsed = dealBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    const bad = (message: string) => fail(reply, 400, 'INVALID_INPUT', message);
    if (!validDate(body.date)) return bad('أدخل التاريخ بصيغة YYYY-MM-DD.');
    if (body.type !== 'BUY' && body.type !== 'SELL') return bad('اختر نوع الصفقة: شراء أو بيع.');
    const amount = readNumber(body.amount);
    if (amount === null || compareAmounts(amount, '0') <= 0) {
      return bad(fund === 'USDT' ? 'يرجى إدخال مبلغ صالح وأكبر من الصفر.' : 'يرجى إدخال كمية جنيه صالحة وأكبر من الصفر.');
    }
    const rate = readNumber(body.rate);
    if (fund === 'USDT' && rate === null) return bad('يرجى إدخال نسبة مئوية صالحة.');
    if (fund === 'EGP' && (rate === null || compareAmounts(rate, '0') <= 0)) return bad('يرجى إدخال سعر صرف صالح وأكبر من الصفر.');
    const created = await withTransaction(pool, request.user!.id, (client) =>
      client.query<{ id: string }>(
        `INSERT INTO fund_deals (fund, deal_date, kind, party, quantity, rate) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [fund, body.date, body.type, body.party, amount, rate],
      ),
    );
    reply.code(201);
    return { id: created.rows[0]!.id };
  });

  // إلغاء صفقة مع سبب إلزامي. تبقى في السجل «ملغاة» ولا تدخل في الحساب.
  app.post<{ Params: { id: string } }>('/api/funds/deals/:id/cancel', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = cancelBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الصفقة غير موجودة.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    if (!parsed.data.reason) return fail(reply, 400, 'INVALID_INPUT', 'اكتب سبب الإلغاء.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query('UPDATE fund_deals SET cancel_reason = $2 WHERE id = $1', [request.params.id, parsed.data.reason]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'الصفقة غير موجودة.');
    return { id: request.params.id };
  });
}
