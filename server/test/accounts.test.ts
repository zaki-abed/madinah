import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { formatAmount, parseAmount, sharePercent } from '../src/money.js';
import {
  addMovement,
  balanceOf,
  createAccount,
  createUser,
  openTestDb,
  providerId,
  unique,
  type TestDb,
} from './helpers.js';

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

async function loginAs() {
  const user = await createUser(db);
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: user.username, password: user.password },
  });
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE)!;
  return { id: user.id, cookies: { [SESSION_COOKIE]: cookie.value } };
}

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const admin = await loginAs();
  userId = admin.id;
  cookies = admin.cookies;
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const expectDbError = (work: Promise<unknown>, code: string) => expect(work).rejects.toMatchObject({ code });

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, as = cookies) =>
  app.inject({ method, url, cookies: as, ...(payload === undefined ? {} : { payload: payload as object }) });

interface ListedAccount {
  id: string;
  name: string;
  status: string;
  statusSince: string | null;
  hasMovements: boolean;
  movementsCount: number;
  currencies: { id: string; currency: string; initialBalance: string; balance: string }[];
}
async function listed(id: string): Promise<ListedAccount> {
  const response = await api('GET', '/api/accounts');
  return (response.json().accounts as ListedAccount[]).find((a) => a.id === id)!;
}

describe('المبالغ', () => {
  it('تُقرأ وتُعرض بلا float', () => {
    expect(parseAmount('1,250.50')).toBe('1250.50');
    expect(parseAmount('')).toBe('0');
    expect(parseAmount('12abc')).toBeNull();
    expect(parseAmount('1.23456')).toBeNull();
    expect(formatAmount('1234567.8950')).toBe('1,234,567.90');
    expect(formatAmount('0.0000')).toBe('0.00');
    expect(formatAmount('-1850.0000')).toBe('-1,850.00');
    expect(formatAmount('-0.0010')).toBe('0.00');
    expect(formatAmount('99999999999999.9999')).toBe('100,000,000,000,000.00');
  });
});

