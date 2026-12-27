import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, parseAmount } from './money.js';

// الديون القديمة والديون المؤقتة (قرار 27/12/2026، القاعدة 48، migration 0036).
//  - المؤقتة: الدين الذي يأتي من الحوالة، كل دين بما بقي منه (السداد يغطي الأقدم أولاً).
//  - القديمة: ديون ما قبل النظام، تُسجَّل من «تسجيل دين قديم» ولا تمس أي رصيد ولا رأس المال.
// لا دمج بين النوعين، والسداد من نموذج الحوالة باختيار النوع. القواعد في القاعدة (MD035).

/** عملات الدين القديم الجديد (قرار 27/12/2026): الدولار والشيكل والدينار فقط. */
export const LEGACY_CURRENCIES = ['USD', 'ILS', 'JOD'] as const;

/** الديون المؤقتة المفتوحة، الأقدم أولاً. مشتركة بين صفحة الديون وتذكير لوحة التحكم. */
export const OPEN_TEMP_DEBTS = `
  SELECT t.movement_id AS id, t.customer_id AS "customerId", c.full_name AS customer, c.address, c.is_active AS active,
         g.id AS "operationId", g.number AS ref, t.kind::text AS kind,
         t.currency, t.amount::text AS amount, t.remaining::text AS remaining,
         to_char(t.debt_date, 'YYYY-MM-DD') AS date,
         ((now() AT TIME ZONE 'Asia/Jerusalem')::date - t.debt_date) AS days
  FROM v_customer_temp_debts t
  JOIN customers c ON c.id = t.customer_id
  JOIN operation_groups g ON g.id = t.group_id
  WHERE t.remaining > 0
  ORDER BY t.entry_at, t.movement_id`;

const uuid = z.string().uuid();
const legacyBody = z.object({
  customerId: z.string().max(40).default(''),
  currency: z.string().max(8).default(''),
  amount: z.union([z.string().max(40), z.number()]).optional(),
  date: z.string().max(10).default(''),
  note: z.string().trim().max(300).nullish(),
});
const cancelBody = z.object({ reason: z.string().trim().max(500).default('') });

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

export function registerDebts(app: FastifyInstance, pool: Pool): void {
  // صفحة الديون: التبويبان معاً. البحث والفلترة في الواجهة.
  app.get('/api/debts', { preHandler: requireAuth }, async () => {
    const [today, temp, legacy] = await Promise.all([
      pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today"),
      pool.query(OPEN_TEMP_DEBTS),
      pool.query(
        `SELECT d.id, d.number, d.customer_id AS "customerId", c.full_name AS customer, c.address, c.is_active AS active,
                d.currency, d.amount::text AS amount, d.remaining::text AS remaining,
                to_char(d.debt_date, 'YYYY-MM-DD') AS date, d.note, d.imported,
                to_char(d.last_payment_date, 'YYYY-MM-DD') AS "lastPaymentDate",
                d.last_payment_amount::text AS "lastPaymentAmount",
                d.cancelled_at IS NOT NULL AS cancelled, d.cancel_reason AS reason
         FROM v_customer_legacy_debts d
         JOIN customers c ON c.id = d.customer_id
         ORDER BY d.debt_date, d.created_at, d.id`,
      ),
    ]);
    return { today: today.rows[0]!.today, temporary: temp.rows, legacy: legacy.rows };
  });

  // «تسجيل دين قديم»: الزبون المسجّل، المبلغ والعملة، متى تداين، وملاحظة اختيارية.
  app.post('/api/legacy-debts', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = legacyBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    if (!uuid.safeParse(body.customerId).success) return fail(reply, 400, 'INVALID_INPUT', 'اختر الزبون من قائمة الزبائن المسجّلين.');
    if (!(LEGACY_CURRENCIES as readonly string[]).includes(body.currency)) {
      return fail(reply, 400, 'INVALID_INPUT', 'اختر العملة: الدولار أو الشيكل أو الدينار.');
    }
    const amount = body.amount === undefined || String(body.amount).trim() === '' ? null : parseAmount(body.amount);
    if (amount === null || compareAmounts(amount, '0') <= 0) return fail(reply, 400, 'INVALID_INPUT', 'أدخل مبلغ الدين رقماً موجباً.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date) || Number.isNaN(Date.parse(body.date))) {
      return fail(reply, 400, 'INVALID_INPUT', 'أدخل تاريخ الدين.');
    }
    // قواعد القاعدة (MD035، MD024) تصل برسالتها عبر معالج الأخطاء العام.
    const created = await withTransaction(pool, request.user!.id, (client) =>
      client.query<{ id: string; number: string }>(
        `INSERT INTO customer_legacy_debts (customer_id, currency, amount, debt_date, note)
         SELECT $1, $2, $3, $4, $5 WHERE EXISTS (SELECT 1 FROM customers WHERE id = $1)
         RETURNING id, number`,
        [body.customerId, body.currency, amount, body.date, body.note || null],
      ),
    );
    if (!created.rows[0]) return fail(reply, 400, 'INVALID_INPUT', 'اختر الزبون من قائمة الزبائن المسجّلين.');
    reply.code(201);
    return created.rows[0];
  });

  // الدين القديم لا يُحذف ولا يُعدَّل: يُلغى مع سبب إلزامي، ويبقى في السجل.
  app.post<{ Params: { id: string } }>('/api/legacy-debts/:id/cancel', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = cancelBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الدين غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    if (!parsed.data.reason) return fail(reply, 400, 'INVALID_INPUT', 'سبب الإلغاء إلزامي.');
    const updated = await withTransaction(pool, request.user!.id, async (client) => {
      const found = await client.query<{ cancelled: boolean }>(
        'SELECT cancelled_at IS NOT NULL AS cancelled FROM customer_legacy_debts WHERE id = $1 FOR UPDATE',
        [request.params.id],
      );
      if (!found.rows[0]) return 'missing' as const;
      if (found.rows[0].cancelled) return 'cancelled' as const;
      await client.query('UPDATE customer_legacy_debts SET cancelled_at = now(), cancel_reason = $2 WHERE id = $1', [
        request.params.id,
        parsed.data.reason,
      ]);
      return 'ok' as const;
    });
    if (updated === 'missing') return fail(reply, 404, 'NOT_FOUND', 'الدين غير موجود.');
    if (updated === 'cancelled') return fail(reply, 422, 'RULE_VIOLATION', 'الدين ملغى من قبل.');
    return { id: request.params.id, cancelled: true };
  });
}
