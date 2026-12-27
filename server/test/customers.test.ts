import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, openTestDb, unique, type TestDb } from './helpers.js';

// الزبائن (المرحلة 4أ): البيانات، الدين الافتتاحي، الإيقاف والحذف، والزبون المسجّل في الحوالة.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف الزبائن' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies, ...(payload ? { payload } : {}) });
const add = async (payload: Record<string, unknown> = {}) => {
  const body = { name: unique('زبون'), phone: '+970 599 000 111', ...payload };
  const response = await call('POST', '/api/customers', body);
  expect(response.statusCode).toBe(201);
  return { id: response.json().id as string, name: body.name as string };
};
const get = async (id: string) => (await call('GET', `/api/customers/${id}`)).json().customer;
const message = (response: { json(): any }) => response.json().error.message as string;
const daysAgo = (days: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short' }).format(new Date(Date.now() - days * 86_400_000));
const transfer = (payload: object) => call('POST', '/api/transfers', payload);

describe('إضافة زبون وتعديله', () => {
  it('الدخول إلزامي', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/customers' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/customers', payload: { name: 'س', phone: '1' } })).statusCode).toBe(401);
  });

  it('الاسم والجوال إلزاميان، والاسم لا يتكرر (برسائل اللوحة وترتيبها)', async () => {
    expect(message(await call('POST', '/api/customers', { name: '  ', phone: '' }))).toBe('اكتب اسم الزبون.');
    expect(message(await call('POST', '/api/customers', { name: 'زبون بلا جوال', phone: ' ' }))).toBe('اكتب رقم الجوال أو الواتساب.');
    const first = await add();
    const again = await call('POST', '/api/customers', { name: `  ${first.name} `, phone: '0590' });
    expect(again.statusCode).toBe(400);
    expect(message(again)).toBe('يوجد زبون بنفس الاسم.');
  });

  it('يُحفظ ببياناته ويظهر في القائمة بلا دين', async () => {
    const name = unique('محمود');
    const { id } = await add({ name: `  ${name}   عيسى `, phone: ' +970 599 123 456 ', work: 'تجارة', address: 'غزة – الرمال', notes: 'ملاحظة' });
    const list = (await call('GET', '/api/customers')).json();
    const row = list.customers.find((c: any) => c.id === id);
    expect(row).toMatchObject({
      name: `${name} عيسى`, phone: '+970 599 123 456', work: 'تجارة', address: 'غزة – الرمال', notes: 'ملاحظة',
      active: true, hasMovements: false, debts: [], legacy: [], hasLegacy: false, lastDate: null, lastNumber: null,
    });
    expect(row.createdAt).toBe(list.today);
  });

  it('التعديل يحفظ البيانات، ولا يقبل اسم زبون آخر', async () => {
    const a = await add();
    const b = await add();
    const taken = await call('PATCH', `/api/customers/${b.id}`, { name: a.name, phone: '1' });
    expect(message(taken)).toBe('يوجد زبون بنفس الاسم.');
    const same = await call('PATCH', `/api/customers/${b.id}`, { name: b.name, phone: '0599 1', work: 'مقاولات', address: '', notes: '' });
    expect(same.statusCode).toBe(200);
    expect(await get(b.id)).toMatchObject({ name: b.name, phone: '0599 1', work: 'مقاولات', address: null, notes: null });
    expect((await call('PATCH', `/api/customers/${crypto.randomUUID()}`, { name: unique('لا أحد'), phone: '1' })).statusCode).toBe(404);
  });

  it('الإضافة والتعديل والحذف في سجل التدقيق', async () => {
    const { id } = await add();
    await call('PATCH', `/api/customers/${id}`, { name: unique('اسم جديد'), phone: '2' });
    await call('DELETE', `/api/customers/${id}`);
    const log = await db.owner.query<{ action: string; user_id: string }>(
      "SELECT action::text AS action, user_id FROM audit_logs WHERE entity = 'customers' AND entity_id = $1 ORDER BY created_at, id",
      [id],
    );
    expect(log.rows.map((r) => r.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);
    expect(log.rows.every((r) => r.user_id === userId)).toBe(true);
  });
});

