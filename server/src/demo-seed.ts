import { withTransaction, type Pool, type PoolClient } from './db.js';
import {
  BUILTIN_PROVIDERS,
  DEMO_ACCOUNTS,
  DEMO_CUSTOMERS,
  DEMO_DEBT_OPS,
  DEMO_INTERNALS,
  DEMO_MEMBERS,
  DEMO_NOTE,
  DEMO_OFFICES,
  DEMO_OFFICE_OPS,
  type DemoOfficeOp,
  DEMO_TRANSFERS,
  EXTRA_PROVIDERS,
  type DemoDebtOp,
  type DemoInternal,
  type DemoTransfer,
} from './scripts/demo-data.js';
import { validateIdentity, type TemplateKey } from './shared/accountTemplates.js';

// تعبئة البيانات التجريبية (npm run db:seed-demo). لقاعدة التطوير فقط: الحارس في scripts/dev-guard.ts.
// تضيف فقط ولا تعدّل ولا تحذف شيئاً موجوداً، وتكرار تشغيلها لا يكرر البيانات.
// كل شيء يمر عبر قواعد القاعدة نفسها (Triggers): لا رصيد سالب، لا تاريخ قبل الرصيد الافتتاحي...

/** الأرصدة الافتتاحية بتاريخ قبل شهرين، فتقع الحركات كلها بعده. */
const OPENING_DAYS_AGO = 62;

export interface SeedReport {
  members: number;
  providers: number;
  accounts: number;
  documents: number;
  operations: number;
  cancelled: number;
  customers: number;
  /** حوالات الدين والسداد على الزبائن التجريبيين. */
  debtOps: number;
  offices: number;
  /** حوالات المكاتب (4د-2). */
  officeOps: number;
  /** حركات لم تُضف (مثلاً بسبب بيانات موجودة غيّرت الأرصدة). */
  skipped: string[];
}

export interface SeedOptions {
  /** كلمة مرور الأعضاء التجريبيين الجدد. تُطلب في الطرفية ولا تُكتب في الكود. */
  password: string;
  log?: (message: string) => void;
}

/** الأعضاء التجريبيون غير الموجودين بعد (باسم الدخول أو بالاسم الظاهر). */
export async function missingDemoMembers(pool: Pool): Promise<string[]> {
  const existing = await pool.query<{ username: string; full_name: string }>('SELECT username::text AS username, full_name FROM users');
  return DEMO_MEMBERS.filter(
    (m) => !existing.rows.some((u) => u.username.toLowerCase() === m.username || u.full_name === m.name),
  ).map((m) => m.username);
}

