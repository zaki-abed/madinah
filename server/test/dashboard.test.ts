import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { createAccount, createUser, openTestDb, unique, type TestDb } from './helpers.js';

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
type Capital = { currency: string; name: string; acc: string; plus: string; minus: string; net: string };
type Dash = {
  today: string; vaults: Vault[]; capital: Capital[];
  paypalCapital: { total: string | null; converted: boolean; approx: boolean; totals: { currency: string; total: string }[]; count: number };
  profits: { USDT: string; USD: string };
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
  it('الصافي = أرصدة الحسابات + ما لنا − ما علينا، لكل عملة', async () => {
    const d = await dash();
    expect(d.capital.map((c) => c.currency)).toEqual(['USD', 'ILS', 'EGP', 'EUR', 'JOD', 'USDT']);
    for (const c of d.capital) expect(n(c.net)).toBeCloseTo(n(c.acc) + n(c.plus) - n(c.minus), 2);
  });

  it('دين الزبون «لنا» بعملته، ورصيد المكتب «علينا» أو «لنا» بالدولار', async () => {
    const before = await dash();
    await account('ILS', '700');
    const customer = await call('POST', '/api/customers', {
      name: unique('زبون اللوحة'), phone: '0599000111', openings: [{ currency: 'ILS', amount: '2000', date: before.today }],
    });
    expect(customer.statusCode, customer.body).toBe(201);
    const office = (extra: object) => call('POST', '/api/offices', { name: unique('مكتب اللوحة'), phone: '+970 599 000 222', currency: 'USD', pct: '0', ...extra });
    expect((await office({ opening: '500', side: 'له' })).statusCode).toBe(201);
    expect((await office({ opening: '200', side: 'عليه' })).statusCode).toBe(201);
    const after = await dash();
    expect(diff(cap(after, 'ILS').acc, cap(before, 'ILS').acc)).toBe(700);
    expect(diff(cap(after, 'ILS').plus, cap(before, 'ILS').plus)).toBe(2000);
    expect(diff(cap(after, 'ILS').net, cap(before, 'ILS').net)).toBe(2700);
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
