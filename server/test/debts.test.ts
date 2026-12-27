import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, legacyDebt, openTestDb, tempDebt, unique, type TestDb } from './helpers.js';

// المرحلة 4ب: الدين من الحوالة وسداده (قرار 02/12/2026: الدين بعملة ما سلّمناه).

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف الديون' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const account = (currency: string, initialBalance: string, provider = 'بنك فلسطين') =>
  createAccount(db, userId, { provider, currency, initialBalance });
/** حساب رصيده الافتتاحي بتاريخ قديم، للعمليات بتاريخ سابق. */
async function oldAccount(currency: string, initialBalance: string) {
  const created = await account(currency, '0');
  await db.owner.query("UPDATE account_currencies SET initial_balance = $2, opening_date = current_date - 90 WHERE id = $1", [created.id, initialBalance]);
  return created;
}
const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/transfers', cookies, payload: payload as object });
const cancel = (id: string, reason = 'خطأ في الإدخال') =>
  app.inject({ method: 'POST', url: `/api/transfers/${id}/cancel`, cookies, payload: { reason } });
const jerusalem = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(Date.now() - daysAgo * 86_400_000))
    .replace(' ', 'T');
const day = (daysAgo: number) => jerusalem(daysAgo).slice(0, 10);

/** زبون جديد، ومعه دين مؤقت سابق (من حوالة) لكل [العملة، المبلغ، قبل كم يوم]. */
async function customer(temp: [currency: string, amount: string, daysAgo: number][] = []) {
  const name = unique('زبون دين');
  const response = await app.inject({ method: 'POST', url: '/api/customers', cookies, payload: { name, phone: '0599111222' } });
  expect(response.statusCode).toBe(201);
  const id = response.json().id as string;
  for (const [currency, amount, daysAgo] of temp) await tempDebt(db, userId, id, currency, amount, daysAgo);
  return { id, name };
}

async function debtOf(customerId: string, currency: string): Promise<string | null> {
  const result = await db.app.query<{ balance: string }>(
    'SELECT balance::text FROM v_customer_balances WHERE customer_id = $1 AND currency = $2',
    [customerId, currency],
  );
  return result.rows[0]?.balance ?? null;
}

const walk = { name: 'مستلم عابر' };
/** حوالة «لم نستلم شيئاً»: كل المبلغ الكلي دين. */
const lend = (customerId: string, outAccountId: string, amount: string, extra: Record<string, unknown> = {}) =>
  post({ from: { customerId }, to: { ...walk, accountId: outAccountId, amount }, received: 'none', total: amount, ...extra });
const repay = (customerId: string, inAccountId: string, amount: string, extra: Record<string, unknown> = {}) =>
  post({ kind: 'repay', from: { customerId, accountId: inAccountId, amount }, to: {}, ...extra });

