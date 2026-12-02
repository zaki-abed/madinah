import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, openTestDb, unique, type TestDb } from './helpers.js';

// المرحلة 4د-2: «مكتب» في الحوالة. حوّل لنا مبلغاً (مع العمولة عبر PayPal)، خصم من رصيده، وسلّمنا لمكتب.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف حوالات المكاتب' });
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
async function oldAccount(currency: string, initialBalance: string, provider = 'بنك فلسطين') {
  const created = await account(currency, '0', provider);
  await db.owner.query('UPDATE account_currencies SET initial_balance = $2, opening_date = current_date - 90 WHERE id = $1', [created.id, initialBalance]);
  return created;
}
const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
const post = (payload: unknown) => api('POST', '/api/transfers', payload);
const cancel = (id: string, reason = 'خطأ في الإدخال') => api('POST', `/api/transfers/${id}/cancel`, { reason });
const jerusalem = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(Date.now() - daysAgo * 86_400_000))
    .replace(' ', 'T');
const day = (daysAgo: number) => jerusalem(daysAgo).slice(0, 10);

type Move = {
  kind: 'in' | 'out'; number: string; amount: string; source: string; sourceCurrency: string;
  pct: string; commission: string; rate: string | null; account: string; party: string; toOffice: boolean;
};
type Office = { id: string; name: string; balance: string; hasMovements: boolean; moves: Move[] };
async function office(extra: Record<string, unknown> = {}) {
  const name = unique('مكتب حوالات');
  const response = await api('POST', '/api/offices', { name, phone: '+970 599 000 111', currency: 'USD', pct: '7', ...extra });
  expect(response.statusCode).toBe(201);
  return { id: response.json().id as string, name };
}
const get = async (id: string) => ((await api('GET', '/api/offices')).json().offices as Office[]).find((o) => o.id === id)!;
const walk = { name: 'مستلم عابر' };

describe('حوّل لنا مبلغاً', () => {
  it('عبر PayPal: العمولة من المبلغ كله، ونسلّم جزءاً والباقي لرصيده', async () => {
    const o = await office();
    const paypal = await account('USD', '0', 'PayPal');
    const bank = await account('USD', '5000');
    const response = await post({
      from: { officeId: o.id, accountId: paypal.id, amount: '2000' },
      to: { ...walk, accountId: bank.id, amount: '1000' },
      officeMode: 'in', officeUse: 'part',
    });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, paypal.id)).toBe('2000.0000');
    expect(await balanceOf(db, bank.id)).toBe('4000.0000');
    // 2,000 − 7% = 1,860، سلّمنا 1,000 ← 860 لرصيده
    const after = await get(o.id);
    expect(after.balance).toBe('860.0000');
    expect(after.hasMovements).toBe(true);
    expect(after.moves).toMatchObject([
      { kind: 'in', number: response.json().number, amount: '1860.0000', source: '2000.0000', sourceCurrency: 'USD', pct: '7', commission: '140.0000', rate: null, party: o.name },
      { kind: 'out', amount: '1000.0000', source: '1000.0000', rate: null, party: 'مستلم عابر', toOffice: false },
    ]);
    expect(after.moves[0]!.account).toContain('PayPal');
  });

  it('حساب غير PayPal: بلا عمولة، و«نسلّمه كاملاً» يساوي الصافي ولا يُكتب يدوياً', async () => {
    const o = await office();
    const bankIn = await account('USD', '0');
    const bankOut = await account('USD', '5000');
    const response = await post({
      from: { officeId: o.id, accountId: bankIn.id, amount: '1500' },
      to: { ...walk, accountId: bankOut.id, amount: '1' },
      officeUse: 'all',
    });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, bankOut.id)).toBe('3500.0000');
    const after = await get(o.id);
    expect(after.balance).toBe('0.0000');
    expect(after.moves[0]).toMatchObject({ pct: '0', commission: '0.0000', amount: '1500.0000' });
  });

  it('عبر PayPal مع «نسلّمه كاملاً»: المسلَّم = الصافي بعد العمولة', async () => {
    const o = await office();
    const paypal = await account('USD', '0', 'PayPal');
    const bank = await account('USD', '5000');
    expect((await post({ from: { officeId: o.id, accountId: paypal.id, amount: '2000' }, to: { ...walk, accountId: bank.id }, officeUse: 'all' })).statusCode).toBe(201);
    expect(await balanceOf(db, bank.id)).toBe('3140.0000');
    expect((await get(o.id)).balance).toBe('0.0000');
  });

  it('«كله يُضاف لرصيده»: لا تسليم، والصافي كله لرصيده', async () => {
    const o = await office({ opening: '100', side: 'له' });
    const paypal = await account('USD', '0', 'PayPal');
    const response = await post({ from: { officeId: o.id, accountId: paypal.id, amount: '1000' }, to: {}, officeUse: 'bal' });
    expect(response.statusCode).toBe(201);
    const after = await get(o.id);
    expect(after.balance).toBe('1030.0000');
    expect(after.moves).toHaveLength(1);
  });

  it('العمولة بنسبة المكتب السارية في تاريخ الحوالة، وتبقى محفوظة معها', async () => {
    const o = await office({ openingDate: day(30) });
    const paypal = await oldAccount('USD', '0', 'PayPal');
    expect((await api('POST', `/api/offices/${o.id}/rate`, { pct: '10', from: day(0) })).statusCode).toBe(201);
    const send = (at?: string) => post({ from: { officeId: o.id, accountId: paypal.id, amount: '1000' }, to: {}, officeUse: 'bal', ...(at ? { at } : {}) });
    expect((await send(jerusalem(1))).statusCode).toBe(201);
    expect((await send()).statusCode).toBe(201);
    const moves = (await get(o.id)).moves;
    // الحوالة بتاريخ أمس بالنسبة القديمة 7%، وحوالة اليوم بالجديدة 10%
    expect(moves.map((m) => [m.pct, m.amount])).toEqual([['7', '930.0000'], ['10', '900.0000']]);
  });

  it('حساب بغير عملة المكتب: يُطلب سعر الصرف، والعمولة من المبلغ المستلَم ثم يُحوَّل الصافي', async () => {
    const o = await office();
    const ils = await account('ILS', '0');
    const eur = await account('EUR', '0', 'PayPal');
    const noRate = await post({ from: { officeId: o.id, accountId: ils.id, amount: '3250' }, to: {}, officeUse: 'bal' });
    expect(noRate.statusCode).toBe(400);
    expect(noRate.json().error.message).toBe('أدخل سعر الصرف (ILS لكل 1 USD).');
    expect((await post({ from: { officeId: o.id, accountId: ils.id, amount: '3250' }, to: {}, officeUse: 'bal', officeInRate: '3.25' })).statusCode).toBe(201);
    expect((await get(o.id)).balance).toBe('1000.0000');
    // 1,000 EUR − 7% = 930 EUR ÷ 0.93 = 1,000 USD
    expect((await post({ from: { officeId: o.id, accountId: eur.id, amount: '1000' }, to: {}, officeUse: 'bal', officeInRate: '0.93' })).statusCode).toBe(201);
    const after = await get(o.id);
    expect(after.balance).toBe('2000.0000');
    expect(after.moves[1]).toMatchObject({ source: '1000.0000', sourceCurrency: 'EUR', commission: '70.0000', rate: '0.93', amount: '1000.0000' });
  });
});

