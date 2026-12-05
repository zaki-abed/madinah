import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import { detailLabel } from './account-changes.js';
import type { Pool } from './db.js';
import { TEMPLATES, linkedIds, type FormValues, type TemplateKey } from './shared/accountTemplates.js';

// صفحات الأنواع الأربع وكشف الحساب (لوحات BankAccounts / Wallets / PalWallets / CryptoAccounts).
// Cash Plus صار من «منصات USDT» (قرار 01/12/2026) ويظهر في صفحتها.
// الكشف يُقرأ من دفتر القيود: الرصيد الجاري = الافتتاحي + القيود بالترتيب.

/** الصفحة ← الحسابات التي تعرضها. */
const PAGES: Record<string, { type: string; provider?: string }> = {
  banks: { type: 'BANK' },
  'egyptian-wallets': { type: 'EG_WALLET' },
  'palestinian-wallets': { type: 'PS_WALLET' },
  'usdt-platforms': { type: 'USDT_PLATFORM' },
};

const SOURCE_LABEL: Record<string, string> = {
  TRANSFER: 'حوالة',
  EXPENSE: 'مصروف',
  DEBT: 'دين',
  DEBT_PAYMENT: 'تسديد دين',
  CUSTOMER_ADJUSTMENT: 'تسوية',
};

const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const statementQuery = z.object({ from: dateText.optional(), to: dateText.optional() });

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

interface AccountRow {
  id: string;
  provider: string;
  template: TemplateKey;
  name: string;
  status: string;
  responsible: string | null;
  details: FormValues;
  currencies: { id: string; currency: string; balance: string }[];
  documents: { id: string; type: string; holder: string; expiry: string | null; note: string | null }[];
  notes: string[];
  supports: { documents: boolean; limits: boolean; cards: boolean };
  cards: number;
  responsibleId: string | null;
  addable: string[];
  hasMovements: boolean;
  movementsCount: number;
}

/** حقول «بيانات الحساب» بتسميات قالب الجهة، كما في معاينة نموذج الإضافة. */
function accountFields(row: AccountRow) {
  const template = TEMPLATES[row.template];
  const currencies = row.currencies.map((c) => c.currency);
  const linked = row.template === 'ip' ? linkedIds(row.details) : [];
  const bank = row.template === 'bank';
  const fields: { label: string; value: string; en: boolean; copy: boolean }[] = [
  ];
  // السطر الأول كما في لوحة كل صفحة (قرار 05/12/2026 رقم 17): «البنك» في البنوك و«المنصة» في منصات USDT مع «نسخ»،
  // ولا سطر للجهة في المحافظ المصرية والفلسطينية.
  const first = bank ? 'البنك' : row.template === 'crypto' ? 'المنصة' : ['vf', 'ip', 'plw'].includes(row.template) ? null : 'الجهة';
  if (first) fields.push({ label: first, value: row.provider, en: /^[A-Za-z]/.test(row.provider), copy: first !== 'الجهة' });
  for (const group of template.ident(row.details, currencies, linked)) {
    // الحسابات البنكية المربوطة بإنستاباي: «اسم البنك»، ومع أكثر من حساب «اسم البنك 1» و«اسم البنك 2» كما في اللوحة
    const index = group.title ? /(\d+)$/.exec(group.title)?.[1] : undefined;
    const suffix = index && linked.length > 1 ? ` ${index}` : '';
    for (const field of group.fields) {
      const raw = row.details[field.k];
      const value = Array.isArray(raw) ? raw.join('، ') : String(raw ?? '').trim();
      const label = detailLabel(field, suffix);
      if (value) fields.push({ label, value, en: !!field.en, copy: bank || !!index || !!field.copy });
    }
  }
  fields.push({ label: 'المسؤول عنه في المكتب', value: row.responsible ?? '—', en: false, copy: false });
  return fields;
}

