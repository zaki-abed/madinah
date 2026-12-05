import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';

// البطاقات والربط (المرحلة C5، لوحة CardsLinks.dc.html).
// حسابات تطبيقات البطاقات (KAST و nsave) ببياناتها وبطاقاتها وربطها مع حسابات PayPal.
// آخر 4 أرقام فقط: لا رقم بطاقة كامل ولا CVV. البطاقة لا تُحذف، تُجعل «ملغاة». لا حركة مال هنا.

const uuid = z.string().uuid();
const KINDS = { 'افتراضية': 'VIRTUAL', 'فعلية': 'PHYSICAL' } as const;
const STATES = { 'فعّالة': 'ACTIVE', 'مجمّدة': 'FROZEN', 'ملغاة': 'CANCELLED' } as const;
const cardBody = z.object({
  kind: z.string().default(''),
  network: z.string().default(''),
  holder: z.string().trim().max(80).default(''),
  last4: z.string().trim().max(30).default(''),
  /** تاريخ الانتهاء MM/YY */
  expiry: z.string().trim().max(10).default(''),
  state: z.string().default('فعّالة'),
});
const linksBody = z.object({ paypalIds: z.array(uuid).max(50).default([]) });

class InputError extends Error {}
const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

/** يتحقق من حقول البطاقة برسائل واضحة، ويعيدها بصيغة القاعدة. */
function readCard(body: z.infer<typeof cardBody>) {
  const kind = KINDS[body.kind as keyof typeof KINDS];
  const status = STATES[body.state as keyof typeof STATES];
  if (!kind) throw new InputError('اختر نوع البطاقة: افتراضية أو فعلية.');
  if (body.network !== 'Visa' && body.network !== 'Mastercard') throw new InputError('اختر شبكة البطاقة: Visa أو Mastercard.');
  if (!body.holder) throw new InputError('اكتب الاسم المكتوب على البطاقة.');
  if (!/^\d{4}$/.test(body.last4)) throw new InputError('اكتب آخر 4 أرقام فقط. لا يُحفظ رقم البطاقة الكامل ولا CVV.');
  const expiry = /^(\d{1,2})\s*\/\s*(\d{2})$/.exec(body.expiry);
  if (!expiry || Number(expiry[1]) < 1 || Number(expiry[1]) > 12) throw new InputError('اكتب تاريخ الانتهاء بصيغة MM/YY.');
  if (!status) throw new InputError('اختر حالة البطاقة.');
  return { kind, network: body.network, holder: body.holder, last4: body.last4, month: Number(expiry[1]), year: 2000 + Number(expiry[2]), status };
}

