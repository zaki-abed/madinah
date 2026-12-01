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
  notes: z.string().trim().max(1000).nullish(),
});

const party = z.object({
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

  // ───────────── حوالة جديدة (لوحة Transfer.dc.html) ─────────────
  // المرحلة الثالثة: الطرفان زبونان عابران. المكتب والزبون المسجّل والدين في المرحلة الرابعة.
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

        const errors: string[] = [];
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
        const insert = (type: 'IN' | 'OUT', amount: string, account: AccountRow, party: { name: string; phone?: string | null }) =>
          client.query(
            `INSERT INTO transfers (group_id, type, amount, currency, party_name, party_phone,
                                    source_account_currency_id, destination_account_currency_id, transfer_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE(($9::timestamp AT TIME ZONE 'Asia/Jerusalem'), now()))`,
            [group.rows[0]!.id, type, amount, account.currency, party.name, party.phone || null,
             type === 'OUT' ? account.id : null, type === 'IN' ? account.id : null, at],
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