describe('الدين من الحوالة', () => {
  it('«لم نستلم شيئاً»: المبلغ الكلي كله دين بعملة ما سلّمناه، بلا حركة دخول', async () => {
    const c = await customer();
    const ils = await account('ILS', '5000');
    const response = await post({
      from: { customerId: c.id },
      to: { ...walk, accountId: ils.id, amount: '1000' },
      received: 'none',
      total: '1020',
    });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, ils.id)).toBe('4000.0000');
    expect(await debtOf(c.id, 'ILS')).toBe('1020.0000');
    const moves = await db.app.query<{ type: string }>('SELECT type FROM transfers WHERE group_id = $1', [response.json().id]);
    expect(moves.rows).toEqual([{ type: 'OUT' }]);
    const debt = await db.app.query<{ kind: string; currency: string; amount: string; total_amount: string }>(
      'SELECT kind, currency, amount::text, total_amount::text FROM customer_debt_movements WHERE group_id = $1',
      [response.json().id],
    );
    expect(debt.rows).toEqual([{ kind: 'DEBT', currency: 'ILS', amount: '1020.0000', total_amount: '1020.0000' }]);
  });

  it('«استلمنا جزءاً»: بنفس عملة ما سلّمناه، والباقي دين بنفس العملة', async () => {
    const c = await customer();
    const usdIn = await account('USD', '0');
    const usdOut = await account('USD', '3000');
    const response = await post({
      from: { customerId: c.id, accountId: usdIn.id, amount: '400' },
      to: { ...walk, accountId: usdOut.id, amount: '1000' },
      received: 'part',
      total: '1000',
    });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, usdIn.id)).toBe('400.0000');
    expect(await balanceOf(db, usdOut.id)).toBe('2000.0000');
    expect(await debtOf(c.id, 'USD')).toBe('600.0000');
  });

  it('«استلمنا جزءاً» بعملة غير عملة ما سلّمناه مرفوض', async () => {
    const c = await customer();
    const ils = await account('ILS', '0');
    const usd = await account('USD', '3000');
    const response = await post({
      from: { customerId: c.id, accountId: ils.id, amount: '400' },
      to: { ...walk, accountId: usd.id, amount: '1000' },
      received: 'part',
      total: '1000',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe('«استلمنا جزءاً» يكون بعملة ما سلّمناه (USD)، والباقي دين بنفس العملة. اختر حساب استلام بـ USD.');
    expect(await balanceOf(db, usd.id)).toBe('3000.0000');
    expect(await debtOf(c.id, 'USD')).toBeNull();
  });

  it('الزبون العابر لا دين عليه', async () => {
    const usd = await account('USD', '3000');
    const response = await post({ from: { name: 'عابر' }, to: { ...walk, accountId: usd.id, amount: '100' }, received: 'none', total: '100' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.errors).toContain('الزبون العابر يدفع كامل المبلغ. لتسجيل دين على شخص، أضفه كزبون أولاً.');
  });

  it('المبلغ الكلي إلزامي، والمدفوع أقل منه', async () => {
    const c = await customer();
    const usdIn = await account('USD', '0');
    const usdOut = await account('USD', '3000');
    const base = { from: { customerId: c.id, accountId: usdIn.id, amount: '500' }, to: { ...walk, accountId: usdOut.id, amount: '500' }, received: 'part' };
    expect((await post(base)).json().error.message).toBe('أدخل المبلغ الكلي للحوالة.');
    expect((await post({ ...base, total: '500' })).json().error.message).toBe('المبلغ المدفوع يساوي الكلي أو أكبر منه. اختر «استلمنا كامل المبلغ».');
    expect((await post({ ...base, from: { customerId: c.id, accountId: usdIn.id }, total: '900' })).json().error.message)
      .toBe('أدخل المبلغ الذي دفعه الزبون، أو اختر «لم نستلم شيئاً».');
    expect(await debtOf(c.id, 'USD')).toBeNull();
  });

  it('ما سلّمناه بالجنيه يُسجَّل ديناً بالدولار بسعر الصرف المحفوظ', async () => {
    const c = await customer();
    const egp = await account('EGP', '100000', 'Vodafone Cash');
    const noRate = await lend(c.id, egp.id, '62500');
    expect(noRate.statusCode).toBe(400);
    expect(noRate.json().error.message).toBe('أدخل سعر صرف صحيح.');
    const response = await lend(c.id, egp.id, '62500', { debtRate: '50' });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, egp.id)).toBe('37500.0000');
    expect(await debtOf(c.id, 'USD')).toBe('1250.0000');
    const debt = await db.app.query<{ currency: string; source_amount: string; source_currency: string; rate: string }>(
      'SELECT currency, source_amount::text, source_currency, rate::text FROM customer_debt_movements WHERE group_id = $1',
      [response.json().id],
    );
    expect(debt.rows[0]).toEqual({ currency: 'USD', source_amount: '62500.0000', source_currency: 'EGP', rate: '50.00000000' });
  });

  it('لا يُسجَّل دين بعملة USDT', async () => {
    const c = await customer();
    const usdt = await account('USDT', '500', 'Binance');
    const response = await lend(c.id, usdt.id, '100');
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe('لا يُسجَّل دين بعملة USDT. عملات الدين: USD · ILS · JOD · EUR، والجنيه يُسجَّل بالدولار.');
    expect(await balanceOf(db, usdt.id)).toBe('500.0000');
  });

  it('الزبون الموقوف لا يُسجَّل عليه دين ولا سداد', async () => {
    const c = await customer([['USD', '300', 5]]);
    const usd = await account('USD', '1000');
    await app.inject({ method: 'POST', url: `/api/customers/${c.id}/active`, cookies, payload: { active: false } });
    expect((await lend(c.id, usd.id, '100')).statusCode).toBe(400);
    const paid = await repay(c.id, usd.id, '100');
    expect(paid.statusCode).toBe(400);
    expect(paid.json().error.message).toContain('موقوف');
    expect(await debtOf(c.id, 'USD')).toBe('300.0000');
  });
});

