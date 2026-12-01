import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { balanceOf, createAccount, createUser, openTestDb, type TestDb } from './helpers.js';

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'أحمد' });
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
const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/transfers', cookies, payload: payload as object });
const jerusalem = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(Date.now() - daysAgo * 86_400_000))
    .replace(' ', 'T');

describe('حوالة جديدة (زبون عابر)', () => {
  it('دخول وخروج برقم واحد، والطرفان والربح والملاحظة محفوظة', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const response = await post({
      from: { name: ' يوسف ن. ', phone: '0599000001', accountId: usd.id, amount: '2,000.00' },
      to: { name: 'سامر', accountId: ils.id, amount: '3600' },
      profit: '12.5',
      notes: 'حوالة اختبار',
    });
    expect(response.statusCode).toBe(201);
    const { id, number } = response.json();
    expect(number).toMatch(/^TR-\d{4,}$/);
    expect(await balanceOf(db, usd.id)).toBe('3000.0000');
    expect(await balanceOf(db, ils.id)).toBe('1400.0000');

    const group = await db.app.query<{ profit: string; profit_currency: string; notes: string; created_by: string }>(
      'SELECT profit::text, profit_currency, notes, created_by FROM operation_groups WHERE id = $1',
      [id],
    );
    expect(group.rows[0]).toEqual({ profit: '12.5000', profit_currency: 'USD', notes: 'حوالة اختبار', created_by: userId });
    const moves = await db.app.query<{ type: string; party_name: string; party_phone: string | null; amount: string }>(
      'SELECT type, party_name, party_phone, amount::text FROM transfers WHERE group_id = $1 ORDER BY id',
      [id],
    );
    expect(moves.rows).toEqual([
      { type: 'IN', party_name: 'يوسف ن.', party_phone: '0599000001', amount: '2000.0000' },
      { type: 'OUT', party_name: 'سامر', party_phone: null, amount: '3600.0000' },
    ]);
  });

  it('في الحوالة USDT بأي طرف: الربح بالـ USDT، وبدون ربح لا يُحفظ شيء', async () => {
    const usdt = await account('USDT', '1000', 'Binance');
    const usd = await account('USD', '1000');
    const withProfit = await post({ from: { name: 'س', accountId: usdt.id, amount: '500' }, to: { name: 'س', accountId: usd.id, amount: '480' }, profit: '20' });
    const none = await post({ from: { name: 'س', accountId: usd.id, amount: '10' }, to: { name: 'س', accountId: usdt.id, amount: '10' }, profit: '' });
    const rows = await db.app.query<{ id: string; profit: string | null; profit_currency: string | null }>(
      'SELECT id, profit::text, profit_currency FROM operation_groups WHERE id = ANY ($1)',
      [[withProfit.json().id, none.json().id]],
    );
    expect(rows.rows.find((r) => r.id === withProfit.json().id)).toMatchObject({ profit: '20.0000', profit_currency: 'USDT' });
    expect(rows.rows.find((r) => r.id === none.json().id)).toMatchObject({ profit: null, profit_currency: null });
  });

  it('الحقول الناقصة: كل الأخطاء معاً، ولا يُحفظ شيء', async () => {
    const usd = await account('USD', '100');
    const response = await post({ from: { name: '  ' }, to: { name: '', accountId: usd.id, amount: '0' }, profit: '-5' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.errors).toEqual([
      'استلمنا من: اسم الزبون إلزامي، حتى لو كان عابراً.',
      'استلمنا من: اختر الحساب الذي دخل عليه المبلغ.',
      'استلمنا من: أدخل المبلغ المستلم.',
      'سلّمنا إلى: اسم الزبون إلزامي، حتى لو كان عابراً.',
      'سلّمنا إلى: أدخل المبلغ المسلَّم.',
      'الربح لا يمكن أن يكون سالباً.',
    ]);
    expect(await balanceOf(db, usd.id)).toBe('100.0000');
    expect((await app.inject({ method: 'POST', url: '/api/transfers', payload: {} })).statusCode).toBe(401);
  });

  it('التسليم بأكثر من رصيد الحساب مرفوض، وما دخل في الحوالة نفسها يُحتسب', async () => {
    const usd = await account('USD', '100');
    const ils = await account('ILS', '500');
    const over = await post({ from: { name: 'س', accountId: usd.id, amount: '50' }, to: { name: 'ص', accountId: ils.id, amount: '500.01' } });
    expect(over.json().error.errors).toEqual(['المبلغ أكبر من رصيد حساب المصدر (500.00 ILS).']);
    expect(await balanceOf(db, usd.id)).toBe('100.0000'); // لم يُحفظ الدخول وحده

    const same = await post({ from: { name: 'س', accountId: usd.id, amount: '50' }, to: { name: 'ص', accountId: usd.id, amount: '150' } });
    expect(same.statusCode).toBe(201);
    expect(await balanceOf(db, usd.id)).toBe('0.0000');
    const tooMuch = await post({ from: { name: 'س', accountId: usd.id, amount: '50' }, to: { name: 'ص', accountId: usd.id, amount: '50.01' } });
    expect(tooMuch.json().error.errors).toEqual(['المبلغ أكبر من رصيد حساب المصدر (50.00 USD).']);
  });

  it('تاريخ سابق مسموح بتوقيت القدس، والمستقبل وما قبل الرصيد الافتتاحي مرفوضان', async () => {
    const usd = await account('USD', '100');
    await db.app.query('UPDATE account_currencies SET opening_date = current_date - 10 WHERE id = $1', [usd.id]);
    const body = (at: string) => ({ at, from: { name: 'س', accountId: usd.id, amount: '10' }, to: { name: 'ص', accountId: usd.id, amount: '5' } });

    const past = jerusalem(3);
    const ok = await post(body(past));
    expect(ok.statusCode).toBe(201);
    const saved = await db.app.query<{ at: string }>(
      "SELECT to_char(transfer_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD\"T\"HH24:MI') AS at FROM transfers WHERE group_id = $1 LIMIT 1",
      [ok.json().id],
    );
    expect(saved.rows[0]!.at).toBe(past);

    const future = await post(body(jerusalem(-2)));
    expect(future.statusCode).toBe(422);
    expect(future.json().error.message).toBe('تاريخ العملية لا يكون في المستقبل.');
    const early = await post(body(jerusalem(30)));
    expect(early.statusCode).toBe(422);
    expect(early.json().error.message).toContain('قبل تاريخ الرصيد الافتتاحي');
    expect((await post({ ...body(past), at: '10/11/2026' })).statusCode).toBe(400);
  });

  it('حساب غير نشط مرفوض برسالة القاعدة', async () => {
    const usd = await account('USD', '100');
    const frozen = await account('USD', '100');
    await db.app.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [frozen.accountId]);
    const response = await post({ from: { name: 'س', accountId: frozen.id, amount: '10' }, to: { name: 'ص', accountId: usd.id, amount: '5' } });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toContain('غير نشط');
    expect(await balanceOf(db, usd.id)).toBe('100.0000');
  });
});
