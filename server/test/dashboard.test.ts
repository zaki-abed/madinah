import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { createAccount, createUser, legacyDebt, openTestDb, tempDebt, unique, type TestDb } from './helpers.js';

// لوحة التحكم (المرحلة A6): قراءة فقط. الخزائن ودخل وخرج الشهر، صافي رأس المال لكل عملة،
// PayPal سطر مستقل تقريبي بالدولار، وأرباح الشهر من خانة «الربح» في الحوالات.
// قاعدة الاختبار مشتركة مع بقية الملفات (وتعمل بالتتابع)، فكل اختبار يقيس الفرق قبل العملية وبعدها.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف اللوحة' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

type Vault = {
  key: string; name: string; code: string; total: string | null; converted: boolean; approx: boolean;
  accounts: { provider: string; name: string; balance: string | null }[];
  month: { in: string | null; out: string | null; approx: boolean };
};
type Capital = { currency: string; name: string; acc: string; cards: string; plus: string; minus: string; net: string };
type Dash = {
  today: string; vaults: Vault[]; capital: Capital[];
  paypalCapital: { total: string | null; converted: boolean; approx: boolean; totals: { currency: string; total: string }[]; count: number };
  profits: { USDT: string; USD: string };
  tempDebts: { customerId: string; currency: string; remaining: string; days: number }[];
};
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
const dash = async () => (await call('GET', '/api/dashboard')).json() as Dash;
const vault = (d: Dash, key: string) => d.vaults.find((v) => v.key === key)!;
const cap = (d: Dash, currency: string) => d.capital.find((c) => c.currency === currency)!;
const n = (value: string | null) => Number(value ?? 'NaN');
const diff = (after: string | null, before: string | null) => Math.round((n(after) - n(before)) * 100) / 100;
const account = (currency: string, initialBalance: string, provider = 'بنك فلسطين') =>
  createAccount(db, userId, { provider, currency, initialBalance });
const transfer = async (payload: unknown) => {
  const response = await call('POST', '/api/transfers', payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id as string;
};
const walk = { name: 'زبون عابر' };

describe('لوحة التحكم: الخزائن', () => {
  it('ترتيب الخزائن كما في اللوحة، وكل حساب يظهر في خزنة عملته', async () => {
    const before = await dash();
    expect(before.vaults.map((v) => v.key)).toEqual(['USDT', 'ILS', 'USD', 'JOD', 'EGP', 'EUR', 'PAYPAL']);
    expect(vault(before, 'ILS').name).toBe('خزنة الشيكل');
    await account('JOD', '1234.5');
    const after = await dash();
    expect(diff(vault(after, 'JOD').total, vault(before, 'JOD').total)).toBe(1234.5);
    expect(vault(after, 'JOD').accounts.filter((x) => x.provider === 'بنك فلسطين' && x.balance === '1234.5000')).not.toHaveLength(0);
    expect(vault(after, 'JOD').accounts).toHaveLength(vault(before, 'JOD').accounts.length + 1);
    // الرصيد الافتتاحي ليس حركة: لا يدخل في دخل الشهر
    expect(diff(vault(after, 'JOD').month.in, vault(before, 'JOD').month.in)).toBe(0);
  });

  it('دخل وخرج الشهر من الحوالات، والإلغاء يعكسهما', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const before = await dash();
    const id = await transfer({ from: { ...walk, accountId: usd.id, amount: '300' }, to: { ...walk, accountId: ils.id, amount: '1100' } });
    const after = await dash();
    expect(diff(vault(after, 'USD').month.in, vault(before, 'USD').month.in)).toBe(300);
    expect(diff(vault(after, 'USD').month.out, vault(before, 'USD').month.out)).toBe(0);
    expect(diff(vault(after, 'ILS').month.out, vault(before, 'ILS').month.out)).toBe(-1100);
    expect(diff(vault(after, 'ILS').month.in, vault(before, 'ILS').month.in)).toBe(0);
    expect(diff(vault(after, 'USD').total, vault(before, 'USD').total)).toBe(300);
    expect((await call('POST', `/api/transfers/${id}/cancel`, { reason: 'اختبار' })).statusCode).toBe(200);
    const undone = await dash();
    expect(diff(vault(undone, 'USD').month.in, vault(before, 'USD').month.in)).toBe(0);
    expect(diff(vault(undone, 'ILS').month.out, vault(before, 'ILS').month.out)).toBe(0);
  });

  it('النقل الداخلي يبقى داخل الخزنة: لا دخل ولا خرج إلا الخصم', async () => {
    const source = await account('USD', '2500', 'Maalchat');
    const destination = await account('USD', '0');
    const before = await dash();
    const response = await call('POST', '/api/internal-transfers', { sourceId: source.id, destinationId: destination.id, amount: '1000', discount: '20' });
    expect(response.statusCode, response.body).toBe(201);
    const after = await dash();
    expect(diff(vault(after, 'USD').month.in, vault(before, 'USD').month.in)).toBe(0);
    expect(diff(vault(after, 'USD').month.out, vault(before, 'USD').month.out)).toBe(-20);
    expect(diff(vault(after, 'USD').total, vault(before, 'USD').total)).toBe(-20);
  });

  it('حركة بتاريخ الشهر الماضي لا تدخل في دخل الشهر', async () => {
    const usd = await account('USD', '0');
    const jod = await account('JOD', '900');
    await db.owner.query("UPDATE account_currencies SET opening_date = opening_date - 90 WHERE id = ANY ($1)", [[usd.id, jod.id]]);
    const old = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
      .format(new Date(Date.now() - 40 * 86_400_000)).replace(' ', 'T');
    const before = await dash();
    await transfer({ at: old, from: { ...walk, accountId: usd.id, amount: '70' }, to: { ...walk, accountId: jod.id, amount: '60' } });
    const after = await dash();
    expect(diff(vault(after, 'USD').month.in, vault(before, 'USD').month.in)).toBe(0);
    expect(diff(vault(after, 'JOD').month.out, vault(before, 'JOD').month.out)).toBe(0);
    // لكنها تدخل في الرصيد
    expect(diff(vault(after, 'USD').total, vault(before, 'USD').total)).toBe(70);
  });
});

