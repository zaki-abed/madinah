import type { FastifyInstance } from 'fastify';
import { requireAuth } from './auth.js';
import type { Pool } from './db.js';
import { sumAmounts } from './money.js';
import { OPEN_TEMP_DEBTS } from './debts.js';
import { loadPaypalVault } from './paypal-vault.js';

// لوحة التحكم (المرحلة A6، لوحة Main.dc.html). قراءة فقط: لا تكتب شيئاً ولا تغيّر أي رصيد.
// - الخزائن: أرصدة الحسابات الآن، مع دخل وخرج الشهر الحالي.
// - صافي رأس المال لكل عملة = أرصدة الحسابات + ما لنا (زبائن ومكاتب) − ما علينا (للمكاتب).
//   PayPal سطر مستقل برقم واحد تقريبي بالدولار مثل خزنته، ولا تدخل عملاته في رأس مال عملاتها (قرار 05/12/2026).
//   بلا «التغير مقارنة بأول الشهر»: مؤجَّل مع نتيجة الشهر.
// - أرباح الشهر: مجموع خانة «الربح» اليدوية في حوالات الشهر السارية. للمعلومة وخارج رأس المال.
// حدود الحسابات تُقرأ من ‎/api/limits‎ نفسها.

/** ترتيب الخزائن في اللوحة. */
const VAULTS: [key: string, name: string][] = [
  ['USDT', 'خزنة USDT'],
  ['ILS', 'خزنة الشيكل'],
  ['USD', 'خزنة الدولار'],
  ['JOD', 'خزنة الدينار'],
  ['EGP', 'خزنة الجنيه'],
  ['EUR', 'خزنة اليورو'],
  ['PAYPAL', 'خزنة PayPal'],
];
/** ترتيب عملات رأس المال في اللوحة. */
const CAPITAL: [currency: string, name: string][] = [
  ['USD', 'الدولار'],
  ['ILS', 'الشيكل'],
  ['EGP', 'الجنيه'],
  ['EUR', 'اليورو'],
  ['JOD', 'الدينار'],
  ['USDT', 'USDT'],
];

const MONTH_START = "date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem')::date";

