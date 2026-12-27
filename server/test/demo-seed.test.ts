import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemo, type SeedReport } from '../src/demo-seed.js';
import { assertDevDatabase, NotDevDatabaseError } from '../src/scripts/dev-guard.js';
import { DEMO_ACCOUNTS, DEMO_CUSTOMERS, DEMO_DEBT_OPS, DEMO_INTERNALS, DEMO_OFFICES, DEMO_OFFICE_OPS, DEMO_TRANSFERS } from '../src/scripts/demo-data.js';
import { openTestDb, type TestDb } from './helpers.js';

// الأمر نفسه محروس ليعمل على madinah_dev فقط. هنا تُختبر دالة التعبئة مباشرة على قاعدة الاختبار.

let db: TestDb;
let first: SeedReport;

beforeAll(async () => {
  db = openTestDb();
  first = await seedDemo(db.owner, { password: 'demo-pass-123' });
});

afterAll(async () => {
  await db.close();
});

describe('حارس قاعدة التطوير', () => {
  it('يقبل madinah_dev المحلية فقط', () => {
    expect(() => assertDevDatabase('postgres://u:p@localhost:5432/madinah_dev')).not.toThrow();
    expect(() => assertDevDatabase('postgres://u:p@127.0.0.1:5432/madinah_dev')).not.toThrow();
  });

  it('يرفض أي قاعدة أخرى أو خادماً غير محلي', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/madinah_test',
      'postgres://u:p@localhost:5432/madinah',
      'postgres://u:p@localhost:5432/madinah_dev_copy',
      'postgres://u:p@db.example.com:5432/madinah_dev',
      'postgres://u:p@10.0.0.5:5432/madinah_dev',
      'not a url',
    ]) {
      expect(() => assertDevDatabase(url), url).toThrow(NotDevDatabaseError);
    }
  });

  it('يرفض بيئة الإنتاج حتى لو كان الاسم صحيحاً', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => assertDevDatabase('postgres://u:p@localhost:5432/madinah_dev')).toThrow(NotDevDatabaseError);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});

