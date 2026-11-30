import { withTransaction, type Pool, type PoolClient } from './db.js';
import {
  BUILTIN_PROVIDERS,
  DEMO_ACCOUNTS,
  DEMO_INTERNALS,
  DEMO_MEMBERS,
  DEMO_NOTE,
  DEMO_TRANSFERS,
  EXTRA_PROVIDERS,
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
  const report: SeedReport = { members: 0, providers: 0, accounts: 0, documents: 0, operations: 0, cancelled: 0, skipped: [] };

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
      `${report.operations} عملية (منها ${report.cancelled} ملغاة).`,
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
