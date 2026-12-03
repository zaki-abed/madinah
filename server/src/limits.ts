import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { withTransaction, type Pool } from './db.js';
import { compareAmounts, parseAmount } from './money.js';

// حدود الحسابات (المرحلة A5، لوحة Limits.dc.html).
// قرارات 03/12/2026: تنبيه فقط بلا منع. الحد للحساب كله وبعملة تُختار من عملات الحساب.
// حركات عملة الحد تُحسب كما هي، وحركات عملاته الأخرى تُحوَّل لعملة الحد بالسعر التقريبي من الإنترنت.
// لا يدخل ذلك في أي رصيد أو قيد.

const uuid = z.string().uuid();
const limitsBody = z.object({
  /** has: للحساب ليميت · unknown: غير معرّف · none: لا يوجد ليميت */
  state: z.enum(['has', 'unknown', 'none']),
  /** عملة الحد، من عملات الحساب. بدونها: الدولار إن كان من عملاته، وإلا أول عملة فيه. */
  currency: z.string().trim().max(10).optional(),
  threshold: z.union([z.string(), z.number()]).default(80),
  mode: z.enum(['cal', 'roll']).default('cal'),
  weekStart: z.enum(['sat', 'sun', 'mon']).default('sat'),
  rows: z
    .array(z.object({ period: z.enum(['d', 'w', 'm']), direction: z.enum(['both', 'out']), max: z.union([z.string().max(40), z.number()]).nullish() }))
    .max(12)
    .default([]),
});

class CurrencyError extends Error {}

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

export function registerLimits(app: FastifyInstance, pool: Pool): void {
  // كل الحسابات التي يُسجَّل لها ليميت (لا منصات USDT ولا تطبيقات بطاقات)، بحدودها والمستعمل منها الآن.
  // rates: السعر التقريبي لكل عملة بالدولار، لتنبيه نموذجي الحوالة والنقل الداخلي قبل الحفظ.
  app.get('/api/limits', { preHandler: requireAuth }, async () => {
    const [accounts, rates] = await Promise.all([
      pool.query(
        `SELECT a.id, p.name || ' – ' || a.name AS name, p.type AS "providerType", a.status,
                (SELECT COALESCE(json_agg(json_build_object('id', ac.id, 'currency', ac.currency) ORDER BY ac.created_at, ac.id), '[]'::json)
                 FROM account_currencies ac WHERE ac.account_id = a.id) AS currencies,
                s.currency AS "limitCurrency",
                lower(COALESCE(s.state, 'UNKNOWN')::text) AS state, COALESCE(s.threshold, 80) AS threshold,
                lower(COALESCE(s.mode, 'CAL')::text) AS mode, lower(COALESCE(s.week_start, 'SAT')::text) AS "weekStart",
                COALESCE((SELECT json_agg(json_build_object(
                            'period', lower(u.period::text), 'direction', lower(u.direction::text),
                            'max', u.max_amount::text, 'used', u.used_amount::text,
                            'approximate', u.approximate, 'unpriced', u.unpriced)
                            ORDER BY u.period, u.direction)
                          FROM v_account_limit_usage u WHERE u.account_id = a.id), '[]'::json) AS limits
         FROM accounts a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN account_limit_settings s ON s.account_id = a.id
         WHERE p.type NOT IN ('USDT_PLATFORM', 'CARD_APP')
         ORDER BY array_position(ARRAY['PAYPAL','PAYMENT_PLATFORM','BANK','EG_WALLET','PS_WALLET']::account_type[], p.type),
                  p.is_builtin DESC, p.created_at, p.name, a.created_at, a.id`,
      ),
      pool.query<{ currency: string; rate: string; day: string }>(
        `SELECT DISTINCT ON (currency) currency, trim_scale(usd_rate)::text AS rate, to_char(rate_date, 'DD/MM/YYYY') AS day
         FROM exchange_rates ORDER BY currency, rate_date DESC`,
      ),
    ]);
    return {
      accounts: accounts.rows,
      rates: Object.fromEntries(rates.rows.map((row) => [row.currency, row.rate])),
      ratesDay: rates.rows[0]?.day ?? null,
    };
  });

  // حفظ ليميت الحساب: يستبدل حدوده كلها. رسائل التحقق بنصوص اللوحة.
  app.post<{ Params: { id: string } }>('/api/limits/:id', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = limitsBody.safeParse(request.body ?? {});
    if (!uuid.safeParse(request.params.id).success) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');
    if (!parsed.success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const body = parsed.data;
    const threshold = Number(body.threshold);
    if (![70, 80, 90].includes(threshold)) return fail(reply, 400, 'INVALID_INPUT', 'نسبة التنبيه 70% أو 80% أو 90%.');

    const rows: { period: string; direction: string; max: string | null }[] = [];
    if (body.state === 'has') {
      if (!body.rows.length) return fail(reply, 400, 'INVALID_INPUT', 'أضف حداً واحداً على الأقل، أو اختر «غير معرّف» أو «لا يوجد ليميت».');
      const seen = new Set<string>();
      for (const row of body.rows) {
        const key = row.period + row.direction;
        if (seen.has(key)) return fail(reply, 400, 'INVALID_INPUT', 'يوجد ليميت مكرر لنفس الفترة والاتجاه.');
        seen.add(key);
        const text = row.max === undefined || row.max === null ? '' : String(row.max).trim();
        const max = text === '' ? null : parseAmount(text);
        if (text !== '' && (max === null || compareAmounts(max, '0') <= 0)) {
          return fail(reply, 400, 'INVALID_INPUT', 'مبلغ الحد يجب أن يكون أكبر من صفر، أو يُترك فارغاً إذا كان غير معرّف.');
        }
        rows.push({ period: row.period.toUpperCase(), direction: row.direction.toUpperCase(), max });
      }
    }

    let found: boolean;
    try {
      found = await withTransaction(pool, request.user!.id, async (client) => {
      const account = await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [request.params.id]);
      if (!account.rowCount) return false;
      const own = (await client.query<{ currency: string }>(
        'SELECT currency FROM account_currencies WHERE account_id = $1 ORDER BY created_at, id', [request.params.id],
      )).rows.map((row) => row.currency);
      const currency = body.currency || (own.includes('USD') ? 'USD' : own[0]) || null;
      if (currency && !own.includes(currency)) throw new CurrencyError();
      await client.query(
        `INSERT INTO account_limit_settings (account_id, state, threshold, mode, week_start, currency)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (account_id) DO UPDATE
           SET currency = EXCLUDED.currency, state = EXCLUDED.state, threshold = EXCLUDED.threshold, mode = EXCLUDED.mode, week_start = EXCLUDED.week_start,
               updated_by = app_current_user_id()`,
        [request.params.id, body.state.toUpperCase(), threshold, body.mode.toUpperCase(), body.weekStart.toUpperCase(), currency],
      );
      await client.query('DELETE FROM account_limits WHERE account_id = $1', [request.params.id]);
      for (const row of rows) {
        await client.query('INSERT INTO account_limits (account_id, period, direction, max_amount) VALUES ($1, $2, $3, $4)', [
          request.params.id, row.period, row.direction, row.max,
        ]);
      }
      return true;
      });
    } catch (error) {
      if (error instanceof CurrencyError) return fail(reply, 400, 'INVALID_INPUT', 'عملة الحد تُختار من عملات الحساب نفسه.');
      throw error;
    }
    if (!found) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');
    return { id: request.params.id };
  });
}