export function registerCards(app: FastifyInstance, pool: Pool): void {
  async function guarded<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof InputError) {
        await fail(reply, 400, 'INVALID_INPUT', error.message);
        return undefined;
      }
      if ((error as { code?: string }).code === '23505') {
        await fail(reply, 400, 'INVALID_INPUT', 'توجد بطاقة بنفس الشبكة وآخر 4 أرقام في هذا الحساب.');
        return undefined;
      }
      throw error;
    }
  }

  // حسابات تطبيقات البطاقات ببياناتها وبطاقاتها ووثائقها وملاحظاتها، وحسابات PayPal التي يُربط معها.
  app.get('/api/cards', { preHandler: requireAuth }, async () => {
    const links = `COALESCE((SELECT json_agg(json_build_object('id', pa.id, 'name', 'PayPal · ' || pa.name) ORDER BY pa.created_at, pa.id)
                             FROM card_links l JOIN accounts pa ON pa.id = l.paypal_account_id`;
    const [accounts, paypal, today] = await Promise.all([
      pool.query(
        `SELECT a.id, p.name AS provider, p.template, a.name, a.status, u.full_name AS responsible, a.responsible_id AS "responsibleId", a.details,
                json_build_object('documents', a.supports_documents, 'limits', a.supports_limits, 'cards', a.supports_cards) AS supports,
                COALESCE((SELECT json_agg(json_build_object('id', b.account_currency_id, 'currency', b.currency, 'balance', b.balance::text) ORDER BY b.account_currency_id)
                          FROM v_account_currency_balances b WHERE b.account_id = a.id), '[]'::json) AS currencies,
                ARRAY(SELECT x FROM unnest(p.currencies) AS x WHERE NOT EXISTS (SELECT 1 FROM account_currencies ac WHERE ac.account_id = a.id AND ac.currency = x)) AS addable,
                account_has_movements(a.id) AS "hasMovements",
                (SELECT count(DISTINCT (l.source_type, l.source_id))::int FROM ledger_entries l JOIN account_currencies ac ON ac.id = l.account_currency_id
                 WHERE ac.account_id = a.id) AS "movementsCount",
                COALESCE((SELECT json_agg(json_build_object(
                            'id', c.id, 'kind', c.kind, 'network', c.network, 'holder', c.holder_name, 'last4', c.last4,
                            'expiry', lpad(c.exp_month::text, 2, '0') || '/' || lpad((c.exp_year % 100)::text, 2, '0'),
                            'status', c.status,
                            'links', ${links} WHERE l.card_id = c.id), '[]'::json))
                            ORDER BY c.created_at, c.id)
                          FROM cards c WHERE c.account_id = a.id), '[]'::json) AS cards,
                ${links} WHERE l.receive_account_id = a.id), '[]'::json) AS "receiveLinks",
                COALESCE((SELECT json_agg(json_build_object('id', d.id, 'type', d.doc_type, 'holder', d.holder_name,
                            'expiry', to_char(d.expiry_date, 'YYYY-MM-DD'), 'note', d.note) ORDER BY d.created_at, d.id)
                          FROM account_documents d WHERE d.account_id = a.id), '[]'::json) AS documents,
                COALESCE((SELECT json_agg(n.body ORDER BY n.created_at, n.id) FROM account_notes n WHERE n.account_id = a.id), '[]'::json) AS notes
         FROM accounts a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users u ON u.id = a.responsible_id
         WHERE a.supports_cards
         ORDER BY p.is_builtin DESC, p.created_at, p.name, a.created_at, a.id`,
      ),
      pool.query(
        `SELECT a.id, 'PayPal · ' || a.name AS name FROM accounts a JOIN providers p ON p.id = a.provider_id
         WHERE p.type = 'PAYPAL' ORDER BY a.created_at, a.id`,
      ),
      pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today"),
    ]);
    return { today: today.rows[0]!.today, accounts: accounts.rows, paypal: paypal.rows };
  });

  // إضافة بطاقة لحساب تطبيق بطاقات
  app.post<{ Params: { id: string } }>('/api/cards/accounts/:id/cards', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = cardBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    return guarded(reply, async () => {
      const card = readCard(parsed.data);
      const exists = await pool.query('SELECT 1 FROM accounts WHERE id = $1', [request.params.id]);
      if (!exists.rowCount) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');
      const created = await withTransaction(pool, request.user!.id, (client) =>
        client.query<{ id: string }>(
          `INSERT INTO cards (account_id, kind, network, holder_name, last4, exp_month, exp_year, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [request.params.id, card.kind, card.network, card.holder, card.last4, card.month, card.year, card.status],
        ),
      );
      reply.code(201);
      return { id: created.rows[0]!.id };
    });
  });

  // تعديل بطاقة (النوع، الشبكة، الاسم، آخر 4، الانتهاء، الحالة). لا حذف: «ملغاة» تبقى في السجل.
  app.patch<{ Params: { id: string } }>('/api/cards/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = cardBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'البطاقة غير موجودة.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    return guarded(reply, async () => {
      const card = readCard(parsed.data);
      const updated = await withTransaction(pool, request.user!.id, (client) =>
        client.query(
          `UPDATE cards SET kind = $2, network = $3, holder_name = $4, last4 = $5, exp_month = $6, exp_year = $7, status = $8 WHERE id = $1`,
          [request.params.id, card.kind, card.network, card.holder, card.last4, card.month, card.year, card.status],
        ),
      );
      if (!updated.rowCount) return fail(reply, 404, 'NOT_FOUND', 'البطاقة غير موجودة.');
      return { id: request.params.id };
    });
  });

  // «تعديل الربط»: يستبدل حسابات PayPal المربوطة ببطاقة (card) أو بحساب استلام الدولار (receive).
  app.post<{ Params: { side: string; id: string } }>('/api/cards/links/:side/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = linksBody.safeParse(request.body ?? {});
    const side = request.params.side;
    if ((side !== 'card' && side !== 'receive') || !uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'العنصر غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const column = side === 'card' ? 'card_id' : 'receive_account_id';
    const ids = [...new Set(parsed.data.paypalIds)];
    const found = await withTransaction(pool, request.user!.id, async (client) => {
      const target = await client.query(side === 'card' ? 'SELECT 1 FROM cards WHERE id = $1' : 'SELECT 1 FROM accounts WHERE id = $1', [request.params.id]);
      if (!target.rowCount) return false;
      await client.query(`DELETE FROM card_links WHERE ${column} = $1 AND NOT (paypal_account_id = ANY ($2))`, [request.params.id, ids]);
      for (const paypalId of ids) {
        await client.query(
          `INSERT INTO card_links (${column}, paypal_account_id)
           SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM card_links WHERE ${column} = $1 AND paypal_account_id = $2)`,
          [request.params.id, paypalId],
        );
      }
      return true;
    });
    if (!found) return fail(reply, 404, 'NOT_FOUND', 'العنصر غير موجود.');
    return { id: request.params.id, paypalIds: ids };
  });
}