describe('خصم من رصيده لدينا، وسلّمنا لمكتب', () => {
  it('خصم من رصيده بعملة أخرى بسعر الصرف، بلا حركة دخول', async () => {
    const o = await office({ opening: '1485', side: 'له' });
    const egp = await account('EGP', '100000', 'Vodafone Cash');
    const noRate = await post({ from: { officeId: o.id }, to: { ...walk, accountId: egp.id, amount: '25000' }, officeMode: 'bal' });
    expect(noRate.statusCode).toBe(400);
    expect(noRate.json().error.message).toBe('أدخل سعر الصرف (EGP لكل 1 USD).');
    const response = await post({ from: { officeId: o.id }, to: { ...walk, accountId: egp.id, amount: '25000' }, officeMode: 'bal', officeRate: '50' });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, egp.id)).toBe('75000.0000');
    // 25,000 جنيه ÷ 50 = 500 دولار تُخصم من رصيده
    const after = await get(o.id);
    expect(after.balance).toBe('985.0000');
    expect(after.moves).toMatchObject([{ kind: 'out', amount: '500.0000', source: '25000.0000', sourceCurrency: 'EGP', rate: '50', party: 'مستلم عابر', toOffice: false }]);
  });

  it('السحب بأكثر من الرصيد مسموح: المكتب يصير «عليه»', async () => {
    const o = await office({ opening: '100', side: 'له' });
    const bank = await account('USD', '5000');
    expect((await post({ from: { officeId: o.id }, to: { ...walk, accountId: bank.id, amount: '400' }, officeMode: 'bal' })).statusCode).toBe(201);
    expect((await get(o.id)).balance).toBe('-300.0000');
  });

  it('المكتب نفسه في الطرفين: يسحب من رصيده، أو يحوّل لنا ونسلّمه', async () => {
    const o = await office({ opening: '1000', side: 'له' });
    const paypal = await account('USD', '0', 'PayPal');
    const bank = await account('USD', '5000');
    // سحب من رصيده: خروج واحد وخصم واحد
    expect((await post({ from: { officeId: o.id }, to: { officeId: o.id, accountId: bank.id, amount: '300' }, officeMode: 'bal' })).statusCode).toBe(201);
    expect(await balanceOf(db, bank.id)).toBe('4700.0000');
    expect((await get(o.id)).balance).toBe('700.0000');
    // حوّل لنا 1,000 عبر PayPal ونسلّمه الصافي 930 كاملاً
    expect((await post({ from: { officeId: o.id, accountId: paypal.id, amount: '1000' }, to: { officeId: o.id, accountId: bank.id }, officeUse: 'all' })).statusCode).toBe(201);
    expect(await balanceOf(db, bank.id)).toBe('3770.0000');
    const after = await get(o.id);
    expect(after.balance).toBe('700.0000');
    expect(after.moves.map((m) => [m.kind, m.amount, m.toOffice])).toEqual([['out', '300.0000', true], ['in', '930.0000', false], ['out', '930.0000', true]]);
  });

  it('سلّمنا لمكتب: يدخل من الزبون ويخرج للمكتب، وينقص رصيده بعملته', async () => {
    const o = await office();
    const usd = await account('USD', '0');
    const ils = await account('ILS', '5000');
    const response = await post({
      from: { name: 'دافع عابر', accountId: usd.id, amount: '620' },
      to: { officeId: o.id, accountId: ils.id, amount: '2000' },
      officeRate: '3.25',
    });
    expect(response.statusCode).toBe(201);
    expect(await balanceOf(db, ils.id)).toBe('3000.0000');
    const after = await get(o.id);
    // 2,000 شيكل ÷ 3.25 = 615.38 دولار
    expect(after.balance).toBe('-615.3800');
    expect(after.moves).toMatchObject([{ kind: 'out', amount: '615.3800', rate: '3.25', party: o.name, toOffice: true }]);
    // يظهر في سجل الحوالات باسم المكتب وأثره على رصيده
    const row = ((await api('GET', '/api/transfers?range=today')).json().rows as { number: string; out: { officeId: string; name: string }; office: { id: string; out: { amount: string } } }[])
      .find((r) => r.number === response.json().number)!;
    expect(row.out).toMatchObject({ officeId: o.id, name: o.name });
    expect(row.office).toMatchObject({ id: o.id, out: { amount: '615.3800' } });
  });
});