describe('لوحة التحكم: صافي رأس المال', () => {
  it('الصافي = أرصدة الحسابات + أرصدة تطبيقات البطاقات + ما لنا − ما علينا، لكل عملة', async () => {
    const d = await dash();
    expect(d.capital.map((c) => c.currency)).toEqual(['USD', 'ILS', 'EGP', 'EUR', 'JOD', 'USDT']);
    for (const c of d.capital) expect(n(c.net)).toBeCloseTo(n(c.acc) + n(c.cards) + n(c.plus) - n(c.minus), 2);
  });

  it('الدين المؤقت «لنا» بعملته والدين القديم خارج رأس المال، ورصيد المكتب «علينا» أو «لنا» بالدولار', async () => {
    const before = await dash();
    await account('ILS', '700');
    const customer = await call('POST', '/api/customers', { name: unique('زبون اللوحة'), phone: '0599000111' });
    expect(customer.statusCode, customer.body).toBe(201);
    // حوالة «لم نستلم شيئاً» بـ 2000 شيكل: تخرج من حساب وتصير ديناً مؤقتاً، فرأس المال لا يتغير بها
    await tempDebt(db, userId, customer.json().id, 'ILS', '2000', 3);
    await legacyDebt(db, userId, customer.json().id, 'ILS', '9000');
    const office = (extra: object) => call('POST', '/api/offices', { name: unique('مكتب اللوحة'), phone: '+970 599 000 222', currency: 'USD', pct: '0', ...extra });
    expect((await office({ opening: '500', side: 'له' })).statusCode).toBe(201);
    expect((await office({ opening: '200', side: 'عليه' })).statusCode).toBe(201);
    const after = await dash();
    expect(diff(cap(after, 'ILS').acc, cap(before, 'ILS').acc)).toBe(700);
    expect(diff(cap(after, 'ILS').plus, cap(before, 'ILS').plus)).toBe(2000);
    expect(diff(cap(after, 'ILS').net, cap(before, 'ILS').net)).toBe(2700);
    // تذكير المطالبة: الديون المؤقتة فقط، الأقدم أولاً
    const mine = after.tempDebts.filter((d) => d.customerId === customer.json().id);
    expect(mine.map((d) => [d.currency, d.remaining, d.days])).toEqual([['ILS', '2000.0000', 3]]);
    expect(diff(cap(after, 'USD').minus, cap(before, 'USD').minus)).toBe(500);
    expect(diff(cap(after, 'USD').plus, cap(before, 'USD').plus)).toBe(200);
    expect(diff(cap(after, 'USD').net, cap(before, 'USD').net)).toBe(-300);
  });

  it('الحساب المجمّد أو المقيّد يبقى محسوباً', async () => {
    const a = await account('EGP', '40000', 'Vodafone Cash');
    const before = await dash();
    await db.app.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [a.accountId]);
    const after = await dash();
    expect(diff(cap(after, 'EGP').acc, cap(before, 'EGP').acc)).toBe(0);
    expect(diff(vault(after, 'EGP').total, vault(before, 'EGP').total)).toBe(0);
  });

  it('PayPal سطر مستقل تقريبي بالدولار، ويوروه لا يدخل رأس مال اليورو', async () => {
    // سعر مؤقت لليورو بدور المالك، يُزال في النهاية حتى لا يمسّ بقية الملفات
    await db.owner.query("INSERT INTO exchange_rates (currency, rate_date, usd_rate, source) VALUES ('EUR', '2098-01-01', 1.1, 'test')");
    try {
      const before = await dash();
      await createAccount(db, userId, { provider: 'PayPal', currencies: [['EUR', '100'], ['USD', '50']] });
      const after = await dash();
      expect(after.paypalCapital).toMatchObject({ converted: true, approx: true });
      expect(diff(after.paypalCapital.total, before.paypalCapital.total)).toBe(160);
      expect(after.paypalCapital.count).toBe(before.paypalCapital.count + 1);
      expect(diff(cap(after, 'EUR').acc, cap(before, 'EUR').acc)).toBe(0);
      expect(diff(cap(after, 'USD').acc, cap(before, 'USD').acc)).toBe(0);
      expect(diff(vault(after, 'EUR').total, vault(before, 'EUR').total)).toBe(0);
      expect(diff(vault(after, 'PAYPAL').total, vault(before, 'PAYPAL').total)).toBe(160);
      expect(vault(after, 'PAYPAL').approx).toBe(true);
      // كل حساب PayPal يحمل علامته: الحساب الذي فيه يورو تقريبي، وحساب الدولار وحده ليس تقريبياً
      await createAccount(db, userId, { provider: 'PayPal', currencies: [['USD', '25']] });
      const rows = vault(await dash(), 'PAYPAL').accounts as { balance: string | null; approx?: boolean }[];
      expect(rows.some((r) => r.approx === true && Number(r.balance) === 160)).toBe(true);
      expect(rows.some((r) => r.approx === false && Number(r.balance) === 25)).toBe(true);
    } finally {
      await db.owner.query("DELETE FROM exchange_rates WHERE currency = 'EUR' AND rate_date = '2098-01-01'");
    }
  });
});

