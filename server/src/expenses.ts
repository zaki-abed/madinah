import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, formatAmount, parseAmount } from './money.js';

// المصاريف (المرحلة B6، لوحة Expenses.dc.html، قرارات 05/12/2026).
// كل مصروف يُخصم من حساب ويظهر في كشفه، برقم EX-0001. لا تعديل بعد الحفظ: إلغاء بسبب ثم إدخال جديد.
// البنود والأنواع تُدار من الشاشة. المستفيد إلزامي لبند «المكافآت» فقط، من فريق العمل.
// القواعد المالية كلها في القاعدة (MD032 وما يشترك مع الحوالات)، وهنا رسائل اللوحة بترتيبها.

const uuid = z.string().uuid();
const expenseBody = z.object({
  categoryId: z.string().default(''),
  typeId: z.string().default(''),
  beneficiaryId: z.string().default(''),
  date: z.string().trim().max(20).default(''),
  accountCurrencyId: z.string().default(''),
  amount: z.union([z.string(), z.number()]).default(''),
  note: z.string().trim().max(500).default(''),
});
const cancelBody = z.object({ reason: z.string().trim().max(500).default('') });
const nameBody = z.object({ name: z.string().max(80).optional(), active: z.boolean().optional() });

class InputError extends Error {}
const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });
const clean = (name: string | undefined) => (name ?? '').replace(/\s+/g, ' ').trim();
const isUuid = (value: string) => uuid.safeParse(value).success;

function validDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

