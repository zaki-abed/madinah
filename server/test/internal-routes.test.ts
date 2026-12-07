import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, openTestDb, unique, type TestAccount, type TestDb } from './helpers.js';

// قيود النقل الداخلي وعملات الجهات (قرار 01/12/2026، migration 0017).

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف المسارات' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

/** عملة النقل في كل جهة. */
const CURRENCY: Record<string, string> = {
  'بنك فلسطين': 'ILS', PalPay: 'ILS', 'JAWWAL Pay': 'ILS', Maalchat: 'ILS', 'البنك العربي': 'ILS',
  Binance: 'USDT', Bybit: 'USDT', Kraken: 'USDT', 'Cash Plus': 'USDT',
  InstaPay: 'EGP', 'Vodafone Cash': 'EGP', PayPal: 'USD',
};
const account = (provider: string, currency = CURRENCY[provider]!, initialBalance = '1000') =>
  createAccount(db, userId, { provider, currency, initialBalance });
const move = (source: TestAccount, destination: TestAccount) =>
  app.inject({ method: 'POST', url: '/api/internal-transfers', cookies, payload: { sourceId: source.id, destinationId: destination.id, amount: '100' } });
/** نقل مباشر في القاعدة، كأن أحداً تجاوز الواجهة والخادم. */
const moveInDb = (source: TestAccount, destination: TestAccount, currency: string) =>
  withTransaction(db.app, userId, async (client) => {
    const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('INTERNAL_TRANSFER') RETURNING id");
    await client.query(
      `INSERT INTO transfers (group_id, type, amount, currency, source_account_currency_id, destination_account_currency_id)
       VALUES ($1, 'INTERNAL', 100, $2, $3, $4)`,
      [group.rows[0]!.id, currency, source.id, destination.id],
    );
  });

async function allowed(from: string, to: string) {
  const [source, destination] = [await account(from), await account(to)];
  const response = await move(source, destination);
  expect(response.statusCode, `${from} ← ${to}: ${response.body}`).toBe(201);
  expect(await balanceOf(db, source.id)).toBe('900.0000');
  expect(await balanceOf(db, destination.id)).toBe('1100.0000');
}
async function refused(from: string, to: string, currency = CURRENCY[from]!) {
  const [source, destination] = [await account(from, currency), await account(to, currency)];
  const text = `النقل الداخلي من «${from}» إلى «${to}» غير مسموح.`;
  const response = await move(source, destination);
  expect(response.statusCode, `${from} ← ${to}`).toBe(400);
  expect(response.json().error.errors).toEqual([text]);
  await expect(moveInDb(source, destination, currency)).rejects.toMatchObject({ code: 'MD026', message: text });
  expect(await balanceOf(db, source.id)).toBe('1000.0000');
  expect(await balanceOf(db, destination.id)).toBe('1000.0000');
}

describe('عملات الجهات', () => {
  it('كل جهة بعملاتها، وCash Plus من منصات USDT', async () => {
    const rows = await db.app.query<{ name: string; type: string; template: string; currencies: string[] }>(
      "SELECT name, type::text AS type, template, currencies FROM providers WHERE name IN ('بنك فلسطين', 'PalPay', 'JAWWAL Pay', 'Maalchat', 'Cash Plus')",
    );
    const by = Object.fromEntries(rows.rows.map((r) => [r.name, r]));
    expect(by['بنك فلسطين']!.currencies).toEqual(['ILS', 'USD', 'JOD']);
    expect(by.PalPay!.currencies).toEqual(['ILS', 'USD', 'JOD']);
    expect(by.Maalchat!.currencies).toEqual(['ILS', 'USD', 'JOD']);
    expect(by['JAWWAL Pay']!.currencies).toEqual(['ILS']);
    expect(by['Cash Plus']).toMatchObject({ type: 'USDT_PLATFORM', template: 'crypto', currencies: ['USDT'] });
  });

  it('المحافظ الفلسطينية تقبل الدينار، وJAWWAL Pay بالشيكل فقط، وCash Plus بـ USDT فقط', async () => {
    await account('PalPay', 'JOD');
    await account('Maalchat', 'JOD');
    await expect(account('JAWWAL Pay', 'USD')).rejects.toMatchObject({ code: 'MD006' });
    await expect(account('JAWWAL Pay', 'JOD')).rejects.toMatchObject({ code: 'MD006' });
    await expect(account('Cash Plus', 'USD')).rejects.toMatchObject({ code: 'MD006' });
    await account('Cash Plus', 'USDT');
  });

  it('رصيد Cash Plus يدخل خزنة USDT', async () => {
    const before = await db.app.query<{ total: string }>("SELECT COALESCE(sum(balance), 0)::text AS total FROM v_account_currency_balances WHERE currency = 'USDT'");
    await account('Cash Plus', 'USDT', '250');
    const after = await db.app.query<{ total: string }>("SELECT COALESCE(sum(balance), 0)::text AS total FROM v_account_currency_balances WHERE currency = 'USDT'");
    expect(Number(after.rows[0]!.total) - Number(before.rows[0]!.total)).toBe(250);
  });
});