describe('الدين القديم (القاعدة 48)', () => {
  const legacy = (payload: Record<string, unknown>) => call('POST', '/api/legacy-debts', payload);

  it('يُسجَّل لزبون مسجّل بمبلغه وعملته وتاريخه وملاحظته، ويظهر مستقلاً عن الدين المؤقت', async () => {
    const { id } = await add();
    const first = await legacy({ customerId: id, currency: 'USD', amount: '1,250.50', date: daysAgo(40), note: '  من دفتر المكتب  ' });
    expect(first.statusCode).toBe(201);
    expect(first.json().number).toMatch(/^OD-\d{4}$/);
    // أكثر من دين قديم بالعملة نفسها مسموح
    expect((await legacy({ customerId: id, currency: 'USD', amount: '100', date: daysAgo(3) })).statusCode).toBe(201);
    expect((await legacy({ customerId: id, currency: 'ILS', amount: '2000', date: daysAgo(3) })).statusCode).toBe(201);
    const customer = await get(id);
    expect(customer.debts).toEqual([]);
    expect(customer.hasLegacy).toBe(true);
    expect(customer.legacy).toEqual([
      { currency: 'USD', amount: '1350.5000', oldest: daysAgo(40) },
      { currency: 'ILS', amount: '2000.0000', oldest: daysAgo(3) },
    ]);
    const page = (await call('GET', '/api/debts')).json();
    const mine = page.legacy.filter((d: any) => d.customerId === id);
    expect(mine.map((d: any) => [d.currency, d.amount, d.remaining, d.note])).toEqual([
      ['USD', '1250.5000', '1250.5000', 'من دفتر المكتب'],
      ['USD', '100.0000', '100.0000', null],
      ['ILS', '2000.0000', '2000.0000', null],
    ]);
    expect(page.temporary.some((d: any) => d.customerId === id)).toBe(false);
  });

  it('المبلغ موجب، والتاريخ إلزامي وليس في المستقبل، والعملة دولار أو شيكل أو دينار فقط', async () => {
    const { id } = await add();
    const bad = async (payload: Record<string, unknown>) => {
      const response = await legacy({ customerId: id, currency: 'USD', amount: '10', date: daysAgo(1), ...payload });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      return message(response);
    };
    expect(await bad({ amount: '-5' })).toBe('أدخل مبلغ الدين رقماً موجباً.');
    expect(await bad({ amount: '0' })).toBe('أدخل مبلغ الدين رقماً موجباً.');
    expect(await bad({ date: '' })).toBe('أدخل تاريخ الدين.');
    expect(await bad({ date: daysAgo(-2) })).toBe('تاريخ الدين القديم لا يكون في المستقبل.');
    for (const currency of ['EUR', 'EGP', 'USDT']) expect(await bad({ currency })).toBe('اختر العملة: الدولار أو الشيكل أو الدينار.');
    expect(await bad({ customerId: crypto.randomUUID() })).toBe('اختر الزبون من قائمة الزبائن المسجّلين.');
    const page = (await call('GET', '/api/debts')).json();
    expect(page.legacy.some((d: any) => d.customerId === id)).toBe(false);
  });

  it('الزبون الموقوف لا يُسجَّل عليه دين قديم', async () => {
    const { id } = await add();
    await call('POST', `/api/customers/${id}/active`, { active: false });
    const response = await legacy({ customerId: id, currency: 'USD', amount: '10', date: daysAgo(1) });
    expect(response.statusCode).toBe(422);
    expect(message(response)).toContain('موقوف');
  });

  it('لا يُعدَّل ولا يُحذف: يُلغى بسبب إلزامي ويبقى في السجل', async () => {
    const { id } = await add();
    const debt = (await legacy({ customerId: id, currency: 'JOD', amount: '300', date: daysAgo(5) })).json();
    // التطبيق لا يملك تعديل المبلغ أصلاً، والقاعدة ترفضه حتى من صاحب القاعدة
    await expect(
      withTransaction(db.app, userId, (client) => client.query('UPDATE customer_legacy_debts SET amount = 400 WHERE id = $1', [debt.id])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(db.owner.query('UPDATE customer_legacy_debts SET amount = 400 WHERE id = $1', [debt.id])).rejects.toMatchObject({ code: 'MD035' });
    await expect(db.owner.query('DELETE FROM customer_legacy_debts WHERE id = $1', [debt.id])).rejects.toThrow();
    const noReason = await call('POST', `/api/legacy-debts/${debt.id}/cancel`, { reason: '  ' });
    expect(noReason.statusCode).toBe(400);
    expect(message(noReason)).toBe('سبب الإلغاء إلزامي.');
    expect((await call('POST', `/api/legacy-debts/${debt.id}/cancel`, { reason: 'سُجّل مرتين' })).statusCode).toBe(200);
    expect(message(await call('POST', `/api/legacy-debts/${debt.id}/cancel`, { reason: 'مرة أخرى' }))).toBe('الدين ملغى من قبل.');
    const row = (await call('GET', '/api/debts')).json().legacy.find((d: any) => d.id === debt.id);
    expect(row).toMatchObject({ cancelled: true, reason: 'سُجّل مرتين', remaining: '0.0000' });
    expect((await get(id)).legacy).toEqual([]);
    // الزبون الذي عليه دين قديم (ولو ملغى) لا يُحذف بل يُوقَف
    expect((await call('DELETE', `/api/customers/${id}`)).statusCode).toBe(422);
  });

  it('لا يدخل في دفتر القيود ولا في أي رصيد', async () => {
    const { id } = await add();
    const before = await db.owner.query('SELECT count(*)::int AS n FROM ledger_entries');
    await legacy({ customerId: id, currency: 'USD', amount: '5000', date: daysAgo(5) });
    const after = await db.owner.query('SELECT count(*)::int AS n FROM ledger_entries');
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const balances = await db.app.query('SELECT 1 FROM v_customer_balances WHERE customer_id = $1', [id]);
    expect(balances.rowCount).toBe(0);
  });
});

describe('الزبون المسجّل في الحوالة', () => {
  it('الاسم والجوال من ملف الزبون، وتُربط الحركة به وتظهر في السجل وفي «آخر حركة»', async () => {
    const from = await add({ phone: '+970 599 700 001' });
    const to = await add({ phone: '+970 599 700 002' });
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '1000' });
    const ils = await createAccount(db, userId, { currency: 'ILS', initialBalance: '5000' });
    const saved = await transfer({
      from: { customerId: from.id, name: 'اسم مكتوب يُتجاهل', phone: '000', accountId: usd.id, amount: '200' },
      to: { customerId: to.id, accountId: ils.id, amount: '700' },
    });
    expect(saved.statusCode).toBe(201);
    const op = saved.json();
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
    expect(await balanceOf(db, ils.id)).toBe('4300.0000');

    const row = (await call('GET', '/api/transfers?range=today')).json().rows.find((r: any) => r.id === op.id);
    expect(row.in).toMatchObject({ customerId: from.id, name: from.name, phone: '+970 599 700 001' });
    expect(row.out).toMatchObject({ customerId: to.id, name: to.name, phone: '+970 599 700 002' });

    const customer = await get(from.id);
    expect(customer).toMatchObject({ hasMovements: true, lastNumber: op.number, debts: [] });
  });

  it('طرف مسجّل وطرف عابر في الحوالة نفسها', async () => {
    const customer = await add();
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '500' });
    const saved = await transfer({
      from: { name: 'عابر', accountId: usd.id, amount: '10' },
      to: { customerId: customer.id, accountId: usd.id, amount: '10' },
    });
    expect(saved.statusCode).toBe(201);
    const row = (await call('GET', '/api/transfers?range=today')).json().rows.find((r: any) => r.id === saved.json().id);
    expect(row.in).toMatchObject({ customerId: null, name: 'عابر' });
    expect(row.out).toMatchObject({ customerId: customer.id, name: customer.name });
  });

  it('زبون غير موجود مرفوض', async () => {
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '500' });
    const saved = await transfer({
      from: { customerId: crypto.randomUUID(), accountId: usd.id, amount: '10' },
      to: { name: 'عابر', accountId: usd.id, amount: '10' },
    });
    expect(saved.statusCode).toBe(400);
    expect(message(saved)).toBe('استلمنا من: الزبون غير موجود في قائمة الزبائن.');
    expect(await balanceOf(db, usd.id)).toBe('500.0000');
  });
});

