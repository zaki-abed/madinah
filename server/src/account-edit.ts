import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { parseAmount } from './money.js';
import { validateIdentity, type FormValues, type TemplateKey } from './shared/accountTemplates.js';

// التعديل من صفحة الحساب (القرار 29 في 05/12/2026): لكل قسم حفظه الخاص.
// البيانات (مع الاسم والحالة، والجهة لا تتغير)، الخصائص، الوثائق، الملاحظة، وإضافة عملة.
// كل حفظ يسجّله Trigger التدقيق في القاعدة، ومنه «سجل التعديلات». لا شيء هنا يمس رصيداً أو قيداً.

const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max);
const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const dataBody = z.object({
  name: text(80),
  status: z.enum(['ACTIVE', 'RESTRICTED', 'FROZEN', 'CLOSED']),
  responsibleId: uuid.nullable(),
  details: z.record(z.string().max(40), z.union([z.string().max(200), z.array(z.string().max(40)).max(10)])),
});
const featuresBody = z.object({ documents: z.boolean(), limits: z.boolean(), cards: z.boolean() });
const documentBody = z.object({ type: text(40), holder: text(80), expiry: dateText.nullish(), note: text(300).nullish() });
const noteBody = z.object({ body: text(2000) });
const currencyBody = z.object({
  currency: z.string().regex(/^[A-Z]{3,5}$/),
  initialBalance: z.union([z.string().max(40), z.number()]).optional(),
});

class InputError extends Error {}

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

const same = (a: unknown, b: unknown) =>
  (Array.isArray(a) ? a.join('\u0000') : String(a ?? '').trim()) === (Array.isArray(b) ? b.join('\u0000') : String(b ?? '').trim());