describe('البيانات التجريبية', () => {
  it('تُضاف كلها بلا أي حركة مرفوضة', () => {
    expect(first.skipped).toEqual([]);
    // عضو موجود بالاسم نفسه يبقى كما هو ولا يُكرَّر (اختبارات أخرى تنشئ عضواً باسم «أحمد»)
    expect(first.members).toBeGreaterThanOrEqual(2);
    expect(first.members).toBeLessThanOrEqual(3);
    expect(first.accounts).toBe(DEMO_ACCOUNTS.length);
    expect(first.operations).toBe(DEMO_TRANSFERS.length + DEMO_INTERNALS.length);
    expect(first.cancelled).toBe([...DEMO_TRANSFERS, ...DEMO_INTERNALS, ...DEMO_DEBT_OPS, ...DEMO_OFFICE_OPS].filter((o) => o.cancel).length);
    expect(first.customers).toBe(DEMO_CUSTOMERS.length);
    expect(first.debtOps).toBe(DEMO_DEBT_OPS.length);
    expect(first.offices).toBe(DEMO_OFFICES.length);
    expect(first.officeOps).toBe(DEMO_OFFICE_OPS.length);
    expect(first.cancelled).toBeGreaterThanOrEqual(4);
  });

  it('تشغيل ثانٍ لا يكرر شيئاً', async () => {
    const count = () =>
      db.owner.query<{ users: number; providers: number; accounts: number; currencies: number; docs: number; ops: number; moves: number }>(
        `SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM providers)::int AS providers,
                (SELECT count(*) FROM accounts)::int AS accounts, (SELECT count(*) FROM account_currencies)::int AS currencies,
                (SELECT count(*) FROM account_documents)::int AS docs, (SELECT count(*) FROM operation_groups)::int AS ops,
                (SELECT count(*) FROM transfers)::int AS moves`,
      );
    const before = (await count()).rows[0];
    const second = await seedDemo(db.owner, { password: 'another-pass-1' });
    expect(second).toEqual({ members: 0, providers: 0, accounts: 0, documents: 0, operations: 0, cancelled: 0, customers: 0, debtOps: 0, offices: 0, officeOps: 0, skipped: [] });
    expect((await count()).rows[0]).toEqual(before);
  });

  it('فريق العمل: أحمد وهبة وزكي يدخلون بكلمة المرور المعطاة', async () => {
    const login = await db.app.query<{ status: string }>("SELECT status FROM auth_login('heba', 'demo-pass-123')");
    expect(login.rows[0]!.status).toBe('OK');
    const names = await db.owner.query<{ full_name: string }>("SELECT DISTINCT full_name FROM users WHERE full_name IN ('أحمد', 'هبة', 'زكي') ORDER BY full_name");
    expect(names.rows.map((r) => r.full_name)).toEqual(['أحمد', 'زكي', 'هبة']);
    // لا يتكرر الاسم بتشغيل التعبئة
    const heba = await db.owner.query("SELECT 1 FROM users WHERE full_name = 'هبة'");
    expect(heba.rowCount).toBe(1);
  });

  it('الحالات: مقيّد ومجمّد ومغلق، والباقي نشط، والمسؤول أحمد أو هبة', async () => {
    const rows = await db.owner.query<{ status: string; responsible: string; n: number }>(
      `SELECT a.status, u.full_name AS responsible, count(*)::int AS n
       FROM accounts a JOIN users u ON u.id = a.responsible_id JOIN providers p ON p.id = a.provider_id
       WHERE u.full_name IN ('أحمد', 'هبة') AND (p.name, a.name) IN (SELECT * FROM unnest($1::text[], $2::text[]))
       GROUP BY a.status, u.full_name`,
      [DEMO_ACCOUNTS.map((a) => a.provider), DEMO_ACCOUNTS.map((a) => a.name)],
    );
    const byStatus = (status: string) => rows.rows.filter((r) => r.status === status).reduce((sum, r) => sum + r.n, 0);
    expect(byStatus('RESTRICTED')).toBe(1);
    expect(byStatus('FROZEN')).toBe(1);
    expect(byStatus('CLOSED')).toBe(1);
    expect(byStatus('ACTIVE')).toBe(DEMO_ACCOUNTS.length - 3);
  });

  it('الجهات: اثنتان بلا حسابات للحذف، وواحدة موقوفة عليها حساب', async () => {
    const rows = await db.owner.query<{ name: string; is_active: boolean; accounts: number }>(
      `SELECT p.name, p.is_active, (SELECT count(*) FROM accounts a WHERE a.provider_id = p.id)::int AS accounts
       FROM providers p WHERE p.name IN ('بنك القدس', 'Wise', 'Payoneer') ORDER BY p.name`,
    );
    expect(rows.rows).toEqual([
      { name: 'Payoneer', is_active: false, accounts: 1 },
      { name: 'Wise', is_active: true, accounts: 0 },
      { name: 'بنك القدس', is_active: true, accounts: 0 },
    ]);
  });

  it('لا رصيد سالب، والحركات خلال آخر شهرين وبعد الرصيد الافتتاحي', async () => {
    const negative = await db.owner.query('SELECT 1 FROM v_account_currency_balances WHERE balance < 0');
    expect(negative.rowCount).toBe(0);
    const range = await db.owner.query<{ ok: boolean; n: number }>(
      `SELECT bool_and(t.transfer_at <= now() AND t.transfer_at >= now() - interval '63 days') AS ok, count(*)::int AS n
       FROM transfers t JOIN operation_groups g ON g.id = t.group_id WHERE g.notes = 'بيانات تجريبية'`,
    );
    expect(range.rows[0]!.ok).toBe(true);
    expect(range.rows[0]!.n).toBeGreaterThan(60);
  });

  it('العمليات الملغاة بأسبابها، وأثرها معكوس', async () => {
    const cancelled = await db.owner.query<{ cancel_reason: string; entries: number }>(
      `SELECT g.cancel_reason,
              (SELECT count(*) FROM ledger_entries l JOIN transfers t ON t.id = l.source_id WHERE t.group_id = g.id)::int AS entries
       FROM operation_groups g WHERE g.notes = 'بيانات تجريبية' AND g.cancelled_at IS NOT NULL`,
    );
    expect(cancelled.rowCount).toBe(first.cancelled);
    expect(cancelled.rows.every((r) => r.cancel_reason.length > 3 && r.entries === 0)).toBe(true);
  });

  it('الزبائن بديونهم: قديم ومؤقت منفصلان، دين من حوالة، سداد على نوعه، ودين جنيه بالدولار', async () => {
    const debt = async (name: string, view = 'v_customer_balances') => {
      const rows = await db.owner.query<{ currency: string; balance: string }>(
        `SELECT b.currency, b.balance::text FROM ${view} b JOIN customers c ON c.id = b.customer_id
         WHERE c.full_name = $1 AND b.balance > 0`,
        [name],
      );
      return Object.fromEntries(rows.rows.map((r) => [r.currency, r.balance]));
    };
    const legacy = (name: string) => debt(name, 'v_customer_legacy_balances');
    // المؤقت 800 من حوالة (والسداد الملغى 500 لا يُحتسب)، والقديم 3200 − 300
    expect(await debt('علاء منصور')).toEqual({ USD: '800.0000' });
    expect(await legacy('علاء منصور')).toEqual({ USD: '2900.0000', ILS: '2000.0000', JOD: '1000.0000' });
    // المؤقت (500 − 400) − 100 مسدَّد، والقديم 700 كما هو
    expect(await debt('سامر خليل')).toEqual({});
    expect(await legacy('سامر خليل')).toEqual({ USD: '700.0000' });
    // 5000 جنيه ÷ 50
    expect(await debt('منى الحلو')).toEqual({ USD: '100.0000' });
    expect(await debt('ياسر أبو شعبان')).toEqual({ USD: '200.0000' });
    expect(await legacy('ياسر أبو شعبان')).toEqual({ ILS: '7500.0000' });
    expect(await legacy('أبو محمد السقا')).toEqual({ USD: '9000.0000', JOD: '1000.0000' });
    expect(await debt('هيثم الأغا')).toEqual({});
  });

  it('المكاتب بأسمائها ونسبها، وأرصدتها بعد حوالاتها التجريبية', async () => {
    const rows = await db.owner.query<{ name: string; currency: string; balance: string; pct: string }>(
      `SELECT o.name, o.currency, b.balance::text, trim_scale(office_rate_at(o.id, current_date))::text AS pct
       FROM offices o JOIN v_office_balances b ON b.office_id = o.id WHERE o.name = ANY ($1) ORDER BY o.created_at, o.id`,
      [DEMO_OFFICES.map((o) => o.name)],
    );
    expect(rows.rows).toEqual([
      // 1,485 + (1,898 − 7%) − 1,000 + (1,500 − 7%) − 600 − (5,000 جنيه ÷ 50). الحوالة الملغاة بلا أثر.
      { name: 'محمد أبو حامدة', currency: 'USD', balance: '2945.1400', pct: '7' },
      // بالدولار، وحوالاته على حسابات USDT بسعر صرف: −200 − 2,000 + 1,500 + (400 ÷ 1.002)، بلا عمولة (ليست PayPal)
      { name: 'أبو كريم – مكتب القاسم', currency: 'USD', balance: '-300.8000', pct: '0' },
      // (650 − 3%) − (2,000 شيكل ÷ 3.25)
      { name: 'مكتب الأمل', currency: 'USD', balance: '15.1200', pct: '3' },
    ]);
  });

  it('وثائق بالحالات الثلاث: سارية، تنتهي قريباً، منتهية', async () => {
    const docs = await db.owner.query<{ state: string }>(
      `SELECT DISTINCT CASE WHEN expiry_date < current_date THEN 'expired' WHEN expiry_date <= current_date + 60 THEN 'soon' ELSE 'valid' END AS state
       FROM account_documents WHERE expiry_date IS NOT NULL AND note LIKE 'وثيقة تجريبية%'`,
    );
    expect(docs.rows.map((r) => r.state).sort()).toEqual(['expired', 'soon', 'valid']);
  });
});