describe('إيقاف الزبون وحذفه', () => {
  it('زبون بلا حركات يُحذف', async () => {
    const { id } = await add();
    expect((await call('DELETE', `/api/customers/${id}`)).statusCode).toBe(204);
    expect((await call('GET', `/api/customers/${id}`)).statusCode).toBe(404);
    expect((await call('DELETE', `/api/customers/${id}`)).statusCode).toBe(404);
  });

  it('زبون عليه حركة لا يُحذف (حتى لو أُلغيت)، من الواجهة ومن القاعدة مباشرة', async () => {
    const customer = await add();
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '500' });
    const saved = await transfer({
      from: { customerId: customer.id, accountId: usd.id, amount: '10' },
      to: { name: 'عابر', accountId: usd.id, amount: '10' },
    });
    expect(saved.statusCode).toBe(201);
    const refused = await call('DELETE', `/api/customers/${customer.id}`);
    expect(refused.statusCode).toBe(422);
    expect(message(refused)).toBe('لا يمكن حذف زبون عليه حركات. يمكن إيقافه بدلاً من الحذف.');

    await call('POST', `/api/transfers/${saved.json().id}/cancel`, { reason: 'اختبار' });
    expect((await call('DELETE', `/api/customers/${customer.id}`)).statusCode).toBe(422);
    await expect(
      withTransaction(db.app, userId, (client) => client.query('DELETE FROM customers WHERE id = $1', [customer.id])),
    ).rejects.toMatchObject({ code: 'MD024' });
    expect((await get(customer.id)).name).toBe(customer.name);
  });

  it('الزبون الموقوف لا تُسجَّل عليه حركة جديدة، ويعود بعد التفعيل', async () => {
    const customer = await add();
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '500' });
    const payload = {
      from: { name: 'عابر', accountId: usd.id, amount: '10' },
      to: { customerId: customer.id, accountId: usd.id, amount: '10' },
    };
    expect((await call('POST', `/api/customers/${customer.id}/active`, { active: false })).statusCode).toBe(200);
    expect((await get(customer.id)).active).toBe(false);

    const refused = await transfer(payload);
    expect(refused.statusCode).toBe(400);
    expect(message(refused)).toBe(`سلّمنا إلى: الزبون «${customer.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
    expect(await balanceOf(db, usd.id)).toBe('500.0000');

    // القاعدة نفسها ترفضه لو تجاوز أحد الواجهة
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, customer_id)
           VALUES ($1, 'IN', 5, 'USD', 'x', $2, $3)`,
          [group.rows[0]!.id, usd.id, customer.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD024', message: `الزبون «${customer.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.` });

    await call('POST', `/api/customers/${customer.id}/active`, { active: true });
    expect((await transfer(payload)).statusCode).toBe(201);
  });

  it('النقل الداخلي لا يُربط بزبون', async () => {
    const customer = await add();
    const a = await createAccount(db, userId, { currency: 'USD', initialBalance: '500' });
    const b = await createAccount(db, userId, { currency: 'USD', initialBalance: '0' });
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('INTERNAL_TRANSFER') RETURNING id");
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, source_account_currency_id, destination_account_currency_id, customer_id)
           VALUES ($1, 'INTERNAL', 5, 'USD', $2, $3, $4)`,
          [group.rows[0]!.id, a.id, b.id, customer.id],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