export function registerAccountEdit(app: FastifyInstance, pool: Pool): void {
  type Params = { Params: { id: string; docId?: string } };

  /** يتحقق من المعرّف والجسم، وينفّذ داخل transaction باسم العضو. أخطاء الإدخال برسالتها. */
  async function run<T, R>(
    request: { params: { id: string; docId?: string }; body: unknown; user?: { id: string } | null },
    reply: FastifyReply,
    schema: z.ZodType<T>,
    work: (client: import('pg').PoolClient, body: T) => Promise<R>,
  ) {
    const parsed = schema.safeParse(request.body ?? {});
    if (!parsed.success || !uuid.safeParse(request.params.id).success || (request.params.docId !== undefined && !uuid.safeParse(request.params.docId).success)) {
      return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    }
    try {
      return await withTransaction(pool, request.user!.id, async (client) => {
        const found = await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [request.params.id]);
        if (!found.rowCount) throw new InputError('الحساب غير موجود.');
        return work(client, parsed.data);
      });
    } catch (error) {
      if (error instanceof InputError) return fail(reply, 400, 'INVALID_INPUT', error.message);
      throw error;
    }
  }

  // ───────────── بيانات الحساب: الاسم والحالة والمسؤول وحقول الجهة. الجهة نفسها لا تتغير ─────────────
  app.patch<Params>('/api/accounts/:id/data', { preHandler: requireAuth }, (request, reply) =>
    run(request, reply, dataBody, async (client, body) => {
      const id = request.params.id;
      const current = (
        await client.query<{
          name: string; status: string; responsible_id: string | null; details: FormValues;
          provider_id: string; provider: string; template: TemplateKey; currencies: string[];
        }>(
          `SELECT a.name, a.status, a.responsible_id, a.details, a.provider_id, p.name AS provider, p.template,
                  COALESCE((SELECT array_agg(ac.currency ORDER BY ac.created_at, ac.id) FROM account_currencies ac WHERE ac.account_id = a.id), '{}') AS currencies
           FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = $1`,
          [id],
        )
      ).rows[0]!;

      if (!body.name) throw new InputError('اكتب اسم الحساب.');
      if (body.name !== current.name) {
        const duplicate = await client.query('SELECT 1 FROM accounts WHERE provider_id = $1 AND name = $2 AND id <> $3', [current.provider_id, body.name, id]);
        if (duplicate.rowCount) throw new InputError(`يوجد حساب بنفس الاسم في ${current.provider}.`);
      }
      if (body.responsibleId !== current.responsible_id) {
        if (!body.responsibleId) throw new InputError('حقل «المسؤول عنه في المكتب» مطلوب.');
        const staff = await client.query('SELECT 1 FROM users WHERE id = $1 AND is_active', [body.responsibleId]);
        if (!staff.rowCount) throw new InputError('المسؤول عنه في المكتب: يُختار من أعضاء فريق العمل النشطين.');
      }
      // التحقق نفسه الذي في «إضافة حساب»، بقالب الجهة وعملات الحساب
      const identity = validateIdentity(current.template, body.details as FormValues, current.currencies);
      if (identity.issues.length) throw new InputError(identity.issues.map((issue) => issue.label).join(' · '));

      const keys = new Set([...Object.keys(current.details), ...Object.keys(identity.clean)]);
      const changed =
        Number(body.name !== current.name) + Number(body.status !== current.status) + Number(body.responsibleId !== current.responsible_id) +
        [...keys].filter((key) => !same(current.details[key], identity.clean[key])).length;
      if (changed) {
        await client.query('UPDATE accounts SET name = $2, status = $3, responsible_id = $4, details = $5 WHERE id = $1', [
          id, body.name, body.status, body.responsibleId, JSON.stringify(identity.clean),
        ]);
      }
      return { changed };
    }),
  );

  // ───────────── خصائص الحساب (القاعدة ترفض الليميت لحساب بلا عملات) ─────────────
  app.patch<Params>('/api/accounts/:id/features', { preHandler: requireAuth }, (request, reply) =>
    run(request, reply, featuresBody, async (client, body) => {
      const updated = await client.query(
        `UPDATE accounts SET supports_documents = $2, supports_limits = $3, supports_cards = $4
         WHERE id = $1 AND (supports_documents, supports_limits, supports_cards) IS DISTINCT FROM ($2::boolean, $3::boolean, $4::boolean)`,
        [request.params.id, body.documents, body.limits, body.cards],
      );
      return { changed: updated.rowCount ?? 0 };
    }),
  );

  // ───────────── الوثائق: إضافة وتعديل (النوع وصاحبها إلزاميان). لا حذف ─────────────
  const readDocument = (body: z.infer<typeof documentBody>) => {
    if (!body.type || !body.holder) throw new InputError('نوع الوثيقة وصاحبها مطلوبان.');
    return [body.type, body.holder, body.expiry ?? null, body.note || null];
  };
  app.post<Params>('/api/accounts/:id/documents', { preHandler: requireAuth }, async (request, reply) => {
    const result = await run(request, reply, documentBody, async (client, body) => {
      const created = await client.query<{ id: string }>(
        'INSERT INTO account_documents (account_id, doc_type, holder_name, expiry_date, note) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [request.params.id, ...readDocument(body)],
      );
      return { id: created.rows[0]!.id };
    });
    return reply.sent ? result : reply.code(201).send(result);
  });
  app.patch<Params>('/api/accounts/:id/documents/:docId', { preHandler: requireAuth }, (request, reply) =>
    run(request, reply, documentBody, async (client, body) => {
      const updated = await client.query(
        `UPDATE account_documents SET doc_type = $3, holder_name = $4, expiry_date = $5, note = $6
         WHERE id = $2 AND account_id = $1
           AND (doc_type, holder_name, expiry_date, note) IS DISTINCT FROM ($3::text, $4::text, $5::date, $6::text)
         RETURNING id`,
        [request.params.id, request.params.docId, ...readDocument(body)],
      );
      if (!updated.rowCount) {
        const exists = await client.query('SELECT 1 FROM account_documents WHERE id = $2 AND account_id = $1', [request.params.id, request.params.docId]);
        if (!exists.rowCount) throw new InputError('الوثيقة غير موجودة.');
      }
      return { changed: updated.rowCount ?? 0 };
    }),
  );

  // ───────────── الملاحظة: نص واحد لكل حساب. النص الفارغ يحذفها ─────────────
  app.put<Params>('/api/accounts/:id/note', { preHandler: requireAuth }, (request, reply) =>
    run(request, reply, noteBody, async (client, body) => {
      const result = body.body
        ? await client.query(
            `INSERT INTO account_notes (account_id, body) VALUES ($1, $2)
             ON CONFLICT (account_id) DO UPDATE SET body = EXCLUDED.body WHERE account_notes.body IS DISTINCT FROM EXCLUDED.body`,
            [request.params.id, body.body],
          )
        : await client.query('DELETE FROM account_notes WHERE account_id = $1', [request.params.id]);
      return { changed: result.rowCount ?? 0 };
    }),
  );

  // ───────────── إضافة عملة للحساب، من عملات جهته، برصيد افتتاحي ─────────────
  app.post<Params>('/api/accounts/:id/currencies', { preHandler: requireAuth }, async (request, reply) => {
    const result = await run(request, reply, currencyBody, async (client, body) => {
      const info = (
        await client.query<{ provider: string; allowed: string[]; have: string[] }>(
          `SELECT p.name AS provider, p.currencies AS allowed,
                  COALESCE((SELECT array_agg(ac.currency) FROM account_currencies ac WHERE ac.account_id = a.id), '{}') AS have
           FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = $1`,
          [request.params.id],
        )
      ).rows[0]!;
      if (!info.allowed.includes(body.currency)) throw new InputError(`العملة ${body.currency} غير متاحة لحسابات ${info.provider}.`);
      if (info.have.includes(body.currency)) throw new InputError(`العملة ${body.currency} موجودة في الحساب.`);
      const amount = parseAmount(body.initialBalance);
      if (amount === null) throw new InputError(`الرصيد الافتتاحي ${body.currency} غير صالح.`);
      const created = await client.query<{ id: string }>(
        'INSERT INTO account_currencies (account_id, currency, initial_balance) VALUES ($1, $2, $3) RETURNING id',
        [request.params.id, body.currency, amount],
      );
      return { id: created.rows[0]!.id };
    });
    return reply.sent ? result : reply.code(201).send(result);
  });
}