describe('لوحة التحكم: أرباح الشهر', () => {
  it('مجموع خانة «الربح» في حوالات الشهر السارية، USDT ودولار منفصلين', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const usdt = await account('USDT', '1000', 'Binance');
    const before = await dash();
    const plain = await transfer({ from: { ...walk, accountId: usd.id, amount: '100' }, to: { ...walk, accountId: ils.id, amount: '350' }, profit: '12.5' });
    await transfer({ from: { ...walk, accountId: usdt.id, amount: '500' }, to: { ...walk, accountId: usd.id, amount: '480' }, profit: '20' });
    await transfer({ from: { ...walk, accountId: usd.id, amount: '10' }, to: { ...walk, accountId: ils.id, amount: '35' } });
    const after = await dash();
    expect(diff(after.profits.USD, before.profits.USD)).toBe(12.5);
    expect(diff(after.profits.USDT, before.profits.USDT)).toBe(20);
    // الربح للمعلومة: لا يدخل في أي رصيد ولا في رأس المال
    expect(diff(cap(after, 'USD').acc, cap(before, 'USD').acc)).toBe(100 - 480 + 10);
    // الحوالة الملغاة لا يُحسب ربحها
    expect((await call('POST', `/api/transfers/${plain}/cancel`, { reason: 'اختبار' })).statusCode).toBe(200);
    expect(diff((await dash()).profits.USD, before.profits.USD)).toBe(0);
  });

  it('ربح حوالة بتاريخ الشهر الماضي لا يدخل في أرباح هذا الشهر', async () => {
    const usd = await account('USD', '0');
    const ils = await account('ILS', '900');
    await db.owner.query("UPDATE account_currencies SET opening_date = opening_date - 90 WHERE id = ANY ($1)", [[usd.id, ils.id]]);
    const old = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
      .format(new Date(Date.now() - 40 * 86_400_000)).replace(' ', 'T');
    const before = await dash();
    await transfer({ at: old, from: { ...walk, accountId: usd.id, amount: '70' }, to: { ...walk, accountId: ils.id, amount: '60' }, profit: '9' });
    expect(diff((await dash()).profits.USD, before.profits.USD)).toBe(0);
  });
});