describe('سداد دين', () => {
  it('السداد يدخل الحساب ويُنقص الدين، بلا تسليم', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    await lend(c.id, usd.id, '800');
    const response = await repay(c.id, usd.id, '300');
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, usd.id)).toBe('1500.0000');
    expect(await debtOf(c.id, 'USD')).toBe('500.0000');
    const moves = await db.app.query<{ type: string; customer_id: string }>('SELECT type, customer_id FROM transfers WHERE group_id = $1', [response.json().id]);
    expect(moves.rows).toEqual([{ type: 'IN', customer_id: c.id }]);
  });

  it('السداد بنفس عملة الدين فقط', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const ils = await account('ILS', '0');
    await lend(c.id, usd.id, '800');
    const response = await repay(c.id, ils.id, '300');
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe('لا يوجد على الزبون دين بـ ILS. اختر حساباً بعملة الدين (USD).');
    expect(await balanceOf(db, ils.id)).toBe('0.0000');
  });

  it('السداد لا يتجاوز الدين', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    await lend(c.id, usd.id, '800');
    const response = await repay(c.id, usd.id, '800.01');
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe('المبلغ أكبر من الدين المؤقت (800.00 USD).');
    expect((await repay(c.id, usd.id, '800')).statusCode).toBe(201);
    expect(await debtOf(c.id, 'USD')).toBe('0.0000');
    expect((await repay(c.id, usd.id, '1')).json().error.message).toBe('لا يوجد دين مفتوح على الزبون.');
  });

  it('سداد بتاريخ يسبق الدين الذي يغطيه مرفوض', async () => {
    const c = await customer();
    const usd = await oldAccount('USD', '2000');
    await lend(c.id, usd.id, '800');
    const response = await repay(c.id, usd.id, '300', { at: jerusalem(3) });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toBe('المبلغ أكبر من دين الزبون في تاريخ السداد. الدين الذي يغطيه سُجّل بتاريخ لاحق.');
    expect(await debtOf(c.id, 'USD')).toBe('800.0000');
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
  });

  it('الدين القديم يُسدَّد، وسداد بتاريخ يسبقه مرفوض', async () => {
    const c = await customer();
    await legacyDebt(db, userId, c.id, 'JOD', '450', 10);
    const jod = await oldAccount('JOD', '0');
    const early = await repay(c.id, jod.id, '50', { at: jerusalem(20) });
    expect(early.statusCode).toBe(422);
    expect(early.json().error.message).toBe('المبلغ أكبر من الدين القديم في تاريخ السداد. الدين الذي يغطيه مسجّل بتاريخ لاحق.');
    expect((await repay(c.id, jod.id, '50', { at: jerusalem(2) })).statusCode).toBe(201);
    const left = await db.app.query<{ balance: string }>(
      "SELECT balance::text FROM v_customer_legacy_balances WHERE customer_id = $1 AND currency = 'JOD'",
      [c.id],
    );
    expect(left.rows[0]!.balance).toBe('400.0000');
    expect(await debtOf(c.id, 'JOD')).toBeNull();
  });

  it('الدين الافتتاحي صار «ديناً قديماً»: نموذج الزبون لا يسجّله، وجدوله مقفل', async () => {
    const c = await customer();
    const edit = await app.inject({
      method: 'PATCH', url: `/api/customers/${c.id}`, cookies,
      payload: { name: c.name, phone: '0599111222', openings: [{ currency: 'USD', amount: '900', date: day(10) }] },
    });
    expect(edit.statusCode).toBe(200);
    const legacy = await db.app.query('SELECT 1 FROM customer_legacy_debts WHERE customer_id = $1', [c.id]);
    expect(legacy.rowCount).toBe(0);
    await expect(
      db.owner.query("INSERT INTO customer_opening_debts (customer_id, currency, amount, opening_date) VALUES ($1, 'USD', 10, current_date)", [c.id]),
    ).rejects.toMatchObject({ code: 'MD035' });
  });

  it('«أقدم دين»: التسديد يغطي الأقدم أولاً', async () => {
    const c = await customer([['USD', '300', 40]]);
    const usd = await oldAccount('USD', '2000');
    expect((await lend(c.id, usd.id, '500', { at: jerusalem(4) })).statusCode).toBe(201);
    const oldest = async () =>
      (await db.app.query<{ d: string }>("SELECT to_char(oldest_date, 'YYYY-MM-DD') AS d FROM v_customer_balances WHERE customer_id = $1 AND currency = 'USD'", [c.id])).rows[0]!.d;
    expect(await oldest()).toBe(day(40));
    await repay(c.id, usd.id, '300');
    expect(await oldest()).toBe(day(4));
    await repay(c.id, usd.id, '500');
    expect(await oldest()).toBeNull();
  });
});