describe('القواعد', () => {
  it('الحوالة بين مكتبين ممنوعة، في الخادم وفي القاعدة', async () => {
    const a = await office();
    const b = await office();
    const usd = await account('USD', '5000');
    const response = await post({ from: { officeId: a.id, accountId: usd.id, amount: '100' }, to: { officeId: b.id, accountId: usd.id, amount: '100' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe('الحوالة بين مكتبين غير متاحة حالياً.');
    const direct = withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, office_id) VALUES ($1, 'IN', 100, 'USD', 'x', $2, $3)`, [group.rows[0]!.id, usd.id, a.id]);
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id, office_id) VALUES ($1, 'OUT', 100, 'USD', 'x', $2, $3)`, [group.rows[0]!.id, usd.id, b.id]);
    });
    await expect(direct).rejects.toMatchObject({ code: 'MD028', message: 'الحوالة بين مكتبين غير متاحة حالياً.' });
  });

  it('المكتب الموقوف لا تُسجَّل عليه حوالة، ولا يظهر في قائمة نموذج الحوالة', async () => {
    const o = await office();
    const usd = await account('USD', '5000');
    const names = async () => ((await api('GET', '/api/transfer-accounts')).json().offices as { id: string }[]).map((x) => x.id);
    expect(await names()).toContain(o.id);
    await api('POST', `/api/offices/${o.id}/active`, { active: false });
    expect(await names()).not.toContain(o.id);
    const response = await post({ from: { officeId: o.id }, to: { ...walk, accountId: usd.id, amount: '100' }, officeMode: 'bal' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe(`استلمنا من: المكتب «${o.name}» موقوف، فلا تُسجَّل عليه حركة جديدة.`);
    const direct = withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id) VALUES ($1, 'OUT', 100, 'USD', 'x', $2)`, [group.rows[0]!.id, usd.id]);
      await client.query(`INSERT INTO office_movements (group_id, office_id, kind) VALUES ($1, $2, 'OUT')`, [group.rows[0]!.id, o.id]);
    });
    await expect(direct).rejects.toMatchObject({ code: 'MD028' });
  });

  it('تاريخ الحوالة قبل تاريخ الرصيد الافتتاحي للمكتب مرفوض', async () => {
    const o = await office({ openingDate: day(2) });
    const usd = await oldAccount('USD', '5000');
    const response = await post({ from: { officeId: o.id }, to: { ...walk, accountId: usd.id, amount: '100' }, officeMode: 'bal', at: jerusalem(5) });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toContain('قبل تاريخ الرصيد الافتتاحي للمكتب');
  });

  it('القاعدة هي التي تحسب العمولة والمبلغ، مهما أُرسل لها', async () => {
    const o = await office();
    const paypal = await account('USD', '0', 'PayPal');
    await withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, office_id) VALUES ($1, 'IN', 1000, 'USD', 'x', $2, $3)`, [group.rows[0]!.id, paypal.id, o.id]);
      await client.query(
        `INSERT INTO office_movements (group_id, office_id, kind, amount, currency, source_amount, source_currency, commission, commission_rate)
         VALUES ($1, $2, 'IN', 9999, 'USD', 9999, 'USD', 0, 0)`,
        [group.rows[0]!.id, o.id],
      );
    });
    const after = await get(o.id);
    expect(after.balance).toBe('930.0000');
    expect(after.moves[0]).toMatchObject({ pct: '7', commission: '70.0000', source: '1000.0000' });
  });

  it('حوالة طرفها مكتب لا تُحفظ بلا أثرها على رصيده، وسعر الصرف إلزامي عند اختلاف العملة', async () => {
    const o = await office();
    const usd = await account('USD', '0');
    const ils = await account('ILS', '5000');
    const alone = withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, destination_account_currency_id, office_id) VALUES ($1, 'IN', 100, 'USD', 'x', $2, $3)`, [group.rows[0]!.id, usd.id, o.id]);
    });
    await expect(alone).rejects.toMatchObject({ code: 'MD028', message: 'الحوالة ناقصة: لا يوجد أثرها على رصيد المكتب.' });
    const noRate = withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string }>("INSERT INTO operation_groups (kind) VALUES ('TRANSFER') RETURNING id");
      await client.query(`INSERT INTO transfers (group_id, type, amount, currency, party_name, source_account_currency_id, office_id) VALUES ($1, 'OUT', 100, 'ILS', 'x', $2, $3)`, [group.rows[0]!.id, ils.id, o.id]);
      await client.query(`INSERT INTO office_movements (group_id, office_id, kind) VALUES ($1, $2, 'OUT')`, [group.rows[0]!.id, o.id]);
    });
    await expect(noRate).rejects.toMatchObject({ code: 'MD028', message: 'أدخل سعر الصرف (ILS لكل 1 USD).' });
    expect((await get(o.id)).balance).toBe('0.0000');
  });
});

describe('الإلغاء', () => {
  it('إلغاء الحوالة يعكس أثرها على رصيد المكتب والحسابات، وتبقى في السجل', async () => {
    const o = await office({ opening: '500', side: 'له' });
    const paypal = await account('USD', '0', 'PayPal');
    const bank = await account('USD', '5000');
    const response = await post({ from: { officeId: o.id, accountId: paypal.id, amount: '2000' }, to: { ...walk, accountId: bank.id, amount: '1000' }, officeUse: 'part' });
    expect((await get(o.id)).balance).toBe('1360.0000');
    expect((await cancel(response.json().id, '')).statusCode).toBe(400);
    expect((await cancel(response.json().id)).statusCode).toBe(200);
    const after = await get(o.id);
    expect(after.balance).toBe('500.0000');
    expect(after.moves).toHaveLength(0);
    expect(await balanceOf(db, paypal.id)).toBe('0.0000');
    expect(await balanceOf(db, bank.id)).toBe('5000.0000');
    // الحركة الملغاة تبقى: المكتب لا يُحذف، ورصيده الافتتاحي مقفل
    expect(after.hasMovements).toBe(true);
    expect((await api('DELETE', `/api/offices/${o.id}`)).statusCode).toBe(422);
    expect((await api('PATCH', `/api/offices/${o.id}`, { name: o.name, opening: '900', side: 'له', openingDate: day(0) })).statusCode).toBe(422);
    const rows = await db.app.query<{ cancelled: boolean }>(
      'SELECT cancelled_at IS NOT NULL AS cancelled FROM office_movements WHERE office_id = $1', [o.id]);
    expect(rows.rows).toEqual([{ cancelled: true }, { cancelled: true }]);
  });

  it('حركة المكتب لا تُلغى وحدها ولا تُحذف ولا تُعدَّل', async () => {
    const o = await office();
    const bank = await account('USD', '5000');
    await post({ from: { officeId: o.id }, to: { ...walk, accountId: bank.id, amount: '100' }, officeMode: 'bal' });
    const run = (sql: string) => withTransaction(db.app, userId, (client) => client.query(sql, [o.id]));
    await expect(run("UPDATE office_movements SET cancelled_at = now(), cancel_reason = 'x' WHERE office_id = $1")).rejects.toBeTruthy();
    await expect(run('UPDATE office_movements SET amount = 1 WHERE office_id = $1')).rejects.toBeTruthy();
    await expect(run('DELETE FROM office_movements WHERE office_id = $1')).rejects.toBeTruthy();
    expect((await get(o.id)).balance).toBe('-100.0000');
  });
});
