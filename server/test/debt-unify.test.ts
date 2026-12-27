import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, legacyDebt, openTestDb, tempDebt, unique, type TestDb } from './helpers.js';

// المرحلة 4ج: «توحيد الديون بالدولار» من ملف الزبون.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف التوحيد' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const day = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short' }).format(new Date(Date.now() - daysAgo * 86_400_000));

/** زبون بديون مؤقتة من حوالات قبل 30 يوماً: { USD: '4000', ILS: '2000' }. التوحيد للمؤقتة فقط (القاعدة 48). */
async function customer(debts: Record<string, string>) {
  const name = unique('زبون توحيد');
  const response = await app.inject({ method: 'POST', url: '/api/customers', cookies, payload: { name, phone: '0599333444' } });
  expect(response.statusCode).toBe(201);
  const id = response.json().id as string;
  for (const [currency, amount] of Object.entries(debts)) await tempDebt(db, userId, id, currency, amount, 30);
  return { id, name };
}
async function debts(customerId: string): Promise<Record<string, string>> {
  const result = await db.app.query<{ currency: string; balance: string }>(
    'SELECT currency, balance::text FROM v_customer_balances WHERE customer_id = $1',
    [customerId],
  );
  return Object.fromEntries(result.rows.map((row) => [row.currency, row.balance]));
}
const unify = (customerId: string, payload: unknown) =>
  app.inject({ method: 'POST', url: `/api/customers/${customerId}/unify`, cookies, payload: payload as object });
const cancel = (id: string, reason = 'اتفاق جديد مع الزبون') =>
  app.inject({ method: 'POST', url: `/api/transfers/${id}/cancel`, cookies, payload: { reason } });