export function registerDashboard(app: FastifyInstance, pool: Pool): void {
  app.get('/api/dashboard', { preHandler: requireAuth }, async () => {
    const [today, accounts, flows, capital, profits, paypal, tempDebts] = await Promise.all([
      pool.query<{ today: string }>("SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today"),
      // حسابات كل خزنة بأرصدتها (بلا PayPal: خزنته تُحمَّل وحدها بمجموع تقريبي بالدولار،
      // وبلا تطبيقات البطاقات: أرصدتها خارج كل الخزائن، القرار 31)
      pool.query<{ key: string; provider: string; name: string; balance: string }>(
        `SELECT b.vault_key AS key, p.name AS provider, p.name || ' – ' || a.name AS name, b.balance::text AS balance
         FROM v_account_currency_balances b
         JOIN accounts a ON a.id = b.account_id
         JOIN providers p ON p.id = a.provider_id
         WHERE b.vault_key NOT IN ('PAYPAL', 'CARD_APP')
         ORDER BY b.balance DESC, p.name, a.name`,
      ),
      // دخل وخرج الشهر لكل خزنة من قيود الحسابات. النقل الداخلي يبقى داخل الخزنة نفسها،
      // فلا يُحسب دخلاً وخرجاً: يُحسب صافيه فقط (الخصم) في الخرج.
      // خزنة PayPal: العملات غير الدولار تُحوَّل بالسعر التقريبي للعرض فقط.
      pool.query<{ key: string; in: string | null; out: string | null; approx: boolean; converted: boolean }>(
        `WITH rates AS (SELECT DISTINCT ON (currency) currency, usd_rate FROM exchange_rates ORDER BY currency, rate_date DESC),
         m AS (
           SELECT CASE WHEN p.type = 'PAYPAL' THEN 'PAYPAL' WHEN p.type = 'CARD_APP' THEN 'CARD_APP' ELSE ac.currency END AS key,
                  CASE WHEN p.type <> 'PAYPAL' OR ac.currency = 'USD' THEN l.amount ELSE l.amount * r.usd_rate END AS v,
                  (p.type = 'PAYPAL' AND ac.currency <> 'USD') AS foreign_cur,
                  COALESCE(t.type = 'INTERNAL', false) AS internal
           FROM ledger_entries l
           JOIN account_currencies ac ON ac.id = l.account_currency_id
           JOIN accounts a ON a.id = ac.account_id
           JOIN providers p ON p.id = a.provider_id
           LEFT JOIN rates r ON r.currency = ac.currency
           LEFT JOIN transfers t ON l.source_type = 'TRANSFER' AND t.id = l.source_id
           WHERE (l.entry_at AT TIME ZONE 'Asia/Jerusalem')::date >= ${MONTH_START}
         )
         SELECT key,
                round(COALESCE(sum(v) FILTER (WHERE v > 0 AND NOT internal), 0), 2)::text AS "in",
                round(COALESCE(sum(v) FILTER (WHERE v < 0 OR internal), 0), 2)::text AS "out",
                bool_or(foreign_cur) AS approx,
                bool_and(v IS NOT NULL) AS converted
         FROM m GROUP BY key`,
      ),
      // رأس المال لكل عملة: أرصدة الحسابات (بلا PayPal) + أرصدة تطبيقات البطاقات + الديون المؤقتة على الزبائن + ما على المكاتب − ما للمكاتب.
      // الديون القديمة لا تدخل في رأس المال (القاعدة 48): v_customer_balances للمؤقتة فقط.
      // تطبيقات البطاقات خارج الخزائن لكنها من رأس المال بسطر مستقل (القرار 31)، فلا ينقص عند شحنها.
      pool.query<{ currency: string; acc: string; cards: string; plus: string; minus: string; net: string }>(
        `WITH acc AS (
           SELECT currency, sum(balance) AS total FROM v_account_currency_balances
           WHERE vault_key NOT IN ('PAYPAL', 'CARD_APP') GROUP BY currency
         ), cards AS (
           SELECT currency, sum(balance) AS total FROM v_account_currency_balances
           WHERE vault_key = 'CARD_APP' GROUP BY currency
         ), cust AS (
           SELECT currency, sum(balance) AS total FROM v_customer_balances GROUP BY currency
         ), off AS (
           SELECT currency, COALESCE(-sum(balance) FILTER (WHERE balance < 0), 0) AS owed_to_us,
                  COALESCE(sum(balance) FILTER (WHERE balance > 0), 0) AS we_owe
           FROM v_office_balances GROUP BY currency
         )
         SELECT c.code AS currency,
                round(COALESCE(acc.total, 0), 2)::text AS acc,
                round(COALESCE(cards.total, 0), 2)::text AS cards,
                round(COALESCE(cust.total, 0) + COALESCE(off.owed_to_us, 0), 2)::text AS plus,
                round(COALESCE(off.we_owe, 0), 2)::text AS minus,
                round(COALESCE(acc.total, 0) + COALESCE(cards.total, 0) + COALESCE(cust.total, 0) + COALESCE(off.owed_to_us, 0) - COALESCE(off.we_owe, 0), 2)::text AS net
         FROM currencies c
         LEFT JOIN acc ON acc.currency = c.code
         LEFT JOIN cards ON cards.currency = c.code
         LEFT JOIN cust ON cust.currency = c.code
         LEFT JOIN off ON off.currency = c.code`,
      ),
      pool.query<{ currency: string; total: string }>(
        `SELECT profit_currency AS currency, round(sum(profit), 2)::text AS total
         FROM operation_groups
         WHERE profit IS NOT NULL AND cancelled_at IS NULL
           AND (operation_at AT TIME ZONE 'Asia/Jerusalem')::date >= ${MONTH_START}
         GROUP BY profit_currency`,
      ),
      loadPaypalVault(pool),
      // تذكير المطالبة: كل الديون المؤقتة المفتوحة، الأقدم أولاً (القاعدة 48)
      pool.query(OPEN_TEMP_DEBTS),
    ]);

    const flowOf = (key: string) => flows.rows.find((f) => f.key === key);
    const vaults = VAULTS.map(([key, name]) => {
      const flow = flowOf(key);
      const month = {
        in: flow?.converted === false ? null : (flow?.in ?? '0.00'),
        out: flow?.converted === false ? null : (flow?.out ?? '0.00'),
        approx: !!flow?.approx && flow.converted,
      };
      if (key === 'PAYPAL') {
        return {
          key, name, code: 'USD', total: paypal.total, converted: paypal.converted, approx: paypal.approx,
          ratesAt: paypal.ratesAt, totals: paypal.totals,
          accounts: paypal.accounts.map((a) => ({ provider: a.provider, name: `${a.provider} – ${a.name}`, balance: a.usd, approx: a.approx })),
          month,
        };
      }
      const rows = accounts.rows.filter((a) => a.key === key);
      return {
        key, name, code: key, total: sumAmounts(rows.map((a) => a.balance)) as string | null, converted: true, approx: false, ratesAt: null, totals: [],
        accounts: rows.map((a) => ({ provider: a.provider, name: a.name, balance: a.balance, approx: false })),
        month,
      };
    });

    return {
      today: today.rows[0]!.today,
      vaults,
      capital: CAPITAL.map(([currency, name]) => {
        const row = capital.rows.find((c) => c.currency === currency);
        return { currency, name, acc: row?.acc ?? '0.00', cards: row?.cards ?? '0.00', plus: row?.plus ?? '0.00', minus: row?.minus ?? '0.00', net: row?.net ?? '0.00' };
      }),
      // PayPal: رقم واحد تقريبي بالدولار، أو أرصدة عملاته كما هي إن لم توجد أسعار
      paypalCapital: { total: paypal.total, converted: paypal.converted, approx: paypal.approx, ratesAt: paypal.ratesAt, totals: paypal.totals, count: paypal.accounts.length },
      profits: {
        USDT: profits.rows.find((p) => p.currency === 'USDT')?.total ?? '0.00',
        USD: profits.rows.find((p) => p.currency === 'USD')?.total ?? '0.00',
      },
      tempDebts: tempDebts.rows,
    };
  });
}