describe('الدين القديم والمؤقت لا يُجمعان (القاعدة 48)', () => {
  const legacyLeft = async (customerId: string, currency: string) =>
    (await db.app.query<{ balance: string }>(
      'SELECT balance::text FROM v_customer_legacy_balances WHERE customer_id = $1 AND currency = $2',
      [customerId, currency],
    )).rows[0]?.balance ?? null;

  it('النوعان بالعملة نفسها: يجب اختيار الدين، وكل سداد على نوعه فقط', async () => {
    const c = await customer([['USD', '300', 5]]);
    await legacyDebt(db, userId, c.id, 'USD', '1000', 90);
    const usd = await account('USD', '0');
    const unpicked = await repay(c.id, usd.id, '100');
    expect(unpicked.statusCode).toBe(400);
    expect(unpicked.json().error.message).toBe('على الزبون دين قديم ودين مؤقت بهذه العملة. اختر أي دين يُسدَّد.');

    expect((await repay(c.id, usd.id, '100', { debtClass: 'temp' })).statusCode).toBe(201);
    expect(await debtOf(c.id, 'USD')).toBe('200.0000');
    expect(await legacyLeft(c.id, 'USD')).toBe('1000.0000');

    expect((await repay(c.id, usd.id, '400', { debtClass: 'legacy' })).statusCode).toBe(201);
    expect(await debtOf(c.id, 'USD')).toBe('200.0000');
    expect(await legacyLeft(c.id, 'USD')).toBe('600.0000');
    expect(await balanceOf(db, usd.id)).toBe('500.0000');

    // لا دمج: السداد لا يتجاوز النوع المختار حتى لو كان المجموع يكفي
    const over = await repay(c.id, usd.id, '250', { debtClass: 'temp' });
    expect(over.statusCode).toBe(400);
    expect(over.json().error.message).toBe('المبلغ أكبر من الدين المؤقت (200.00 USD).');
    const overOld = await repay(c.id, usd.id, '700', { debtClass: 'legacy' });
    expect(overOld.json().error.message).toBe('المبلغ أكبر من الدين القديم (600.00 USD).');
  });

  it('نوع واحد بالعملة: يُختار تلقائياً، واختيار النوع الآخر مرفوض', async () => {
    const c = await customer();
    await legacyDebt(db, userId, c.id, 'ILS', '500');
    const ils = await account('ILS', '0');
    const wrong = await repay(c.id, ils.id, '100', { debtClass: 'temp' });
    expect(wrong.json().error.message).toBe('لا يوجد على الزبون دين مؤقت بـ ILS.');
    const paid = await repay(c.id, ils.id, '100');
    expect(paid.statusCode).toBe(201);
    const row = await db.app.query<{ debt_class: string }>('SELECT debt_class FROM customer_debt_movements WHERE group_id = $1', [paid.json().id]);
    expect(row.rows).toEqual([{ debt_class: 'LEGACY' }]);
    expect(await legacyLeft(c.id, 'ILS')).toBe('400.0000');
  });

  it('القاعدة نفسها ترفض سداداً قديماً يتجاوز الدين القديم', async () => {
    const c = await customer([['USD', '1000', 5]]);
    await legacyDebt(db, userId, c.id, 'USD', '100');
    const usd = await account('USD', '0');
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, customer_id) VALUES ($1, 'IN', 150, 'USD', 'x', $2, $3)`,
          [group.rows[0]!.id, usd.id, c.id],
        );
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, debt_class) VALUES ($1, $2, 'PAYMENT', 'USD', 150, 'LEGACY')`,
          [group.rows[0]!.id, c.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD035', message: 'المبلغ أكبر من الدين القديم (100.00 USD).' });
    // الدين القديم لا يكون إلا سداداً: لا «دين» ولا توحيد بنوع قديم
    await expect(
      db.owner.query("UPDATE customer_debt_movements SET debt_class = 'LEGACY' WHERE customer_id = $1 AND kind = 'DEBT'", [c.id]),
    ).rejects.toThrow();
  });

  it('إلغاء دين قديم عليه دفعات ممنوع حتى تُلغى الدفعات، وإلغاء الدفعة يعيده', async () => {
    const c = await customer();
    const debt = await legacyDebt(db, userId, c.id, 'JOD', '500');
    const jod = await account('JOD', '0');
    const paid = await repay(c.id, jod.id, '200');
    const blocked = await app.inject({ method: 'POST', url: `/api/legacy-debts/${debt}/cancel`, cookies, payload: { reason: 'خطأ' } });
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json().error.message).toBe('لا يمكن إلغاء هذا الدين لأن دفعات سُجّلت عليه. ألغِ الدفعات أولاً.');
    expect((await cancel(paid.json().id)).statusCode).toBe(200);
    expect(await legacyLeft(c.id, 'JOD')).toBe('500.0000');
    expect(await balanceOf(db, jod.id)).toBe('0.0000');
    expect((await app.inject({ method: 'POST', url: `/api/legacy-debts/${debt}/cancel`, cookies, payload: { reason: 'خطأ' } })).statusCode).toBe(200);
    expect(await legacyLeft(c.id, 'JOD')).toBeNull();
  });

  it('الدين المؤقت في صفحة الديون: كل دين بما بقي منه، الأقدم أولاً، وعمره بالأيام', async () => {
    const c = await customer([['USD', '300', 12], ['USD', '200', 4], ['ILS', '100', 0]]);
    const usd = await account('USD', '0');
    await repay(c.id, usd.id, '100');
    const rows = (await app.inject({ method: 'GET', url: '/api/debts', cookies })).json().temporary.filter((d: any) => d.customerId === c.id);
    expect(rows.map((d: any) => [d.currency, d.amount, d.remaining, d.days])).toEqual([
      ['USD', '300.0000', '200.0000', 12],
      ['USD', '200.0000', '200.0000', 4],
      ['ILS', '100.0000', '100.0000', 0],
    ]);
    expect(rows[0].ref).toMatch(/^TR-/);
  });
});