describe('مسارات النقل الداخلي', () => {
  it('1. بين حسابين من نفس الجهة: مسموح', async () => {
    for (const provider of ['بنك فلسطين', 'JAWWAL Pay', 'Binance', 'Cash Plus', 'Vodafone Cash', 'InstaPay', 'البنك العربي']) {
      await allowed(provider, provider);
    }
  });

  it('2. المحافظ المصرية: من InstaPay إلى Vodafone Cash فقط', async () => {
    await allowed('InstaPay', 'Vodafone Cash');
    await refused('Vodafone Cash', 'InstaPay');
  });

  it('3. بنك فلسطين و PalPay و JAWWAL Pay و Maalchat: بين بعضها بالاتجاهين', async () => {
    const group = ['بنك فلسطين', 'PalPay', 'JAWWAL Pay', 'Maalchat'];
    for (const from of group) for (const to of group) if (from !== to) await allowed(from, to);
  });

  it('4. Binance و Bybit و Kraken و Cash Plus: بين بعضها بالاتجاهين', async () => {
    const group = ['Binance', 'Bybit', 'Kraken', 'Cash Plus'];
    for (const from of group) for (const to of group) if (from !== to) await allowed(from, to);
  });

  it('5. PayPal: لا نقل داخلي منه ولا إليه، حتى بين حسابيه', async () => {
    await refused('PayPal', 'PayPal');
    await refused('PayPal', 'بنك فلسطين', 'USD');
    await refused('بنك فلسطين', 'PayPal', 'USD');
  });

  it('5. PayPal: لا مسار بين حساباته ولا مع غير تطبيقات البطاقات', async () => {
    const rows = await db.app.query(
      `SELECT 1 FROM internal_transfer_routes r
       JOIN providers f ON f.id = r.from_provider_id JOIN providers t ON t.id = r.to_provider_id
       WHERE 'PAYPAL' IN (f.type, t.type) AND 'CARD_APP' NOT IN (f.type, t.type)`,
    );
    expect(rows.rowCount).toBe(0);
  });

  it('5ب. تطبيقات البطاقات (القرار 31): نقل داخلي مع كل جهة بالاتجاهين، وبينها وداخلها، وبنفس العملة', async () => {
    CURRENCY.KAST = 'USDT';
    CURRENCY.nsave = 'USDT';
    await allowed('Binance', 'KAST');
    await allowed('KAST', 'Binance');
    await allowed('KAST', 'nsave');
    await allowed('KAST', 'KAST');
    // PayPal ← تطبيق البطاقات بالدولار، والعكس
    const [paypal, kast] = [await account('PayPal', 'USD'), await account('KAST', 'USD')];
    expect((await move(paypal, kast)).statusCode).toBe(201);
    expect((await move(kast, paypal)).statusCode).toBe(201);
    // عملة مختلفة مرفوضة كما في أي نقل داخلي
    const [usd, usdt] = [await account('KAST', 'USD'), await account('KAST', 'USDT')];
    expect((await move(usd, usdt)).statusCode).toBe(400);
  });

  it('6. أي مسار آخر ممنوع', async () => {
    await refused('بنك فلسطين', 'البنك العربي');
    await refused('البنك العربي', 'بنك فلسطين');
    // جهة جديدة بعملة مشتركة مع مجموعة أخرى
    const name = unique('منصة');
    await app.inject({ method: 'POST', url: '/api/providers', cookies, payload: { name, type: 'USDT_PLATFORM', currencies: ['USDT'] } });
    CURRENCY[name] = 'USDT';
    await refused(name, 'Binance');
    await refused('Binance', name);
  });

  it('الجهة الجديدة تأخذ مسار «داخل الجهة نفسها» ومسارات تطبيقات البطاقات تلقائياً', async () => {
    const bankName = unique('بنك');
    await app.inject({ method: 'POST', url: '/api/providers', cookies, payload: { name: bankName, type: 'BANK', currencies: ['ILS'] } });
    CURRENCY[bankName] = 'ILS';
    await allowed(bankName, bankName);

    const cardName = unique('بطاقات');
    await app.inject({ method: 'POST', url: '/api/providers', cookies, payload: { name: cardName, type: 'CARD_APP', currencies: ['USD', 'USDT'] } });
    CURRENCY[cardName] = 'USDT';
    await allowed(cardName, cardName);
    await allowed(cardName, 'Bybit');
    await allowed('Bybit', cardName);
    // والجهة الجديدة من نوع آخر تأخذ مسارها مع تطبيقات البطاقات
    const platform = unique('منصة');
    await app.inject({ method: 'POST', url: '/api/providers', cookies, payload: { name: platform, type: 'USDT_PLATFORM', currencies: ['USDT'] } });
    CURRENCY[platform] = 'USDT';
    await allowed(platform, 'KAST');
    await allowed('nsave', platform);
  });

  it('التطبيق يقرأ المسارات ولا يعدّلها', async () => {
    await expect(db.app.query('DELETE FROM internal_transfer_routes')).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.app.query('INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id) SELECT id, id FROM providers LIMIT 1'),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('الشاشة تستلم المسارات وجهة كل حساب', async () => {
    const source = await account('InstaPay');
    const data = (await app.inject({ method: 'GET', url: '/api/transfer-accounts', cookies })).json();
    const mine = data.accounts.find((a: any) => a.id === source.id);
    const vodafone = (await db.app.query<{ id: string }>("SELECT id FROM providers WHERE name = 'Vodafone Cash'")).rows[0]!.id;
    expect(data.routes).toContainEqual({ from: mine.providerId, to: vodafone });
    expect(data.routes).not.toContainEqual({ from: vodafone, to: mine.providerId });
    expect(data.routes).toContainEqual({ from: mine.providerId, to: mine.providerId });
  });

  it('بلا وجهة: رسالة «لا يوجد حساب يمكن النقل إليه من هذا الحساب.»', async () => {
    const source = await account('بنك فلسطين');
    const response = await app.inject({ method: 'POST', url: '/api/internal-transfers', cookies, payload: { sourceId: source.id, amount: '10' } });
    expect(response.json().error.errors).toEqual(['لا يوجد حساب يمكن النقل إليه من هذا الحساب.']);
  });
});