export function registerAccountPages(app: FastifyInstance, pool: Pool): void {
  app.get<{ Params: { page: string } }>('/api/account-pages/:page', { preHandler: requireAuth }, async (request, reply) => {
    const page = PAGES[request.params.page];
    if (!page) return fail(reply, 404, 'NOT_FOUND', 'الصفحة غير موجودة.');
    const [accounts, totals] = await Promise.all([
      pool.query<AccountRow>(
        `SELECT a.id, p.name AS provider, p.template, a.name, a.status, u.full_name AS responsible, a.details,
                COALESCE((
                  SELECT json_agg(json_build_object('id', b.account_currency_id, 'currency', b.currency, 'balance', b.balance::text)
                                  ORDER BY b.account_currency_id)
                  FROM v_account_currency_balances b WHERE b.account_id = a.id
                ), '[]') AS currencies,
                COALESCE((
                  SELECT json_agg(json_build_object('id', d.id, 'type', d.doc_type, 'holder', d.holder_name,
                                                    'expiry', to_char(d.expiry_date, 'YYYY-MM-DD'), 'note', d.note)
                                  ORDER BY d.created_at, d.id)
                  FROM account_documents d WHERE d.account_id = a.id
                ), '[]') AS documents,
                COALESCE((SELECT json_agg(n.body ORDER BY n.created_at, n.id) FROM account_notes n WHERE n.account_id = a.id), '[]') AS notes,
                json_build_object('documents', a.supports_documents, 'limits', a.supports_limits, 'cards', a.supports_cards) AS supports,
                (SELECT count(*)::int FROM cards c WHERE c.account_id = a.id) AS cards,
                a.responsible_id AS "responsibleId",
                ARRAY(SELECT x FROM unnest(p.currencies) AS x WHERE NOT EXISTS (SELECT 1 FROM account_currencies ac WHERE ac.account_id = a.id AND ac.currency = x)) AS addable,
                account_has_movements(a.id) AS "hasMovements",
                (SELECT count(DISTINCT (l.source_type, l.source_id))::int
                 FROM ledger_entries l JOIN account_currencies ac ON ac.id = l.account_currency_id
                 WHERE ac.account_id = a.id) AS "movementsCount"
         FROM accounts a
         JOIN providers p ON p.id = a.provider_id
         LEFT JOIN users u ON u.id = a.responsible_id
         WHERE p.type = $1 AND ($2::text IS NULL OR p.name = $2)
         ORDER BY p.is_builtin DESC, p.created_at, p.name, a.created_at, a.id`,
        [page.type, page.provider ?? null],
      ),
      pool.query<{ currency: string; total: string }>(
        `SELECT b.currency, sum(b.balance)::numeric(18,4)::text AS total
         FROM v_account_currency_balances b
         JOIN accounts a ON a.id = b.account_id JOIN providers p ON p.id = a.provider_id
         WHERE p.type = $1 AND ($2::text IS NULL OR p.name = $2)
         GROUP BY b.currency ORDER BY b.currency`,
        [page.type, page.provider ?? null],
      ),
    ]);
    return {
      accounts: accounts.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        name: row.name,
        status: row.status,
        fields: accountFields(row),
        currencies: row.currencies,
        documents: row.documents,
        notes: row.notes,
        supports: row.supports,
        cards: row.cards,
        // للتعديل من الصفحة: القيم الخام بقالب الجهة، والعملات التي يمكن إضافتها، وهل يُحذف الحساب
        template: row.template,
        details: row.details,
        responsibleId: row.responsibleId,
        addable: row.addable,
        hasMovements: row.hasMovements,
        movementsCount: row.movementsCount,
      })),
      totals: totals.rows,
    };
  });

  // كشف عملة حساب: رصيد أول الفترة، الحركات برصيدها الجاري، والإجماليات.
  app.get<{ Params: { id: string }; Querystring: { from?: string; to?: string } }>(
    '/api/account-currencies/:id/statement',
    { preHandler: requireAuth },
    async (request, reply) => {
      const query = statementQuery.safeParse(request.query ?? {});
      if (!query.success || !z.string().uuid().safeParse(request.params.id).success) {
        return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
      }
      const { from = null, to = null } = query.data;
      const head = await pool.query<{ currency: string; initial: string; opening_date: string; today: string }>(
        `SELECT currency, initial_balance::text AS initial, to_char(opening_date, 'YYYY-MM-DD') AS opening_date,
                to_char((now() AT TIME ZONE 'Asia/Jerusalem')::date, 'YYYY-MM-DD') AS today
         FROM account_currencies WHERE id = $1`,
        [request.params.id],
      );
      const account = head.rows[0];
      if (!account) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');

      const result = await pool.query<{
        id: string; date: string; amount: string; balance: string; description: string | null; source_type: string;
        t_type: string | null; number: string | null; party: string | null; other: string | null; gross: string | null;
        discount: string | null; from_office: boolean; has_debt: boolean; profit: string | null; profit_currency: string | null;
        opening: string; debit: string; credit: string;
      }>(
        `WITH entries AS (
           SELECT l.id, (l.entry_at AT TIME ZONE 'Asia/Jerusalem')::date AS d, l.amount, l.source_type,
                  -- المصروف: وصفه من المصروف نفسه وقت العرض، بأسماء البند والنوع الحالية
                  CASE WHEN e.id IS NOT NULL THEN 'مصروف ' || e.number || ' · ' || ec.name || ' · ' || et.name ELSE l.description END AS description,
                  ac.initial_balance + sum(l.amount) OVER (ORDER BY l.entry_at, l.id) AS balance,
                  -- بيانات عرض سطر الحوالة والنقل الداخلي كما في اللوحات (قرار 05/12/2026 رقم 20). للعرض فقط.
                  t.type::text AS t_type, g.number, t.party_name AS party,
                  CASE WHEN t.type = 'INTERNAL' THEN (
                    SELECT p2.name || ' – ' || a2.name FROM account_currencies ac2
                    JOIN accounts a2 ON a2.id = ac2.account_id JOIN providers p2 ON p2.id = a2.provider_id
                    WHERE ac2.id = CASE WHEN l.amount < 0 THEN t.destination_account_currency_id ELSE t.source_account_currency_id END) END AS other,
                  CASE WHEN t.type = 'INTERNAL' AND l.amount > 0 AND t.commission > 0 THEN t.amount END AS gross,
                  CASE WHEN t.type = 'INTERNAL' AND l.amount > 0 AND t.commission > 0 THEN t.commission END AS discount,
                  t.type = 'OUT' AND EXISTS (SELECT 1 FROM office_movements om WHERE om.group_id = t.group_id AND om.kind = 'OUT' AND om.cancelled_at IS NULL) AS from_office,
                  t.type = 'OUT' AND EXISTS (SELECT 1 FROM customer_debt_movements dm WHERE dm.group_id = t.group_id AND dm.kind = 'DEBT' AND dm.cancelled_at IS NULL) AS has_debt,
                  CASE WHEN t.type = 'IN' THEN g.profit END AS profit, CASE WHEN t.type = 'IN' THEN g.profit_currency END AS profit_currency
           FROM ledger_entries l JOIN account_currencies ac ON ac.id = l.account_currency_id
           LEFT JOIN transfers t ON l.source_type = 'TRANSFER' AND t.id = l.source_id
           LEFT JOIN operation_groups g ON g.id = t.group_id
           LEFT JOIN expenses e ON l.source_type = 'EXPENSE' AND e.id = l.source_id
           LEFT JOIN expense_categories ec ON ec.id = e.category_id
           LEFT JOIN expense_types et ON et.id = e.type_id
           WHERE ac.id = $1
         ),
         opening AS (
           SELECT (SELECT initial_balance FROM account_currencies WHERE id = $1)
                  + COALESCE((SELECT sum(amount) FROM entries WHERE $2::date IS NOT NULL AND d < $2::date), 0) AS balance
         ),
         shown AS (
           SELECT * FROM entries
           WHERE ($2::date IS NULL OR d >= $2::date) AND ($3::date IS NULL OR d <= $3::date)
         )
         SELECT s.id, to_char(s.d, 'YYYY-MM-DD') AS date, s.amount::text AS amount, s.balance::numeric(18,4)::text AS balance,
                s.description, s.source_type::text AS source_type,
                s.t_type, s.number, s.party, s.other, s.gross::text AS gross, s.discount::text AS discount,
                COALESCE(s.from_office, false) AS from_office, COALESCE(s.has_debt, false) AS has_debt,
                s.profit::text AS profit, s.profit_currency,
                o.balance::numeric(18,4)::text AS opening,
                COALESCE(sum(-s.amount) FILTER (WHERE s.amount < 0) OVER (), 0)::numeric(18,4)::text AS debit,
                COALESCE(sum(s.amount) FILTER (WHERE s.amount > 0) OVER (), 0)::numeric(18,4)::text AS credit
         FROM opening o LEFT JOIN shown s ON true
         ORDER BY s.d, s.id`,
        [request.params.id, from, to],
      );
      const first = result.rows[0]!;
      const rows = result.rows.filter((row) => row.id !== null);
      const last = rows[rows.length - 1];
      return {
        currency: account.currency,
        opening: { date: from ?? account.opening_date, balance: first.opening },
        rows: rows.map((row) => ({
          id: row.id,
          date: row.date,
          title: row.description ?? SOURCE_LABEL[row.source_type] ?? row.source_type,
          kind: SOURCE_LABEL[row.source_type] ?? row.source_type,
          // الحوالة والنقل الداخلي: أجزاء الوصف، والواجهة تركّبها كما في اللوحة (المبالغ تُخفى مع «إخفاء الأرصدة»)
          transfer: row.t_type && row.number
            ? {
                type: row.t_type, number: row.number, party: row.t_type === 'INTERNAL' ? row.other : row.party,
                gross: row.gross, discount: row.discount, fromOffice: row.from_office, hasDebt: row.has_debt,
                profit: row.profit, profitCurrency: row.profit_currency,
              }
            : null,
          amount: row.amount,
          balance: row.balance,
        })),
        totals: { debit: first.debit, credit: first.credit, count: rows.length },
        closing: { date: to ?? account.today, balance: last ? last.balance : first.opening },
      };
    },
  );
}