describe('إلغاء الدين والسداد', () => {
  it('إلغاء حوالة الدين يعكس الدين والرصيد، ويبقى الصف ملغى', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const { id } = (await lend(c.id, usd.id, '800')).json();
    expect((await cancel(id, '  ')).statusCode).toBe(400);
    expect(await debtOf(c.id, 'USD')).toBe('800.0000');
    expect((await cancel(id)).statusCode).toBe(200);
    expect(await debtOf(c.id, 'USD')).toBeNull();
    expect(await balanceOf(db, usd.id)).toBe('2000.0000');
    const row = await db.app.query<{ cancelled: boolean; cancel_reason: string }>(
      'SELECT cancelled_at IS NOT NULL AS cancelled, cancel_reason FROM customer_debt_movements WHERE group_id = $1',
      [id],
    );
    expect(row.rows).toEqual([{ cancelled: true, cancel_reason: 'خطأ في الإدخال' }]);
  });

  it('إلغاء دين له دفعات لاحقة ممنوع حتى تُلغى الدفعات', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const debt = (await lend(c.id, usd.id, '800')).json();
    const payment = (await repay(c.id, usd.id, '300')).json();
    const refused = await cancel(debt.id);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe('لا يمكن إلغاء هذا الدين لأن دفعات لاحقة تعتمد عليه. ألغِ الدفعات أولاً.');
    expect(await debtOf(c.id, 'USD')).toBe('500.0000');
    expect(await balanceOf(db, usd.id)).toBe('1500.0000');

    expect((await cancel(payment.id)).statusCode).toBe(200);
    expect(await debtOf(c.id, 'USD')).toBe('800.0000');
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
    expect((await cancel(debt.id)).statusCode).toBe(200);
    expect(await balanceOf(db, usd.id)).toBe('2000.0000');
  });

  it('الزبون الذي عليه حركة دين لا يُحذف، حتى بعد إلغائها', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const { id } = (await lend(c.id, usd.id, '100')).json();
    await cancel(id);
    const response = await app.inject({ method: 'DELETE', url: `/api/customers/${c.id}`, cookies });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toBe('لا يمكن حذف زبون عليه حركات. يمكن إيقافه بدلاً من الحذف.');
  });
});