describe('توحيد الديون بالدولار', () => {
  it('أرصدة العملات المختارة تصير صفراً ودين الدولار يصير المجموع المتفق عليه', async () => {
    const c = await customer({ USD: '4000', ILS: '2000', JOD: '1000', EUR: '500' });
    const response = await unify(c.id, {
      currencies: [{ currency: 'ILS', rate: '3.65' }, { currency: 'JOD', rate: '0.709' }],
      agreed: '6,000',
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().number).toMatch(/^UN-\d{4}$/);
    expect(await debts(c.id)).toEqual({ USD: '6000.0000', ILS: '0.0000', JOD: '0.0000', EUR: '500.0000' });

    const moves = await db.app.query<{ kind: string; currency: string; amount: string; rate: string | null; total: string | null }>(
      `SELECT kind, currency, amount::text, trim_scale(rate)::text AS rate, total_amount::text AS total
       FROM customer_debt_movements WHERE group_id = $1 ORDER BY id`,
      [response.json().id],
    );
    expect(moves.rows).toEqual([
      { kind: 'UNIFY_OUT', currency: 'ILS', amount: '2000.0000', rate: '3.65', total: null },
      { kind: 'UNIFY_OUT', currency: 'JOD', amount: '1000.0000', rate: '0.709', total: null },
      { kind: 'UNIFY_IN', currency: 'USD', amount: '2000.0000', rate: null, total: '6000.0000' },
    ]);
  });

  it('لا مال يدخل ولا يخرج: التوحيد لا يظهر في سجل الحوالات ولا يمس الحسابات', async () => {
    const c = await customer({ ILS: '730' });
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '100' });
    const { id } = (await unify(c.id, { currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '200' })).json();
    expect(await balanceOf(db, usd.id)).toBe('100.0000');
    const list = await app.inject({ method: 'GET', url: '/api/transfers?range=today', cookies });
    expect((list.json().rows as { id: string }[]).some((row) => row.id === id)).toBe(false);
    const transfers = await db.app.query('SELECT 1 FROM transfers WHERE group_id = $1', [id]);
    expect(transfers.rowCount).toBe(0);
  });

  it('التحقق: عملة واحدة على الأقل، سعر صحيح، ومجموع أكبر من دين الدولار الحالي', async () => {
    const c = await customer({ USD: '4000', ILS: '2000' });
    const message = async (payload: unknown) => {
      const response = await unify(c.id, payload);
      expect(response.statusCode).toBe(400);
      return response.json().error.message as string;
    };
    expect(await message({ currencies: [], agreed: '5000' })).toBe('اختر عملة واحدة على الأقل.');
    expect(await message({ currencies: [{ currency: 'ILS', rate: '0' }], agreed: '5000' })).toBe('أدخل سعر صرف صحيح لكل عملة مختارة.');
    expect(await message({ currencies: [{ currency: 'ILS' }], agreed: '5000' })).toBe('أدخل سعر صرف صحيح لكل عملة مختارة.');
    expect(await message({ currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '4000' })).toBe('المجموع المتفق عليه يجب أن يكون أكبر من دين الدولار الحالي.');
    expect(await message({ currencies: [{ currency: 'ILS', rate: '3.65' }] })).toBe('أدخل المجموع المتفق عليه مع الزبون.');
    expect(await message({ currencies: [{ currency: 'EUR', rate: '0.9' }], agreed: '5000' })).toBe('لا يوجد على الزبون دين بـ EUR.');
    expect(await debts(c.id)).toEqual({ USD: '4000.0000', ILS: '2000.0000' });
  });

  it('الزبون الموقوف لا يُوحَّد دينه', async () => {
    const c = await customer({ ILS: '2000' });
    await app.inject({ method: 'POST', url: `/api/customers/${c.id}/active`, cookies, payload: { active: false } });
    const response = await unify(c.id, { currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '550' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain('موقوف');
    expect(await debts(c.id)).toEqual({ ILS: '2000.0000' });
  });

  it('إلغاء التوحيد يلغي حركاته كلها معاً وترجع الأرصدة، مع سبب إلزامي', async () => {
    const c = await customer({ USD: '4000', ILS: '2000', JOD: '1000' });
    const { id } = (await unify(c.id, {
      currencies: [{ currency: 'ILS', rate: '3.65' }, { currency: 'JOD', rate: '0.709' }],
      agreed: '6000',
    })).json();
    expect((await cancel(id, ' ')).statusCode).toBe(400);
    expect((await debts(c.id)).USD).toBe('6000.0000');
    expect((await cancel(id)).statusCode).toBe(200);
    expect(await debts(c.id)).toEqual({ USD: '4000.0000', ILS: '2000.0000', JOD: '1000.0000' });
    const rows = await db.app.query<{ cancelled: boolean }>(
      'SELECT cancelled_at IS NOT NULL AS cancelled FROM customer_debt_movements WHERE group_id = $1',
      [id],
    );
    expect(rows.rows).toEqual([{ cancelled: true }, { cancelled: true }, { cancelled: true }]);
  });

  it('إلغاء توحيد اعتمدت عليه دفعات لاحقة ممنوع حتى تُلغى الدفعات', async () => {
    const c = await customer({ ILS: '3650' });
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '0' });
    const { id } = (await unify(c.id, { currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '1000' })).json();
    const payment = await app.inject({
      method: 'POST', url: '/api/transfers', cookies,
      payload: { kind: 'repay', from: { customerId: c.id, accountId: usd.id, amount: '400' }, to: {} },
    });
    expect(payment.statusCode).toBe(201);
    const refused = await cancel(id);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe('لا يمكن إلغاء هذا التوحيد لأن دفعات لاحقة تعتمد عليه. ألغِ الدفعات أولاً.');
    expect(await debts(c.id)).toEqual({ USD: '600.0000', ILS: '0.0000' });
    expect((await cancel(payment.json().id)).statusCode).toBe(200);
    expect((await cancel(id)).statusCode).toBe(200);
    expect(await debts(c.id)).toEqual({ ILS: '3650.0000' });
  });

  it('الكشف يعرض حركات التوحيد برقمه وسعره والمتفق عليه', async () => {
    const c = await customer({ USD: '100', ILS: '365', EUR: '90' });
    const { number } = (await unify(c.id, {
      currencies: [{ currency: 'EUR', rate: '0.9' }, { currency: 'ILS', rate: '3.65' }],
      agreed: '300',
    })).json();
    const statement = await app.inject({ method: 'GET', url: `/api/customers/${c.id}/statement`, cookies });
    // الديون المؤقتة نفسها من حوالات، ثم حركات التوحيد
    const entries = (statement.json().entries as Record<string, unknown>[]).filter((e) => e.ref === number);
    expect(entries.map((e) => [e.kind, e.currency, e.amount, e.rate, e.ref])).toEqual([
      ['unify-out', 'EUR', '90.0000', '0.9', number],
      ['unify-out', 'ILS', '365.0000', '3.65', number],
      ['unify-in', 'USD', '200.0000', null, number],
    ]);
    expect(entries[2]).toMatchObject({ total: '300.0000', unified: 'ILS + EUR', account: null });
    const profile = await app.inject({ method: 'GET', url: `/api/customers/${c.id}`, cookies });
    expect(profile.json().customer.lastDebt).toMatchObject({ kind: 'unify' });
  });
});