export function registerExpenses(app: FastifyInstance, pool: Pool): void {
  /** أخطاء الإدخال برسائلها، وتكرار الاسم برسالة اللوحة. */
  async function guarded<T>(reply: FastifyReply, duplicate: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof InputError) {
        await fail(reply, 400, 'INVALID_INPUT', error.message);
        return undefined;
      }
      if ((error as { code?: string }).code === '23505') {
        await fail(reply, 400, 'INVALID_INPUT', duplicate);
        return undefined;
      }
      throw error;
    }
  }

  // الصفحة كلها: البنود وأنواعها، الحسابات بأرصدتها، فريق العمل، وسجل المصاريف.
  app.get('/api/expenses', { preHandler: requireAuth }, async (request) => {
    const [today, categories, accounts, team, expenses] = await Promise.all([
      pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today"),
      pool.query(
        `SELECT c.id, c.name, c.is_active AS active, c.is_bonus AS bonus, c.tone,
                (SELECT count(*)::int FROM expenses e WHERE e.category_id = c.id) AS uses,
                COALESCE((SELECT json_agg(json_build_object(
                            'id', t.id, 'name', t.name, 'active', t.is_active,
                            'uses', (SELECT count(*)::int FROM expenses e WHERE e.type_id = t.id)) ORDER BY t.seq)
                          FROM expense_types t WHERE t.category_id = c.id), '[]'::json) AS types
         FROM expense_categories c ORDER BY c.seq`,
      ),
      pool.query(
        `SELECT b.account_currency_id AS id, p.name || ' – ' || a.name AS name, b.currency, b.balance::text AS balance,
                a.status = 'ACTIVE' AS active
         FROM v_account_currency_balances b
         JOIN accounts a ON a.id = b.account_id
         JOIN providers p ON p.id = a.provider_id
         JOIN account_currencies ac ON ac.id = b.account_currency_id
         WHERE p.type <> 'CARD_APP'  -- تطبيقات البطاقات: النقل الداخلي فقط، لا مصاريف (القرار 31)
         ORDER BY p.is_builtin DESC, p.created_at, p.name, a.created_at, a.id, ac.created_at, ac.id`,
      ),
      pool.query('SELECT id, full_name AS name FROM users WHERE is_active ORDER BY created_at, id'),
      pool.query(
        `SELECT e.id, e.number, to_char(e.expense_date, 'YYYY-MM-DD') AS date,
                e.category_id AS "categoryId", e.type_id AS "typeId", t.name AS type,
                bu.full_name AS beneficiary, e.account_currency_id AS "accountCurrencyId",
                p.name || ' – ' || a.name AS account, e.currency, e.amount::text AS amount,
                e.notes AS note, cu.full_name AS by,
                e.cancelled_at IS NOT NULL AS cancelled, e.cancel_reason AS reason
         FROM expenses e
         JOIN expense_types t ON t.id = e.type_id
         JOIN account_currencies ac ON ac.id = e.account_currency_id
         JOIN accounts a ON a.id = ac.account_id
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users bu ON bu.id = e.beneficiary_id
         LEFT JOIN users cu ON cu.id = e.created_by
         ORDER BY e.expense_date DESC, e.number DESC`,
      ),
    ]);
    return {
      today: today.rows[0]!.today,
      me: request.user!.id,
      categories: categories.rows,
      accounts: accounts.rows,
      team: team.rows,
      expenses: expenses.rows,
    };
  });

  // إضافة مصروف. رسائل التحقق بنصوص اللوحة وترتيبها، والقاعدة تفرض القواعد نفسها.
  app.post('/api/expenses', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = expenseBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    return guarded(reply, '', async () => {
      const category = isUuid(body.categoryId)
        ? (await pool.query<{ bonus: boolean }>('SELECT is_bonus AS bonus FROM expense_categories WHERE id = $1', [body.categoryId])).rows[0]
        : undefined;
      if (!category) throw new InputError('اختر البند.');
      const type = isUuid(body.typeId)
        ? (await pool.query('SELECT 1 FROM expense_types WHERE id = $1 AND category_id = $2', [body.typeId, body.categoryId])).rowCount
        : 0;
      if (!type) throw new InputError('اختر النوع.');
      if (category.bonus && !isUuid(body.beneficiaryId)) throw new InputError('اختر المستفيد من فريق العمل.');
      if (!body.date) throw new InputError('أدخل التاريخ.');
      if (!validDate(body.date)) throw new InputError('أدخل تاريخاً صحيحاً.');
      const account = isUuid(body.accountCurrencyId)
        ? (await pool.query<{ balance: string; currency: string }>(
            'SELECT balance::text AS balance, currency FROM v_account_currency_balances WHERE account_currency_id = $1',
            [body.accountCurrencyId],
          )).rows[0]
        : undefined;
      if (!account) throw new InputError('اختر الحساب.');
      const amount = String(body.amount).trim() === '' ? null : parseAmount(body.amount);
      if (amount === null || compareAmounts(amount, '0') <= 0) throw new InputError('أدخل مبلغاً صحيحاً أكبر من صفر.');
      // فحص مبكر برسالة اللوحة. القاعدة تعيد الفحص نفسه بقفل الحساب عند الحفظ.
      if (compareAmounts(amount, account.balance) > 0) {
        throw new InputError(`المبلغ أكبر من رصيد الحساب المتاح (${formatAmount(account.balance)} ${account.currency}).`);
      }
      const created = await withTransaction(pool, request.user!.id, (client) =>
        client.query<{ id: string; number: string }>(
          `INSERT INTO expenses (expense_date, category_id, type_id, beneficiary_id, account_currency_id, amount, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, number`,
          [body.date, body.categoryId, body.typeId, category.bonus ? body.beneficiaryId : null, body.accountCurrencyId, amount, body.note],
        ),
      );
      reply.code(201);
      return created.rows[0]!;
    });
  });

  // إلغاء مصروف مع سبب إلزامي: يبقى في السجل «ملغى» ويعود المبلغ إلى رصيد الحساب.
  app.post<{ Params: { id: string } }>('/api/expenses/:id/cancel', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = cancelBody.safeParse(request.body ?? {});
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'المصروف غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    if (!parsed.data.reason) return fail(reply, 400, 'INVALID_INPUT', 'سبب الإلغاء إلزامي.');
    const updated = await withTransaction(pool, request.user!.id, (client) =>
      client.query('UPDATE expenses SET cancel_reason = $2 WHERE id = $1', [request.params.id, parsed.data.reason]),
    );
    if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'المصروف غير موجود.');
    return { id: request.params.id };
  });

  // ───────────── إدارة البنود ─────────────
  app.post('/api/expense-categories', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = nameBody.safeParse(request.body ?? {});
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const name = clean(parsed.data.name);
    return guarded(reply, `البند «${name}» موجود.`, async () => {
      if (!name) throw new InputError('اكتب اسم البند.');
      const created = await withTransaction(pool, request.user!.id, (client) =>
        client.query<{ id: string }>('INSERT INTO expense_categories (name) VALUES ($1) RETURNING id', [name]),
      );
      reply.code(201);
      return { id: created.rows[0]!.id };
    });
  });

  // تعديل اسم البند (يظهر في المصاريف السابقة أيضاً) أو إيقافه وتفعيله.
  app.patch<{ Params: { id: string } }>('/api/expense-categories/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = nameBody.safeParse(request.body ?? {});
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const name = parsed.data.name === undefined ? undefined : clean(parsed.data.name);
    return guarded(reply, `البند «${name ?? ''}» موجود.`, async () => {
      if (name === '') throw new InputError('الاسم لا يكون فارغاً.');
      const updated = await withTransaction(pool, request.user!.id, (client) =>
        client.query('UPDATE expense_categories SET name = COALESCE($2, name), is_active = COALESCE($3, is_active) WHERE id = $1', [
          request.params.id, name ?? null, parsed.data.active ?? null,
        ]),
      );
      if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
      return { id: request.params.id };
    });
  });

  // حذف بند لا مصاريف عليه (القاعدة ترفض غير ذلك، وترفض حذف بند المكافآت).
  app.delete<{ Params: { id: string } }>('/api/expense-categories/:id', { preHandler: requireAuth }, async (request, reply) => {
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
    const deleted = await withTransaction(pool, request.user!.id, (client) =>
      client.query('DELETE FROM expense_categories WHERE id = $1', [request.params.id]),
    );
    if (!deleted.rowCount) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
    return reply.code(204).send();
  });

  // ───────────── الأنواع داخل البند ─────────────
  app.post<{ Params: { id: string } }>('/api/expense-categories/:id/types', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = nameBody.safeParse(request.body ?? {});
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const name = clean(parsed.data.name);
    return guarded(reply, `النوع «${name}» موجود في هذا البند.`, async () => {
      if (!name) throw new InputError('اكتب اسم النوع.');
      const exists = await pool.query('SELECT 1 FROM expense_categories WHERE id = $1', [request.params.id]);
      if (!exists.rowCount) return fail(reply, 404, 'NOT_FOUND', 'البند غير موجود.');
      const created = await withTransaction(pool, request.user!.id, (client) =>
        client.query<{ id: string }>('INSERT INTO expense_types (category_id, name) VALUES ($1, $2) RETURNING id', [request.params.id, name]),
      );
      reply.code(201);
      return { id: created.rows[0]!.id };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/expense-types/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = nameBody.safeParse(request.body ?? {});
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'النوع غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const name = parsed.data.name === undefined ? undefined : clean(parsed.data.name);
    return guarded(reply, `النوع «${name ?? ''}» موجود في هذا البند.`, async () => {
      if (name === '') throw new InputError('الاسم لا يكون فارغاً.');
      const updated = await withTransaction(pool, request.user!.id, (client) =>
        client.query('UPDATE expense_types SET name = COALESCE($2, name), is_active = COALESCE($3, is_active) WHERE id = $1', [
          request.params.id, name ?? null, parsed.data.active ?? null,
        ]),
      );
      if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'النوع غير موجود.');
      return { id: request.params.id };
    });
  });

  app.delete<{ Params: { id: string } }>('/api/expense-types/:id', { preHandler: requireAuth }, async (request, reply) => {
    if (!isUuid(request.params.id)) return fail(reply, 404, 'NOT_FOUND', 'النوع غير موجود.');
    const deleted = await withTransaction(pool, request.user!.id, (client) =>
      client.query('DELETE FROM expense_types WHERE id = $1', [request.params.id]),
    );
    if (!deleted.rowCount) return fail(reply, 404, 'NOT_FOUND', 'النوع غير موجود.');
    return reply.code(204).send();
  });
}