describe('القواعد مفروضة في القاعدة نفسها', () => {
  const direct = (sql: string, params: unknown[]) => withTransaction(db.app, userId, (client) => client.query(sql, params));

  it('حركة الدين لا تُعدَّل ولا تُحذف ولا تُلغى وحدها', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const { id } = (await lend(c.id, usd.id, '800')).json();
    await expect(direct('UPDATE customer_debt_movements SET amount = 1 WHERE group_id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    await expect(direct('DELETE FROM customer_debt_movements WHERE group_id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.owner.query('DELETE FROM customer_debt_movements WHERE group_id = $1', [id])).rejects.toMatchObject({ code: 'MD002' });
    await expect(db.owner.query('UPDATE customer_debt_movements SET amount = 1 WHERE group_id = $1', [id])).rejects.toMatchObject({ code: 'MD003' });
    await expect(
      db.owner.query("UPDATE customer_debt_movements SET cancelled_at = now(), cancelled_by = $2, cancel_reason = 'سبب' WHERE group_id = $1", [id, userId]),
    ).rejects.toMatchObject({ code: 'MD003' });
    expect(await debtOf(c.id, 'USD')).toBe('800.0000');
  });

  it('دين بعملة غير عملة ما سلّمناه أو بمبلغ لا يطابق مرفوض', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const insert = (currency: string, amount: string, total: string) =>
      withTransaction(db.app, userId, async (client) => {
        const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id) VALUES ($1, 'OUT', 500, 'USD', 'مستلم', $2)`,
          [group.rows[0]!.id, usd.id],
        );
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, total_amount) VALUES ($1, $2, 'DEBT', $3, $4, $5)`,
          [group.rows[0]!.id, c.id, currency, amount, total],
        );
      });
    await expect(insert('ILS', '500', '500')).rejects.toMatchObject({ code: 'MD027', message: 'الدين بعملة ما سلّمناه (USD).' });
    await expect(insert('USD', '700', '500')).rejects.toMatchObject({ code: 'MD027' });
    await expect(insert('USDT', '500', '500')).rejects.toMatchObject({ code: 'MD027' });
    expect(await debtOf(c.id, 'USD')).toBeNull();
    expect(await balanceOf(db, usd.id)).toBe('2000.0000');
  });

  it('سداد يتجاوز الدين أو بلا مبلغ مستلم مطابق مرفوض', async () => {
    const c = await customer([['USD', '100', 3]]);
    const usd = await account('USD', '0');
    const pay = (received: string, amount: string, withIn = true) =>
      withTransaction(db.app, userId, async (client) => {
        const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
        if (withIn) {
          await client.query(
            `INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, customer_id) VALUES ($1, 'IN', $2, 'USD', 'x', $3, $4)`,
            [group.rows[0]!.id, received, usd.id, c.id],
          );
        }
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount) VALUES ($1, $2, 'PAYMENT', 'USD', $3)`,
          [group.rows[0]!.id, c.id, amount],
        );
      });
    await expect(pay('150', '150')).rejects.toMatchObject({ code: 'MD027', message: 'المبلغ أكبر من الدين المؤقت (100.00 USD).' });
    await expect(pay('80', '50')).rejects.toMatchObject({ code: 'MD027' });
    await expect(pay('0', '50', false)).rejects.toMatchObject({ code: 'MD027' });
    expect(await debtOf(c.id, 'USD')).toBe('100.0000');
    expect(await balanceOf(db, usd.id)).toBe('0.0000');
  });

  it('لا كتابة مباشرة لقيد على زبون', async () => {
    const c = await customer();
    await expect(
      db.owner.query(
        `INSERT INTO ledger_entries (entry_at, currency, customer_id, amount, source_type, source_id) VALUES (now(), 'USD', $1, 5, 'DEBT', $1)`,
        [c.id],
      ),
    ).rejects.toMatchObject({ code: 'MD005' });
  });
});

describe('الكشف والسجل', () => {
  it('كشف الزبون يعرض الدين والسداد والملغاة، والسجل يحمل بيانات الدين', async () => {
    const c = await customer();
    const usd = await account('USD', '2000');
    const egp = await account('EGP', '50000', 'Vodafone Cash');
    const debt = (await lend(c.id, usd.id, '800')).json();
    await lend(c.id, egp.id, '5000', { debtRate: '50' });
    const payment = (await repay(c.id, usd.id, '300')).json();
    await cancel(payment.id, 'سُجّلت على الزبون الخطأ');

    const statement = await app.inject({ method: 'GET', url: `/api/customers/${c.id}/statement`, cookies });
    expect(statement.statusCode).toBe(200);
    const entries = statement.json().entries as Record<string, unknown>[];
    expect(entries.map((e) => [e.kind, e.currency, e.amount, e.cancelled])).toEqual([
      ['debt', 'USD', '800.0000', false],
      ['debt', 'USD', '100.0000', false],
      ['pay', 'USD', '300.0000', true],
    ]);
    expect(entries[0]).toMatchObject({ ref: debt.number, operationId: debt.id });
    expect(String(entries[0]!.account)).toContain('بنك فلسطين');
    expect(entries[1]).toMatchObject({ sourceAmount: '5000.0000', rate: '50' });
    expect(entries[2]).toMatchObject({ reason: 'سُجّلت على الزبون الخطأ' });

    const list = await app.inject({ method: 'GET', url: '/api/transfers?range=today', cookies });
    const row = (list.json().rows as { id: string; in: unknown; debt: Record<string, unknown> }[]).find((r) => r.id === debt.id)!;
    expect(row.in).toBeNull();
    expect(row.debt).toMatchObject({ kind: 'debt', customerId: c.id, name: c.name, amount: '800.0000', currency: 'USD' });

    const profile = await app.inject({ method: 'GET', url: `/api/customers/${c.id}`, cookies });
    expect(profile.json().customer.debts).toEqual([{ currency: 'USD', amount: '900.0000', oldest: day(0) }]);
    expect(profile.json().customer.lastDebt).toMatchObject({ kind: 'debt', amount: '100.0000', sourceAmount: '5000.0000' });
  });
});