describe('التوحيد للديون المؤقتة فقط (القاعدة 48)', () => {
  it('الدين القديم يبقى بعملته ولا يدخل في التوحيد', async () => {
    const c = await customer({ ILS: '365' });
    await legacyDebt(db, userId, c.id, 'ILS', '1000');
    await legacyDebt(db, userId, c.id, 'USD', '500');
    const response = await unify(c.id, { currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '100' });
    expect(response.statusCode).toBe(201);
    expect(await debts(c.id)).toEqual({ ILS: '0.0000', USD: '100.0000' });
    const legacy = await db.app.query<{ currency: string; balance: string }>(
      'SELECT currency, balance::text FROM v_customer_legacy_balances WHERE customer_id = $1 ORDER BY currency',
      [c.id],
    );
    expect(legacy.rows).toEqual([{ currency: 'ILS', balance: '1000.0000' }, { currency: 'USD', balance: '500.0000' }]);
  });

  it('زبون عليه دين قديم فقط لا يُوحَّد', async () => {
    const c = await customer({});
    await legacyDebt(db, userId, c.id, 'ILS', '1000');
    const response = await unify(c.id, { currencies: [{ currency: 'ILS', rate: '3.65' }], agreed: '300' });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe('قواعد التوحيد مفروضة في القاعدة نفسها', () => {
  const group = (client: { query: (sql: string) => Promise<{ rows: { id: string }[] }> }) =>
    client.query("INSERT INTO operation_groups (kind) VALUES ('DEBT_UNIFY') RETURNING id").then((r) => r.rows[0]!.id);

  it('تحويل جزء من رصيد العملة مرفوض', async () => {
    const c = await customer({ ILS: '2000' });
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const id = await group(client);
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, rate) VALUES ($1, $2, 'UNIFY_OUT', 'ILS', 500, 3.65)`,
          [id, c.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD027' });
    expect(await debts(c.id)).toEqual({ ILS: '2000.0000' });
  });

  it('تصفير رصيد عملة بلا دين الدولار المقابل مرفوض عند نهاية العملية', async () => {
    const c = await customer({ ILS: '2000' });
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const id = await group(client);
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, rate) VALUES ($1, $2, 'UNIFY_OUT', 'ILS', 2000, 3.65)`,
          [id, c.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD027', message: 'التوحيد ناقص: لا يوجد دين الدولار المقابل.' });
    expect(await debts(c.id)).toEqual({ ILS: '2000.0000' });
  });

  it('دين الدولار بلا عملة محوّلة، أو بمبلغ لا يطابق المتفق عليه، مرفوض', async () => {
    const c = await customer({ USD: '100', ILS: '2000' });
    const run = (withOut: boolean, amount: string, total: string) =>
      withTransaction(db.app, userId, async (client) => {
        const id = await group(client);
        if (withOut) {
          await client.query(
            `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, rate) VALUES ($1, $2, 'UNIFY_OUT', 'ILS', 2000, 3.65)`,
            [id, c.id],
          );
        }
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, total_amount) VALUES ($1, $2, 'UNIFY_IN', 'USD', $3, $4)`,
          [id, c.id, amount, total],
        );
      });
    await expect(run(false, '500', '600')).rejects.toMatchObject({ code: 'MD027', message: 'اختر عملة واحدة على الأقل.' });
    await expect(run(true, '700', '600')).rejects.toMatchObject({ code: 'MD027' });
    await expect(run(true, '0.01', '100')).rejects.toMatchObject({ code: 'MD027', message: 'المجموع المتفق عليه يجب أن يكون أكبر من دين الدولار الحالي.' });
    expect(await debts(c.id)).toEqual({ USD: '100.0000', ILS: '2000.0000' });
  });

  it('حركة توحيد على حوالة، أو حركة حساب على توحيد، مرفوضة', async () => {
    const c = await customer({ ILS: '2000' });
    const usd = await createAccount(db, userId, { currency: 'USD', initialBalance: '50' });
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const transfer = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
        await client.query(
          `INSERT INTO customer_debt_movements (group_id, customer_id, kind, currency, amount, rate) VALUES ($1, $2, 'UNIFY_OUT', 'ILS', 2000, 3.65)`,
          [transfer.rows[0]!.id, c.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD027' });
    await expect(
      withTransaction(db.app, userId, async (client) => {
        const id = await group(client);
        await client.query(
          `INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id) VALUES ($1, 'IN', 10, 'USD', 'x', $2)`,
          [id, usd.id],
        );
      }),
    ).rejects.toMatchObject({ code: 'MD020' });
    expect(await balanceOf(db, usd.id)).toBe('50.0000');
  });
});
