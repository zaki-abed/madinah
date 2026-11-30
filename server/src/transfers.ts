import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, formatAmount, parseAmount } from './money.js';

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
  notes: z.string().trim().max(1000).nullish(),
});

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
                to_char(b.opening_date, 'YYYY-MM-DD') AS "openingDate", p.type AS "providerType"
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
    return {
      accounts: accounts.rows,
      nextNumbers: {
        transfer: `TR-${next.rows[0]!.transfer}`,
        internal: `NT-${next.rows[0]!.internal.padStart(4, '0')}`,
      },
    };
  });

  // ───────────── نقل داخلي (لوحة Internal.dc.html) ─────────────
  app.post('/api/internal-transfers', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = internalBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    try {
      return await withTransaction(pool, request.user!.id, async (client) => {
        const found = await client.query<AccountRow>(
          `SELECT b.account_currency_id AS id, b.currency, p.name || ' – ' || a.name AS title, b.balance::text AS balance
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
        if (!destination || destination.id === source.id) errors.push('لا يوجد حساب وجهة آخر بهذه العملة.');
        else if (destination.currency !== source.currency) errors.push('النقل الداخلي بنفس العملة فقط.');
        if (errors.length) throw new InputError(errors);

        const group = await client.query<{ id: string; number: string }>(
          "INSERT INTO operation_groups (kind, notes) VALUES ('INTERNAL_TRANSFER', $1) RETURNING id, number",
          [body.notes || null],
        );
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, commission, source_account_currency_id, destination_account_currency_id)
           VALUES ($1, 'INTERNAL', $2, $3, $4, $5, $6)`,
          [group.rows[0]!.id, amount, source.currency, discountText, source.id, destination!.id],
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