describe('الجهات والأنواع', () => {
  it('لا يوجد نوع CASH، والحالات أربع', async () => {
    const types = await db.app.query<{ t: string }>("SELECT unnest(enum_range(NULL::account_type))::text AS t");
    expect(types.rows.map((r) => r.t)).toEqual([
      'BANK', 'PAYPAL', 'PAYMENT_PLATFORM', 'EG_WALLET', 'PS_WALLET', 'USDT_PLATFORM', 'CARD_APP',
    ]);
    const statuses = await db.app.query<{ s: string }>("SELECT unnest(enum_range(NULL::account_status))::text AS s");
    expect(statuses.rows.map((r) => r.s)).toEqual(['ACTIVE', 'RESTRICTED', 'FROZEN', 'CLOSED']);
  });

  it('الجهات الأربع عشرة الأساسية موجودة، ولا يوجد GBP', async () => {
    const result = await db.app.query<{ name: string; currencies: string[] }>(
      'SELECT name, currencies FROM providers WHERE is_builtin',
    );
    expect(result.rowCount).toBe(14);
    expect(result.rows.flatMap((r) => r.currencies)).not.toContain('GBP');
    expect(result.rows.find((r) => r.name === 'Cash Plus')!.currencies).toEqual(['USDT']);
  });

  it('PayPal جهة واحدة فقط', async () => {
    await expectDbError(
      db.owner.query("INSERT INTO providers (name, type, template, currencies) VALUES ('PayPal 2', 'PAYPAL', 'paypal', '{USD}')"),
      '23505',
    );
  });

  it('لا يوجد عمود رصيد في أي جدول', async () => {
    const columns = await db.owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name IN ('accounts', 'account_currencies', 'providers')
         AND column_name LIKE '%balance%'`,
    );
    expect(columns.rows.map((r) => r.column_name)).toEqual(['initial_balance']);
  });
});

describe('الحساب متعدد العملات (القاعدة)', () => {
  it('لكل عملة رصيد مستقل = افتتاحيها + قيودها', async () => {
    const account = await createAccount(db, userId, { currencies: [['ILS', '40000'], ['USD', '10000']] });
    await addMovement(db, userId, account.currencies.ILS!, '2500');
    await addMovement(db, userId, account.currencies.USD!, '-300.25');
    expect(await balanceOf(db, account.currencies.ILS!)).toBe('42500.0000');
    expect(await balanceOf(db, account.currencies.USD!)).toBe('9699.7500');
  });

  it('الاسم فريد داخل الجهة فقط', async () => {
    const name = unique('حساب المكتب');
    const insert = async (provider: string) =>
      db.app.query('INSERT INTO accounts (provider_id, name) VALUES ($1, $2)', [await providerId(db, provider), name]);
    await insert('بنك فلسطين');
    await insert('البنك العربي');
    await expectDbError(insert('بنك فلسطين'), '23505');
  });

  it('العملة من عملات الجهة فقط، والعملة لا تتكرر في الحساب', async () => {
    await expectDbError(createAccount(db, userId, { provider: 'Binance', currency: 'USD' }), 'MD006');
    await expectDbError(createAccount(db, userId, { provider: 'Vodafone Cash', currency: 'ILS' }), 'MD006');
    await expectDbError(createAccount(db, userId, { currency: 'XXX' }), 'MD006');
    await expectDbError(createAccount(db, userId, { currencies: [['ILS', '0'], ['ILS', '5']] }), '23505');
    const usdt = await createAccount(db, userId, { provider: 'Binance', currency: 'USDT', initialBalance: '6000' });
    expect(await balanceOf(db, usdt.id)).toBe('6000.0000');
  });

  it('تطبيقات البطاقات: عملاتها من عملات جهتها فقط (القرار 31)', async () => {
    const card = await createAccount(db, userId, { provider: 'KAST', currencies: [] });
    await db.app.query("INSERT INTO account_currencies (account_id, currency) VALUES ($1, 'USD')", [card.accountId]);
    await db.app.query("INSERT INTO account_currencies (account_id, currency) VALUES ($1, 'USDT')", [card.accountId]);
    // KAST بلا يورو، ولا شيكل لأي تطبيق بطاقات
    for (const currency of ['EUR', 'ILS']) {
      await expectDbError(db.app.query('INSERT INTO account_currencies (account_id, currency) VALUES ($1, $2)', [card.accountId, currency]), 'MD006');
    }
    const kinds = await db.owner.query("SELECT name, currencies FROM providers WHERE type = 'CARD_APP' AND is_builtin ORDER BY name");
    expect(kinds.rows).toEqual([{ name: 'KAST', currencies: ['USD', 'USDT'] }, { name: 'nsave', currencies: ['USD', 'EUR', 'USDT'] }]);
  });

  it('الرصيد الافتتاحي وتاريخه يُقفلان لكل عملة بعد أول حركة عليها', async () => {
    const account = await createAccount(db, userId, { currencies: [['ILS', '50'], ['USD', '20']] });
    const set = (id: string, sql: string) => db.app.query(`UPDATE account_currencies SET ${sql} WHERE id = $1`, [id]);

    await set(account.currencies.ILS!, 'initial_balance = 75');
    await addMovement(db, userId, account.currencies.ILS!, '10');
    await expectDbError(set(account.currencies.ILS!, 'initial_balance = 80'), 'MD004');
    await expectDbError(set(account.currencies.ILS!, "opening_date = '2026-01-01'"), 'MD004');
    expect(await balanceOf(db, account.currencies.ILS!)).toBe('85.0000');

    // الدولار بلا حركات، فيبقى قابلاً للتعديل
    await set(account.currencies.USD!, 'initial_balance = 30');
    expect(await balanceOf(db, account.currencies.USD!)).toBe('30.0000');
  });

  it('عملة عليها حركة لا تُحذف، والتي بلا حركة تُحذف', async () => {
    const account = await createAccount(db, userId, { currencies: [['ILS', '0'], ['USD', '0']] });
    await addMovement(db, userId, account.currencies.ILS!, '10');
    const remove = (id: string) => db.app.query('DELETE FROM account_currencies WHERE id = $1', [id]);
    await expectDbError(remove(account.currencies.ILS!), 'MD004');
    expect((await remove(account.currencies.USD!)).rowCount).toBe(1);
  });

  it('حساب بلا حركة يُحذف مع عملاته، وحساب عليه حركة لا يُحذف', async () => {
    const empty = await createAccount(db, userId, { currencies: [['ILS', '100'], ['USD', '5']] });
    expect((await db.app.query('DELETE FROM accounts WHERE id = $1', [empty.accountId])).rowCount).toBe(1);
    const left = await db.app.query('SELECT 1 FROM account_currencies WHERE account_id = $1', [empty.accountId]);
    expect(left.rowCount).toBe(0);

    const used = await createAccount(db, userId);
    await addMovement(db, userId, used.id, '100');
    await expectDbError(db.app.query('DELETE FROM accounts WHERE id = $1', [used.accountId]), 'MD004');
    await db.app.query("UPDATE accounts SET status = 'CLOSED' WHERE id = $1", [used.accountId]);
    expect(await balanceOf(db, used.id)).toBe('100.0000');
  });

  it('الجهة لا تتغير بعد الإضافة (القرار 29)، حتى لحساب بلا حركات', async () => {
    const move = async (accountId: string, provider: string) =>
      db.app.query('UPDATE accounts SET provider_id = $2 WHERE id = $1', [accountId, await providerId(db, provider)]);

    const fresh = await createAccount(db, userId, { currencies: [['ILS', '10']] });
    await expect(move(fresh.accountId, 'البنك العربي')).rejects.toMatchObject({ code: 'MD033', message: 'الجهة لا تتغير بعد إضافة الحساب.' });
    await expectDbError(db.owner.query('UPDATE accounts SET provider_id = $2 WHERE id = $1', [fresh.accountId, await providerId(db, 'Binance')]), 'MD033');

    const used = await createAccount(db, userId);
    await addMovement(db, userId, used.id, '5');
    await expectDbError(move(used.accountId, 'البنك العربي'), 'MD033');
  });

  it('كل عملات PayPal في خزنة PayPal، خارج خزائن عملاتها', async () => {
    const paypal = await createAccount(db, userId, { provider: 'PayPal', currencies: [['USD', '2500'], ['EUR', '10']] });
    const bank = await createAccount(db, userId, { currency: 'USD', initialBalance: '10' });
    const keys = await db.app.query<{ account_currency_id: string; vault_key: string }>(
      'SELECT account_currency_id, vault_key FROM v_account_currency_balances WHERE account_currency_id = ANY ($1)',
      [[paypal.currencies.USD, paypal.currencies.EUR, bank.id]],
    );
    const byId = Object.fromEntries(keys.rows.map((r) => [r.account_currency_id, r.vault_key]));
    expect(byId[paypal.currencies.USD!]).toBe('PAYPAL');
    // يورو PayPal يتبع خزنة PayPal ولا يدخل خزنة اليورو
    expect(byId[paypal.currencies.EUR!]).toBe('PAYPAL');
    expect(byId[bank.id]).toBe('USD');
  });

  it('تغيير الحالة يُسجَّل مع أرصدة الحساب لحظتها', async () => {
    const account = await createAccount(db, userId, { initialBalance: '70' });
    await db.app.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [account.accountId]);
    const history = await db.app.query<{ from_status: string | null; to_status: string; balances: unknown }>(
      'SELECT from_status, to_status, balances FROM account_status_history WHERE account_id = $1 ORDER BY id',
      [account.accountId],
    );
    expect(history.rows.map((r) => [r.from_status, r.to_status])).toEqual([[null, 'ACTIVE'], ['ACTIVE', 'FROZEN']]);
    expect(history.rows[1]!.balances).toEqual([{ currency: 'ILS', balance: '70.0000' }]);
    await expectDbError(db.app.query('DELETE FROM account_status_history'), '42501');
  });
});

describe('واجهة الحسابات', () => {
  it('تتطلب جلسة', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/accounts' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/accounts', payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/providers', payload: {} })).statusCode).toBe(401);
  });

  it('التعديل وتغيير الحالة وسجل التدقيق', async () => {
    const bank = await providerId(db, 'بنك فلسطين');
    const arab = await providerId(db, 'البنك العربي');
    const id = (await createAccount(db, userId, { currency: 'USD', initialBalance: '3000' })).accountId;
    const name = (await listed(id)).name;

    const nothing = await api('PATCH', `/api/accounts/${id}`, { providerId: bank, name });
    expect(nothing.json().error.message).toBe('لا توجد تعديلات للحفظ.');

    const renamed = `حساب ${name}`;
    // الجهة لا تتغير بعد الإضافة
    const moved = await api('PATCH', `/api/accounts/${id}`, { providerId: arab, name });
    expect(moved.json().error.message).toBe('الجهة لا تتغير بعد إضافة الحساب.');

    const edit = await api('PATCH', `/api/accounts/${id}`, {
      providerId: bank,
      name: renamed,
      addCurrencies: [{ currency: 'ILS', initialBalance: '1500.5' }],
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().title).toBe(`بنك فلسطين – ${renamed}`);

    const exists = await api('PATCH', `/api/accounts/${id}`, { providerId: bank, name: renamed, addCurrencies: [{ currency: 'ILS' }] });
    expect(exists.json().error.message).toBe('العملة ILS موجودة في الحساب.');

    expect((await api('POST', `/api/accounts/${id}/status`, { status: 'CLOSED' })).statusCode).toBe(200);
    const account = await listed(id);
    expect(account.status).toBe('CLOSED');
    expect(account.statusSince).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(account.currencies.map((c) => c.currency)).toEqual(['USD', 'ILS']);

    const log = (await api('GET', `/api/accounts/${id}/log`)).json().log as { kind: string; what: string; by: string; at: string }[];
    expect(log.map((l) => [l.kind, l.what])).toEqual([
      ['st', 'الحالة: من «نشط» إلى «مغلق» · الرصيد 1,500.50 ILS · 3,000.00 USD'],
      ['cur', 'إضافة عملة ILS برصيد افتتاحي 1,500.50'],
      ['edit', `الاسم: من «${name}» إلى «${renamed}»`],
      ['add', 'إنشاء الحساب بأرصدة افتتاحية'],
    ]);
    expect(log.every((l) => l.by === 'مستخدم اختبار' && /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(l.at))).toBe(true);
  });

  it('حساب عليه حركات: لا يُحذف، ورسالة القاعدة تصل كما هي', async () => {
    const account = await createAccount(db, userId, { currency: 'USD', initialBalance: '100' });
    await addMovement(db, userId, account.id, '25');
    const row = await listed(account.accountId);
    expect(row).toMatchObject({ hasMovements: true, movementsCount: 1 });

    const remove = await api('DELETE', `/api/accounts/${account.accountId}`);
    expect(remove.statusCode).toBe(422);
    expect(remove.json().error.message).toContain('لا يمكن حذف حساب عليه حركات');
  });

  it('حذف حساب بلا حركات', async () => {
    const account = await createAccount(db, userId);
    expect((await api('DELETE', `/api/accounts/${account.accountId}`)).statusCode).toBe(204);
    expect(await listed(account.accountId)).toBeUndefined();
  });
});

describe('الخزائن', () => {
  it('إجمالي الخزنة = مجموع أرصدة حساباتها، مع الحصص وآخر حركة', async () => {
    const big = await createAccount(db, userId, { provider: 'JAWWAL Pay', currency: 'ILS', initialBalance: '300' });
    await addMovement(db, userId, big.id, '-50');

    type Detail = {
      name: string; currency: string; total: string;
      accounts: { id: string; balance: string; share: number; lastAmount: string | null; type: string }[];
      moves: { amount: string; account: string }[];
    };
    const sum = async () =>
      (await db.app.query<{ total: string }>(
        "SELECT sum(balance)::numeric(18,4)::text AS total FROM v_account_currency_balances WHERE vault_key = 'ILS'",
      )).rows[0]!.total;
    // ملفات اختبار أخرى تضيف حسابات شيكل في الوقت نفسه: تُعاد القراءة حتى يثبت المجموع حول الطلب.
    let detail!: Detail;
    let expected = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const before = await sum();
      detail = (await api('GET', '/api/vaults/ils')).json() as Detail;
      expected = await sum();
      if (before === expected) break;
    }
    expect(detail.name).toBe('خزنة الشيكل');
    expect(detail.currency).toBe('ILS');
    expect(detail.total).toBe(expected);

    const row = detail.accounts.find((a) => a.id === big.id)!;
    expect(row).toMatchObject({ balance: '250.0000', lastAmount: '-50.0000', type: 'PS_WALLET' });
    // حصة الحساب من إجمالي الخزنة. (مجموع الحصص المقرّبة لا يُفحص: قاعدة الاختبار تتراكم فيها حسابات صغيرة حصتها تُقرَّب إلى صفر.)
    expect(row.share).toBe(sharePercent('250', detail.total));
    expect(detail.moves.some((m) => m.amount === '-50.0000')).toBe(true);

    type Vaults = { key: string; total: string; name: string; top: unknown[] }[];
    let list!: Vaults;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const before = await sum();
      list = (await api('GET', '/api/accounts')).json().vaults as Vaults;
      expected = await sum();
      if (before === expected) break;
    }
    const ils = list.find((v) => v.key === 'ILS')!;
    expect(ils.total).toBe(expected);
    expect(ils.top.length).toBeLessThanOrEqual(4);
    expect(list.map((v) => v.key)).toContain('PAYPAL');
    expect((await api('GET', '/api/vaults/cash')).statusCode).toBe(404);
  });
});

// القراران 27 و27أ (05/12/2026): خصائص الحساب. الحسابات القديمة تُنشأ في global-setup قبل 0032.
describe('خصائص الحساب', () => {
  const DEFAULTS: Record<string, [documents: boolean, limits: boolean, cards: boolean]> = {
    BANK: [true, true, false],
    EG_WALLET: [false, true, false],
    PS_WALLET: [false, true, false],
    USDT_PLATFORM: [true, false, false],
    CARD_APP: [true, false, true],
    PAYPAL: [true, true, false],
    PAYMENT_PLATFORM: [true, true, false],
  };
  const flags = async (where: string, params: unknown[]) =>
    (await db.owner.query<{ type: string; d: boolean; l: boolean; c: boolean }>(
      `SELECT p.type, a.supports_documents AS d, a.supports_limits AS l, a.supports_cards AS c
       FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE ${where}`, params)).rows;

  it('الحسابات الموجودة قبل الـ migration تأخذ خصائص نوع جهتها، بلا أثر في سجل التدقيق', async () => {
    const rows = await flags("a.name LIKE 'خصائص قديم %'", []);
    // لا جهة أساسية من نوع «منصات الدفع»، فقيمها تُفحص من دالة القيم الافتراضية نفسها
    expect(rows.map((r) => r.type).sort()).toEqual(Object.keys(DEFAULTS).filter((t) => t !== 'PAYMENT_PLATFORM').sort());
    for (const [type, expected] of Object.entries(DEFAULTS)) {
      const d = await db.owner.query('SELECT documents, limits, cards FROM account_feature_defaults($1::account_type)', [type]);
      expect([d.rows[0].documents, d.rows[0].limits, d.rows[0].cards]).toEqual(expected);
    }
    for (const row of rows) expect([row.type, row.d, row.l, row.c]).toEqual([row.type, ...DEFAULTS[row.type]!]);
    const audit = await db.owner.query(
      `SELECT 1 FROM audit_logs g JOIN accounts a ON a.id::text = g.entity_id
       WHERE g.entity = 'accounts' AND g.action = 'UPDATE' AND a.name LIKE 'خصائص قديم %'`);
    expect(audit.rowCount).toBe(0);
  });

  it('الحساب الذي عليه وثائق يبقى داعماً لها مهما كان نوعه', async () => {
    expect(await flags("a.name = 'محفظة قديمة بوثيقة'", [])).toEqual([{ type: 'EG_WALLET', d: true, l: true, c: false }]);
  });

  it('الحساب الجديد يأخذ خصائص نوع جهته', async () => {
    for (const [provider, type] of [['بنك فلسطين', 'BANK'], ['Vodafone Cash', 'EG_WALLET'], ['Binance', 'USDT_PLATFORM'], ['KAST', 'CARD_APP'], ['PayPal', 'PAYPAL']] as const) {
      const created = await createAccount(db, userId, { provider, currencies: [] });
      const [row] = await flags('a.id = $1', [created.accountId]);
      expect([row!.type, row!.d, row!.l, row!.c]).toEqual([type, ...DEFAULTS[type]!]);
    }
  });

  it('ملاحظات الحساب دُمجت في واحدة: النصوص كاملة بترتيب تاريخها، وملاحظة واحدة لكل حساب', async () => {
    const merged = await db.owner.query<{ body: string }>(
      "SELECT n.body FROM account_notes n JOIN accounts a ON a.id = n.account_id WHERE a.name = 'خصائص قديم BANK'");
    expect(merged.rows).toEqual([{ body: 'الملاحظة الأولى\nبسطرين\nالملاحظة الثانية\nالملاحظة الثالثة' }]);
    const single = await db.owner.query<{ body: string }>(
      "SELECT n.body FROM account_notes n JOIN accounts a ON a.id = n.account_id WHERE a.name = 'محفظة قديمة بوثيقة'");
    expect(single.rows).toEqual([{ body: 'ملاحظة وحيدة' }]);
    const account = await createAccount(db, userId);
    await db.owner.query("INSERT INTO account_notes (account_id, body) VALUES ($1, 'أولى')", [account.accountId]);
    await expect(db.owner.query("INSERT INTO account_notes (account_id, body) VALUES ($1, 'ثانية')", [account.accountId]))
      .rejects.toMatchObject({ code: '23505' });
  });
});