export async function seedDemo(pool: Pool, options: SeedOptions): Promise<SeedReport> {
  const log = options.log ?? (() => undefined);
  const report: SeedReport = { members: 0, providers: 0, accounts: 0, documents: 0, operations: 0, cancelled: 0, customers: 0, debtOps: 0, offices: 0, officeOps: 0, skipped: [] };

  // ───────────── فريق العمل: أحمد وهبة وزكي ─────────────
  for (const member of DEMO_MEMBERS) {
    const found = await pool.query('SELECT 1 FROM users WHERE lower(username::text) = $1 OR full_name = $2', [member.username, member.name]);
    if (found.rowCount) continue;
    await pool.query('SELECT auth_create_user($1, $2, $3)', [member.username, options.password, member.name]);
    report.members += 1;
  }
  const members = await pool.query<{ id: string; username: string; full_name: string }>('SELECT id, username::text AS username, full_name FROM users');
  const memberId = (username: string) => {
    const wanted = DEMO_MEMBERS.find((m) => m.username === username)!;
    const row = members.rows.find((u) => u.username.toLowerCase() === username) ?? members.rows.find((u) => u.full_name === wanted.name);
    return row!.id;
  };
  const actor = memberId('ahmad');

  // ───────────── الجهات ─────────────
  await withTransaction(pool, actor, async (client) => {
    const have = async (name: string) => (await client.query('SELECT 1 FROM providers WHERE lower(name) = lower($1)', [name])).rowCount;
    for (const [name, type, template, currencies] of BUILTIN_PROVIDERS) {
      if (await have(name)) continue;
      await client.query('INSERT INTO providers (name, type, template, currencies, is_builtin) VALUES ($1, $2, $3, $4, true)', [name, type, template, currencies]);
      report.providers += 1;
    }
    for (const extra of EXTRA_PROVIDERS) {
      if (await have(extra.name)) continue;
      await client.query('INSERT INTO providers (name, type, template, currencies) VALUES ($1, $2, $3, $4)', [extra.name, extra.type, extra.template, extra.currencies]);
      report.providers += 1;
    }
  });

  // ───────────── الحسابات بأرصدتها الافتتاحية وبيانات جهاتها ─────────────
  const created = new Set<string>();
  for (const account of DEMO_ACCOUNTS) {
    await withTransaction(pool, actor, async (client) => {
      const provider = await client.query<{ id: string; template: TemplateKey }>('SELECT id, template FROM providers WHERE lower(name) = lower($1)', [account.provider]);
      const p = provider.rows[0]!;
      const exists = await client.query('SELECT 1 FROM accounts WHERE provider_id = $1 AND name = $2', [p.id, account.name]);
      if (exists.rowCount) return;

      // نفس فحص نموذج «إضافة حساب»: لا تدخل قيمة يرفضها النموذج
      const identity = validateIdentity(p.template, account.details, account.currencies.map(([currency]) => currency));
      if (identity.issues.length) {
        throw new Error(`بيانات تجريبية غير صالحة لـ «${account.provider} – ${account.name}»: ${identity.issues.map((i) => i.label).join('، ')}`);
      }
      const row = await client.query<{ id: string }>(
        'INSERT INTO accounts (provider_id, name, responsible_id, details) VALUES ($1, $2, $3, $4) RETURNING id',
        [p.id, account.name, memberId(account.responsible), JSON.stringify(identity.clean)],
      );
      const id = row.rows[0]!.id;
      for (const [currency, initial] of account.currencies) {
        await client.query(
          `INSERT INTO account_currencies (account_id, currency, initial_balance, opening_date)
           VALUES ($1, $2, $3, (now() AT TIME ZONE 'Asia/Jerusalem')::date - $4::int)`,
          [id, currency, initial, OPENING_DAYS_AGO],
        );
      }
      for (const doc of account.documents ?? []) {
        await client.query(
          `INSERT INTO account_documents (account_id, doc_type, holder_name, expiry_date, note)
           VALUES ($1, $2, $3, CASE WHEN $4::int IS NULL THEN NULL ELSE (now() AT TIME ZONE 'Asia/Jerusalem')::date + $4::int END, $5)`,
          [id, doc.type, doc.holder, doc.expiresInDays ?? null, doc.note ?? null],
        );
        report.documents += 1;
      }
      if (account.note) await client.query('INSERT INTO account_notes (account_id, body) VALUES ($1, $2)', [id, account.note]);
      created.add(account.key);
      report.accounts += 1;
    });
  }

  // ───────────── حركات آخر شهرين: حوالات ونقل داخلي، ومنها ملغاة بأسباب ─────────────
  const seeded = await pool.query('SELECT 1 FROM operation_groups WHERE notes LIKE $1 LIMIT 1', [`${DEMO_NOTE}%`]);
  if (!seeded.rowCount) {
    const ids = new Map<string, string>();
    const rows = await pool.query<{ id: string; provider: string; name: string; currency: string }>(
      `SELECT ac.id, p.name AS provider, a.name, ac.currency
       FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id`,
    );
    for (const account of DEMO_ACCOUNTS) {
      for (const row of rows.rows.filter((r) => r.provider === account.provider && r.name === account.name)) {
        ids.set(`${account.key}.${row.currency}`, row.id);
      }
    }
    type Planned = ({ kind: 'TR' } & DemoTransfer) | ({ kind: 'NT' } & DemoInternal);
    const planned: Planned[] = [
      ...DEMO_TRANSFERS.map((t) => ({ kind: 'TR' as const, ...t })),
      ...DEMO_INTERNALS.map((t) => ({ kind: 'NT' as const, ...t })),
    ].sort((x, y) => y.daysAgo - x.daysAgo || x.hour - y.hour);

    for (const op of planned) {
      const label = op.kind === 'TR' ? `حوالة قبل ${op.daysAgo} يوماً` : `نقل داخلي قبل ${op.daysAgo} يوماً`;
      try {
        await withTransaction(pool, actor, async (client) => {
          const at = `(date_trunc('day', now() AT TIME ZONE 'Asia/Jerusalem') - make_interval(days => $1::int) + make_interval(hours => $2::int)) AT TIME ZONE 'Asia/Jerusalem'`;
          const when = await client.query<{ at: Date }>(`SELECT ${at} AS at`, [op.daysAgo, op.hour]);
          const moment = when.rows[0]!.at;
          const need = (key: string) => {
            const id = ids.get(key);
            if (!id) throw new Error(`الحساب ${key} غير موجود`);
            return id;
          };
          const group = await insertGroup(client, op.kind === 'TR' ? 'TRANSFER' : 'INTERNAL_TRANSFER', moment, op.kind === 'TR' ? op.profit : undefined);
          if (op.kind === 'TR') {
            if (op.in) await insertMovement(client, group, 'IN', op.in[1], op.in[0].split('.').pop()!, moment, { destination: need(op.in[0]), party: op.in[2] });
            if (op.out) await insertMovement(client, group, 'OUT', op.out[1], op.out[0].split('.').pop()!, moment, { source: need(op.out[0]), party: op.out[2] });
          } else {
            await insertMovement(client, group, 'INTERNAL', op.amount, op.from.split('.').pop()!, moment, {
              source: need(op.from), destination: need(op.to), commission: op.discount ?? '0',
            });
          }
          if (op.cancel) {
            await client.query(
              "UPDATE operation_groups SET cancelled_at = $2::timestamptz + interval '2 hours', cancel_reason = $3 WHERE id = $1",
              [group, moment, op.cancel],
            );
            report.cancelled += 1;
          }
        });
        report.operations += 1;
      } catch (error) {
        report.skipped.push(`${label}: ${(error as Error).message}`);
      }
    }
  }

  // ───────────── الزبائن بديونهم الافتتاحية، ثم حوالات الدين والسداد (للزبائن الذين أُنشئوا الآن فقط) ─────────────
  const newCustomers = new Map<string, string>();
  for (const customer of DEMO_CUSTOMERS) {
    await withTransaction(pool, actor, async (client) => {
      if ((await client.query('SELECT 1 FROM customers WHERE full_name = $1', [customer.name])).rowCount) return;
      const row = await client.query<{ id: string }>(
        'INSERT INTO customers (full_name, phone, work, address, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [customer.name, customer.phone, customer.work ?? null, customer.address ?? null, customer.notes ?? null],
      );
      for (const [currency, amount, daysAgo, note] of customer.legacy ?? []) {
        await client.query(
          `INSERT INTO customer_legacy_debts (customer_id, currency, amount, debt_date, note)
           VALUES ($1, $2, $3, (now() AT TIME ZONE 'Asia/Jerusalem')::date - $4::int, $5)`,
          [row.rows[0]!.id, currency, amount, daysAgo, note ?? 'دين من قبل النظام'],
        );
      }
      newCustomers.set(customer.name, row.rows[0]!.id);
      report.customers += 1;
    });
  }
  const accountIds = await pool.query<{ id: string; provider: string; name: string; currency: string }>(
    `SELECT ac.id, p.name AS provider, a.name, ac.currency
     FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id`,
  );
  const accountOf = (key: string) => {
    const currency = key.split('.').pop()!;
    const account = DEMO_ACCOUNTS.find((a) => `${a.key}.${currency}` === key);
    const row = accountIds.rows.find((r) => r.provider === account?.provider && r.name === account?.name && r.currency === currency);
    if (!row) throw new Error(`الحساب ${key} غير موجود`);
    return { id: row.id, currency };
  };
  if (newCustomers.size) {
    const ordered = [...DEMO_DEBT_OPS].sort((x, y) => y.daysAgo - x.daysAgo || x.hour - y.hour);
    for (const op of ordered.filter((o) => newCustomers.has(o.customer))) {
      try {
        await withTransaction(pool, actor, (client) => insertDebtOp(client, op, newCustomers.get(op.customer)!, accountOf));
        report.debtOps += 1;
        if (op.cancel) report.cancelled += 1;
      } catch (error) {
        report.skipped.push(`${op.kind === 'lend' ? 'دين' : 'سداد'} «${op.customer}» قبل ${op.daysAgo} يوماً: ${(error as Error).message}`);
      }
    }
  }

  // ───────────── المكاتب بنسبها وأرصدتها الافتتاحية ─────────────
  for (const office of DEMO_OFFICES) {
    await withTransaction(pool, actor, async (client) => {
      if ((await client.query('SELECT 1 FROM offices WHERE name = $1', [office.name])).rowCount) return;
      const row = await client.query<{ id: string; day: string }>(
        `INSERT INTO offices (name, phone, currency, opening_balance, opening_date)
         VALUES ($1, $2, $3, $4, (now() AT TIME ZONE 'Asia/Jerusalem')::date - $5::int) RETURNING id, opening_date::text AS day`,
        [office.name, office.phone, office.currency, office.opening, office.openingDaysAgo],
      );
      await client.query('INSERT INTO office_commission_rates (office_id, rate, effective_from) VALUES ($1, $2, $3)', [
        row.rows[0]!.id, office.pct, row.rows[0]!.day,
      ]);
      report.offices += 1;
    });
  }

  // ───────────── حوالات المكاتب: للمكتب التجريبي الذي ما زال بلا حركات ─────────────
  const emptyOffices = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM offices WHERE name = ANY ($1) AND is_active AND NOT office_has_movements(id)',
    [DEMO_OFFICES.map((o) => o.name)],
  );
  const officeIds = new Map(emptyOffices.rows.map((o) => [o.name, o.id]));
  for (const op of [...DEMO_OFFICE_OPS].sort((x, y) => y.daysAgo - x.daysAgo || x.hour - y.hour).filter((o) => officeIds.has(o.office))) {
    try {
      await withTransaction(pool, actor, (client) => insertOfficeOp(client, op, officeIds.get(op.office)!, accountOf));
      report.officeOps += 1;
      if (op.cancel) report.cancelled += 1;
    } catch (error) {
      report.skipped.push(`حوالة مكتب «${op.office}» قبل ${op.daysAgo} يوماً: ${(error as Error).message}`);
    }
  }

  // ───────────── الحالات والجهة الموقوفة (بعد الحركات، وللحسابات التي أُنشئت الآن فقط) ─────────────
  await withTransaction(pool, actor, async (client) => {
    for (const account of DEMO_ACCOUNTS.filter((a) => a.status && created.has(a.key))) {
      await client.query(
        `UPDATE accounts a SET status = $3 FROM providers p
         WHERE p.id = a.provider_id AND lower(p.name) = lower($1) AND a.name = $2`,
        [account.provider, account.name, account.status],
      );
    }
    for (const extra of EXTRA_PROVIDERS.filter((p) => p.stopped)) {
      if (DEMO_ACCOUNTS.some((a) => a.provider === extra.name && created.has(a.key))) {
        await client.query('UPDATE providers SET is_active = false WHERE lower(name) = lower($1)', [extra.name]);
      }
    }
  });

  log(
    `أُضيف: ${report.members} أعضاء، ${report.providers} جهات، ${report.accounts} حسابات، ${report.documents} وثائق، ` +
      `${report.operations} عملية، ${report.customers} زبائن، ${report.debtOps} حوالة دين وسداد، ${report.offices} مكاتب، ${report.officeOps} حوالة مكتب ` +
      `(الملغاة ${report.cancelled}).`,
  );
  for (const line of report.skipped) log(`لم تُضف: ${line}`);
  return report;
}