describe('لوحة التحكم: عام', () => {
  it('قراءة فقط، ولا دخول بلا جلسة', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/dashboard' })).statusCode).toBe(401);
    const count = async () => (await db.owner.query<{ n: number }>('SELECT (SELECT count(*) FROM ledger_entries)::int + (SELECT count(*) FROM audit_logs WHERE action <> \'LOGIN\')::int AS n')).rows[0]!.n;
    const before = await count();
    await dash();
    await dash();
    expect(await count()).toBe(before);
  });
});

// القرار 31 (05/12/2026): تطبيقات البطاقات حلقة وصل. أرصدتها خارج كل الخزائن، وداخل صافي رأس المال بسطر مستقل،
// والحركة الوحيدة عليها النقل الداخلي.
describe('تطبيقات البطاقات: خارج الخزائن وداخل رأس المال', () => {
  const capOf = cap;
  const internal = async (sourceId: string, destinationId: string, amount: string) => {
    const response = await call('POST', '/api/internal-transfers', { sourceId, destinationId, amount });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().id as string;
  };
  const listVault = async (key: string) =>
    ((await call('GET', '/api/accounts')).json().vaults as { key: string; total: string }[]).find((v) => v.key === key);

  it('الرصيد الافتتاحي لتطبيق البطاقات لا يدخل أي خزنة، ويدخل رأس المال بسطره المستقل', async () => {
    const before = await dash();
    const listBefore = await listVault('USDT');
    const kast = await account('USDT', '700', 'KAST');
    const after = await dash();
    expect(diff(vault(after, 'USDT').total, vault(before, 'USDT').total)).toBe(0);
    expect(vault(after, 'USDT').accounts.some((a) => a.provider === 'KAST')).toBe(false);
    expect(after.vaults.map((v) => v.key)).toEqual(['USDT', 'ILS', 'USD', 'JOD', 'EGP', 'EUR', 'PAYPAL']);
    expect(diff((await listVault('USDT'))?.total ?? '0', listBefore?.total ?? '0')).toBe(0);
    expect((await call('GET', '/api/vaults/CARD_APP')).statusCode).toBe(404);
    // رأس المال: «أرصدة الحسابات» كما هي، والسطر المستقل والصافي يزيدان 700
    expect(diff(capOf(after, 'USDT').acc, capOf(before, 'USDT').acc)).toBe(0);
    expect(diff(capOf(after, 'USDT').cards, capOf(before, 'USDT').cards)).toBe(700);
    expect(diff(capOf(after, 'USDT').net, capOf(before, 'USDT').net)).toBe(700);
    // شريط «موزّع على المنصات» في صندوق USDT لا يعدّه
    const fund = (await call('GET', '/api/funds/usdt')).json();
    expect(JSON.stringify(fund)).not.toContain(kast.accountId);
  });

  it('الشحن من منصة ينقص خزنة USDT ولا ينقص صافي رأس المال، والسحب يعيده', async () => {
    const binance = await account('USDT', '1000', 'Binance');
    const kast = await account('USDT', '0', 'KAST');
    const before = await dash();
    const id = await internal(binance.id, kast.id, '400');
    const charged = await dash();
    expect(diff(vault(charged, 'USDT').total, vault(before, 'USDT').total)).toBe(-400);
    expect(diff(capOf(charged, 'USDT').acc, capOf(before, 'USDT').acc)).toBe(-400);
    expect(diff(capOf(charged, 'USDT').cards, capOf(before, 'USDT').cards)).toBe(400);
    expect(diff(capOf(charged, 'USDT').net, capOf(before, 'USDT').net)).toBe(0);
    // لا ربح على تطبيقات البطاقات
    expect(charged.profits).toEqual(before.profits);
    // السحب يعيد المبلغ للخزنة، والإلغاء يعكس الأثر كأي نقل داخلي
    await internal(kast.id, binance.id, '150');
    const back = await dash();
    expect(diff(vault(back, 'USDT').total, vault(before, 'USDT').total)).toBe(-250);
    expect(diff(capOf(back, 'USDT').net, capOf(before, 'USDT').net)).toBe(0);
    // إلغاء الشحن بعد سحب جزء منه يجعل رصيد التطبيق سالباً: مرفوض كأي حساب (MD023)
    expect((await call('POST', `/api/transfers/${id}/cancel`, { reason: 'خطأ في الشحن' })).statusCode).toBe(422);
  });

  it('لا حوالة ولا مصروف على حساب تطبيق بطاقات: القاعدة ترفض عند الإضافة وعند التعديل', async () => {
    const kast = await account('USDT', '500', 'KAST');
    const platform = await account('USDT', '500', 'Binance');
    for (const payload of [
      { from: { ...walk, accountId: kast.id, amount: '100' }, to: { ...walk, accountId: platform.id, amount: '100' } },
      { from: { ...walk, accountId: platform.id, amount: '100' }, to: { ...walk, accountId: kast.id, amount: '100' } },
    ]) {
      const response = await call('POST', '/api/transfers', payload);
      expect(response.statusCode).toBe(422);
      expect(response.json().error.message).toBe('حسابات تطبيقات البطاقات يُسجَّل عليها النقل الداخلي فقط، لا الحوالات.');
    }
    await expect(
      db.owner.query(
        `INSERT INTO expenses (expense_date, category_id, type_id, account_currency_id, amount)
         SELECT current_date, t.category_id, t.id, $1, 10 FROM expense_types t LIMIT 1`,
        [kast.id],
      ),
    ).rejects.toMatchObject({ code: 'MD034', message: 'حسابات تطبيقات البطاقات يُسجَّل عليها النقل الداخلي فقط، لا المصاريف.' });
    // ولا تظهر في قائمة حسابات المصاريف
    const expenseAccounts = (await call('GET', '/api/expenses')).json().accounts as { id: string }[];
    expect(expenseAccounts.some((a) => a.id === kast.id)).toBe(false);
    expect(expenseAccounts.some((a) => a.id === platform.id)).toBe(true);

    // التعديل: حوالة ومصروف موجودان لا يُغيَّر حسابهما إلى حساب تطبيق بطاقات (حتى بدور المالك)
    await transfer({ from: { ...walk, accountId: platform.id, amount: '20' }, to: { ...walk, accountId: platform.id, amount: '20' } });
    await expect(
      db.owner.query(
        `UPDATE transfers SET destination_account_currency_id = $2
         WHERE id = (SELECT id FROM transfers WHERE destination_account_currency_id = $1 AND type = 'IN' ORDER BY created_at DESC LIMIT 1)`,
        [platform.id, kast.id],
      ),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^MD0(03|34)$/) });
    await db.owner.query('ALTER TABLE transfers DISABLE TRIGGER USER');
    await db.owner.query('ALTER TABLE transfers ENABLE TRIGGER transfers_card_app_internal_only');
    try {
      // بلا قاعدة «لا تعديل بعد الحفظ»: المنع الخاص بتطبيقات البطاقات يرفض وحده
      await expect(
        db.owner.query(
          `UPDATE transfers SET destination_account_currency_id = $2
           WHERE id = (SELECT id FROM transfers WHERE destination_account_currency_id = $1 AND type = 'IN' ORDER BY created_at DESC LIMIT 1)`,
          [platform.id, kast.id],
        ),
      ).rejects.toMatchObject({ code: 'MD034' });
    } finally {
      await db.owner.query('ALTER TABLE transfers ENABLE TRIGGER USER');
    }
    const expense = await call('POST', '/api/expenses', await (async () => {
      const lists = (await call('GET', '/api/expenses')).json();
      const category = lists.categories.find((c: any) => c.types.length && !c.bonus);
      return { date: (await dash()).today, categoryId: category.id, typeId: category.types[0].id, accountCurrencyId: platform.id, amount: '5' };
    })());
    if (expense.statusCode === 201) {
      await db.owner.query('ALTER TABLE expenses DISABLE TRIGGER USER');
      await db.owner.query('ALTER TABLE expenses ENABLE TRIGGER expenses_card_app_refused');
      try {
        await expect(db.owner.query('UPDATE expenses SET account_currency_id = $2 WHERE id = $1', [expense.json().id, kast.id])).rejects.toMatchObject({ code: 'MD034' });
      } finally {
        await db.owner.query('ALTER TABLE expenses ENABLE TRIGGER USER');
      }
    }
    expect(expense.statusCode, expense.body).toBe(201);
  });
});