async function insertGroup(client: PoolClient, kind: string, at: Date, profit?: [string, string]): Promise<string> {
  const row = await client.query<{ id: string }>(
    'INSERT INTO operation_groups (kind, operation_at, profit, profit_currency, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [kind, at, profit?.[0] ?? null, profit?.[1] ?? null, DEMO_NOTE],
  );
  return row.rows[0]!.id;
}

/** حوالة مكتب: نفس ما يسجّله نموذج الحوالة. العمولة والمبلغ بعملة المكتب تحسبهما القاعدة. */
async function insertOfficeOp(
  client: PoolClient,
  op: DemoOfficeOp,
  officeId: string,
  accountOf: (key: string) => { id: string; currency: string },
): Promise<void> {
  const when = await client.query<{ at: Date }>(
    `SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Jerusalem') - make_interval(days => $1::int) + make_interval(hours => $2::int)) AT TIME ZONE 'Asia/Jerusalem' AS at`,
    [op.daysAgo, op.hour],
  );
  const moment = when.rows[0]!.at;
  const group = await insertGroup(client, 'TRANSFER', moment);
  const move = (type: 'IN' | 'OUT', key: string, amount: string, party: string | null) => {
    const account = accountOf(key);
    return client.query(
      `INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id, destination_account_currency_id, transfer_at, office_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [group, type, amount, account.currency, party ?? 'مكتب', type === 'OUT' ? account.id : null, type === 'IN' ? account.id : null, moment, party === null ? officeId : null],
    );
  };
  if (op.in) {
    await move('IN', op.in[0], op.in[1], null);
    await client.query("INSERT INTO office_movements (group_id, office_id, kind, rate) VALUES ($1, $2, 'IN', $3)", [group, officeId, op.inRate ?? null]);
  }
  if (op.out) {
    await move('OUT', op.out[0], op.out[1], op.out[2]);
    await client.query("INSERT INTO office_movements (group_id, office_id, kind, rate) VALUES ($1, $2, 'OUT', $3)", [group, officeId, op.rate ?? null]);
  }
  if (op.cancel) {
    await client.query("UPDATE operation_groups SET cancelled_at = $2::timestamptz + interval '2 hours', cancel_reason = $3 WHERE id = $1", [group, moment, op.cancel]);
  }
}

/** حوالة بدين أو سداد دين: نفس ما يسجّله نموذج الحوالة، عبر قواعد القاعدة نفسها. */
async function insertDebtOp(
  client: PoolClient,
  op: DemoDebtOp,
  customerId: string,
  accountOf: (key: string) => { id: string; currency: string },
): Promise<void> {
  const when = await client.query<{ at: Date }>(
    `SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Jerusalem') - make_interval(days => $1::int) + make_interval(hours => $2::int)) AT TIME ZONE 'Asia/Jerusalem' AS at`,
    [op.daysAgo, op.hour],
  );
  const moment = when.rows[0]!.at;
  const group = await insertGroup(client, 'TRANSFER', moment);
  const move = (type: 'IN' | 'OUT', key: string, amount: string, party: string | null, customer: string | null) => {
    const account = accountOf(key);
    return client.query(
      `INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id, destination_account_currency_id, transfer_at, customer_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [group, type, amount, account.currency, party ?? 'زبون', type === 'OUT' ? account.id : null, type === 'IN' ? account.id : null, moment, customer],
    );
  };
  if (op.kind === 'repay') {
    await move('IN', op.in[0], op.in[1], null, customerId);
    await client.query(
      `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, debt_class) VALUES ($1, $2, 'PAYMENT', $3, $4, $5)`,
      [group, customerId, accountOf(op.in[0]).currency, op.in[1], op.debt === 'legacy' ? 'LEGACY' : 'TEMP'],
    );
  } else {
    if (op.paid) await move('IN', op.paid[0], op.paid[1], null, customerId);
    await move('OUT', op.out[0], op.out[1], op.out[2], null);
    const currency = accountOf(op.out[0]).currency;
    // الجنيه يُسجَّل ديناً بالدولار: الباقي ÷ السعر
    await client.query(
      `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, total_amount, source_amount, source_currency, rate)
       SELECT $1, $2, 'DEBT', CASE WHEN $6::numeric IS NULL THEN $3 ELSE 'USD' END,
              CASE WHEN $6::numeric IS NULL THEN rest ELSE round(rest / $6::numeric, 2) END, $4::numeric,
              CASE WHEN $6::numeric IS NULL THEN NULL ELSE rest END, CASE WHEN $6::numeric IS NULL THEN NULL ELSE 'EGP' END, $6::numeric
       FROM (SELECT $4::numeric - $5::numeric AS rest) x`,
      [group, customerId, currency, op.total, op.paid?.[1] ?? '0', op.rate ?? null],
    );
  }
  if (op.cancel) {
    await client.query("UPDATE operation_groups SET cancelled_at = $2::timestamptz + interval '2 hours', cancel_reason = $3 WHERE id = $1", [group, moment, op.cancel]);
  }
}

async function insertMovement(
  client: PoolClient,
  group: string,
  type: 'IN' | 'OUT' | 'INTERNAL',
  amount: string,
  currency: string,
  at: Date,
  sides: { source?: string; destination?: string; party?: string; commission?: string },
): Promise<void> {
  await client.query(
    `INSERT INTO transfers (group_id, type, amount, currency, commission, party_name, source_account_currency_id, destination_account_currency_id, transfer_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [group, type, amount, currency, sides.commission ?? '0', sides.party ?? null, sides.source ?? null, sides.destination ?? null, at],
  );
}
