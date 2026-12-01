import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { balanceOf, createAccount, createUser, openTestDb, type TestDb } from './helpers.js';

// سجل الحوالات والإلغاء من الواجهة (المرحلة 3ج).

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'هبة' });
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
const transfer = async (payload: object) => {
  const response = await app.inject({ method: 'POST', url: '/api/transfers', cookies, payload });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; number: string };
};
const list = async (query = '') => {
  const response = await app.inject({ method: 'GET', url: `/api/transfers${query}`, cookies });
  expect(response.statusCode).toBe(200);
  return response.json() as { today: string; rows: any[]; todayRows: any[]; providers: string[] };
};
const cancel = (id: string, payload: object = {}) =>
  app.inject({ method: 'POST', url: `/api/transfers/${id}/cancel`, cookies, payload });
const jerusalem = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(Date.now() - daysAgo * 86_400_000))
    .replace(' ', 'T');

describe('سجل الحوالات', () => {
  it('الحوالة تظهر بطرفيها وحسابيها والربح والمنفّذ', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await transfer({
      from: { name: 'يوسف ن.', phone: '0599000001', accountId: usd.id, amount: '200' },
      to: { name: 'سامر', accountId: ils.id, amount: '700.50' },
      profit: '5',
      notes: 'ملاحظة السجل',
    });
    const data = await list();
    const row = data.rows.find((r) => r.id === op.id);
    expect(row).toMatchObject({
      number: op.number, kind: 'tr', by: 'هبة', profit: '5.0000', profitCurrency: 'USD', notes: 'ملاحظة السجل',
      cancelReason: null, discount: null, date: data.today,
      in: { name: 'يوسف ن.', phone: '0599000001', amount: '200.0000', currency: 'USD', provider: 'بنك فلسطين' },
      out: { name: 'سامر', phone: null, amount: '700.5000', currency: 'ILS', provider: 'بنك فلسطين' },
    });
    expect(row.in.account).toContain('بنك فلسطين – ');
    expect(data.todayRows.some((r) => r.id === op.id)).toBe(true);
    expect(data.providers).toContain('بنك فلسطين');
  });

  it('النقل الداخلي يظهر بما خرج من المصدر وما وصل بعد الخصم', async () => {
    const source = await account('USD', '1000');
    const destination = await account('USD', '0');
    const response = await app.inject({
      method: 'POST', url: '/api/internal-transfers', cookies,
      payload: { sourceId: source.id, destinationId: destination.id, amount: '300', discount: '4' },
    });
    expect(response.statusCode).toBe(201);
    const row = (await list('?range=today')).rows.find((r) => r.id === response.json().id);
    expect(row).toMatchObject({
      kind: 'int', discount: '4.0000', profit: null,
      out: { name: null, amount: '300.0000', currency: 'USD' },
      in: { name: null, amount: '296.0000', currency: 'USD' },
    });
  });

  it('المدى بالتاريخ: حوالة قديمة لا تظهر في «هذا الشهر» وتظهر في التاريخ المخصص', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    await db.owner.query("UPDATE account_currencies SET opening_date = current_date - 90 WHERE id = ANY ($1)", [[usd.id, ils.id]]);
    const at = jerusalem(45);
    const op = await transfer({
      at,
      from: { name: 'قديم', accountId: usd.id, amount: '10' },
      to: { name: 'قديم', accountId: ils.id, amount: '30' },
    });
    const day = at.slice(0, 10);
    expect((await list('?range=month')).rows.some((r) => r.id === op.id)).toBe(false);
    expect((await list('?range=week')).rows.some((r) => r.id === op.id)).toBe(false);
    const custom = await list(`?range=custom&from=${day}&to=${day}`);
    expect(custom.rows.find((r) => r.id === op.id)).toMatchObject({ date: day, time: at.slice(11) });
    expect(custom.todayRows.some((r) => r.id === op.id)).toBe(false);
  });

  it('تاريخ غير صالح مرفوض، والسجل للمسجّلين فقط', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/transfers?range=custom&from=01/11/2026', cookies })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/transfers' })).statusCode).toBe(401);
  });
});

describe('إلغاء عملية من السجل', () => {
  it('الإلغاء بدون سبب مرفوض والأرصدة كما هي', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await transfer({ from: { name: 'أ', accountId: usd.id, amount: '200' }, to: { name: 'ب', accountId: ils.id, amount: '700' } });
    for (const payload of [{}, { reason: '' }, { reason: '   ' }]) {
      const response = await cancel(op.id, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe('اكتب سبب الإلغاء.');
    }
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
    expect(await balanceOf(db, ils.id)).toBe('4300.0000');
  });

  it('الإلغاء مع سبب يعكس أثر الحوالة كلها، وتبقى في السجل «ملغاة» بسببها ومن ألغاها', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await transfer({ from: { name: 'أ', accountId: usd.id, amount: '200' }, to: { name: 'ب', accountId: ils.id, amount: '700' } });
    const response = await cancel(op.id, { reason: '  سُجّلت مرتين بالخطأ ' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ number: op.number });
    expect(await balanceOf(db, usd.id)).toBe('1000.0000');
    expect(await balanceOf(db, ils.id)).toBe('5000.0000');

    const row = (await list('?range=today')).rows.find((r) => r.id === op.id);
    expect(row).toMatchObject({ cancelReason: 'سُجّلت مرتين بالخطأ', cancelledBy: 'هبة', in: { amount: '200.0000' }, out: { amount: '700.0000' } });
    expect(row.cancelledAt).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    // لم يُحذف شيء: الحركتان باقيتان
    const kept = await db.app.query('SELECT 1 FROM transfers WHERE group_id = $1 AND cancelled_at IS NOT NULL', [op.id]);
    expect(kept.rowCount).toBe(2);
  });

  it('العملية الملغاة لا تُلغى مرة ثانية', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await transfer({ from: { name: 'أ', accountId: usd.id, amount: '200' }, to: { name: 'ب', accountId: ils.id, amount: '700' } });
    expect((await cancel(op.id, { reason: 'مكررة' })).statusCode).toBe(200);
    const again = await cancel(op.id, { reason: 'سبب آخر' });
    expect(again.statusCode).toBe(422);
    expect(again.json().error.message).toBe('العملية ملغاة ولا يمكن تعديلها.');
    const row = (await list('?range=today')).rows.find((r) => r.id === op.id);
    expect(row.cancelReason).toBe('مكررة');
  });

  it('إلغاء النقل الداخلي يعيد الرصيدين', async () => {
    const source = await account('USD', '1000');
    const destination = await account('USD', '50');
    const made = await app.inject({
      method: 'POST', url: '/api/internal-transfers', cookies,
      payload: { sourceId: source.id, destinationId: destination.id, amount: '300', discount: '4' },
    });
    expect(await balanceOf(db, destination.id)).toBe('346.0000');
    expect((await cancel(made.json().id, { reason: 'حساب خاطئ' })).statusCode).toBe(200);
    expect(await balanceOf(db, source.id)).toBe('1000.0000');
    expect(await balanceOf(db, destination.id)).toBe('50.0000');
  });

  it('عملية غير موجودة، أو بدون جلسة', async () => {
    expect((await cancel('00000000-0000-7000-8000-000000000000', { reason: 'سبب' })).statusCode).toBe(404);
    expect((await cancel('ليس-رقماً', { reason: 'سبب' })).statusCode).toBe(404);
    const anonymous = await app.inject({ method: 'POST', url: '/api/transfers/00000000-0000-7000-8000-000000000000/cancel', payload: { reason: 'سبب' } });
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('آخر الحركات في الخزنة', () => {
  it('كل حركة معها المنفّذ', async () => {
    const jod = await account('JOD', '1000');
    const ils = await account('ILS', '5000');
    await transfer({ from: { name: 'أ', accountId: jod.id, amount: '77.25' }, to: { name: 'ب', accountId: ils.id, amount: '10' } });
    const vault = await app.inject({ method: 'GET', url: '/api/vaults/JOD', cookies });
    expect(vault.statusCode).toBe(200);
    const move = vault.json().moves.find((m: { amount: string }) => m.amount === '77.2500');
    expect(move).toMatchObject({ by: 'هبة', currency: 'JOD' });
  });
});

describe('الإلغاء لا يجعل رصيد حساب سالباً (قرار 01/12/2026)', () => {
  const pair = async () => ({ wallet: await account('USD', '0'), other: await account('ILS', '5000') });
  const incoming = (wallet: { id: string }, other: { id: string }, amount: string) =>
    transfer({ from: { name: 'أ', accountId: wallet.id, amount }, to: { name: 'أ', accountId: other.id, amount: '10' } });
  const outgoing = (wallet: { id: string }, other: { id: string }, amount: string) =>
    transfer({ from: { name: 'ب', accountId: other.id, amount: '10' }, to: { name: 'ب', accountId: wallet.id, amount } });

  it('دخول ثم خروج بنفس المبلغ: إلغاء الدخول مرفوض برسالته، ولا يتغير شيء', async () => {
    const { wallet, other } = await pair();
    const first = await incoming(wallet, other, '500');
    await outgoing(wallet, other, '500');
    expect(await balanceOf(db, wallet.id)).toBe('0.0000');

    const response = await cancel(first.id, { reason: 'خطأ' });
    expect(response.statusCode).toBe(422);
    const title = (await list('?range=today')).rows.find((r) => r.id === first.id).in.account;
    expect(response.json().error.message).toBe(
      `لا يمكن إلغاء هذه العملية لأنها تجعل رصيد «${title}» سالباً (−500.00 USD). سجّل أولاً الحركة الناقصة أو الحوالة الصحيحة، أو ألغِ العمليات التي خرجت من هذا الرصيد.`,
    );
    expect(await balanceOf(db, wallet.id)).toBe('0.0000');
    expect(await balanceOf(db, other.id)).toBe('5000.0000');
    const row = (await list('?range=today')).rows.find((r) => r.id === first.id);
    expect(row.cancelReason).toBeNull();
    const kept = await db.app.query('SELECT 1 FROM transfers WHERE group_id = $1 AND cancelled_at IS NULL', [first.id]);
    expect(kept.rowCount).toBe(2);
  });

  it('إلغاء الخروج ثم الدخول مسموح', async () => {
    const { wallet, other } = await pair();
    const first = await incoming(wallet, other, '500');
    const second = await outgoing(wallet, other, '500');
    expect((await cancel(second.id, { reason: 'خطأ' })).statusCode).toBe(200);
    expect(await balanceOf(db, wallet.id)).toBe('500.0000');
    expect((await cancel(first.id, { reason: 'خطأ' })).statusCode).toBe(200);
    expect(await balanceOf(db, wallet.id)).toBe('0.0000');
    expect(await balanceOf(db, other.id)).toBe('5000.0000');
  });

  it('تسجيل الحوالة الصحيحة أولاً ثم إلغاء الغلط مسموح', async () => {
    const { wallet, other } = await pair();
    const wrong = await incoming(wallet, other, '500');
    await outgoing(wallet, other, '500');
    expect((await cancel(wrong.id, { reason: 'مبلغ خاطئ' })).statusCode).toBe(422);
    await incoming(wallet, other, '520');
    expect((await cancel(wrong.id, { reason: 'مبلغ خاطئ' })).statusCode).toBe(200);
    expect(await balanceOf(db, wallet.id)).toBe('20.0000');
  });

  it('حوالة دخلت وخرجت من الحساب نفسه تُلغى: الفحص على العملية كلها', async () => {
    const wallet = await account('USD', '0');
    const op = await transfer({ from: { name: 'أ', accountId: wallet.id, amount: '500' }, to: { name: 'ب', accountId: wallet.id, amount: '500' } });
    expect((await cancel(op.id, { reason: 'خطأ' })).statusCode).toBe(200);
    expect(await balanceOf(db, wallet.id)).toBe('0.0000');
  });

  it('القاعدة نفسها ترفض، حتى بدون الخادم (MD023)', async () => {
    const { wallet, other } = await pair();
    const first = await incoming(wallet, other, '500');
    await outgoing(wallet, other, '300');
    const { withTransaction } = await import('../src/db.js');
    await expect(
      withTransaction(db.app, userId, (client) =>
        client.query("UPDATE operation_groups SET cancelled_at = now(), cancel_reason = 'خطأ' WHERE id = $1", [first.id]),
      ),
    ).rejects.toMatchObject({ code: 'MD023' });
    expect(await balanceOf(db, wallet.id)).toBe('200.0000');
  });

  it('النقل الداخلي: لا يُلغى إذا صُرف ما وصل إلى الوجهة', async () => {
    const source = await account('USD', '1000');
    const destination = await account('USD', '0');
    const other = await account('ILS', '5000');
    const made = await app.inject({
      method: 'POST', url: '/api/internal-transfers', cookies,
      payload: { sourceId: source.id, destinationId: destination.id, amount: '300' },
    });
    const spent = await outgoing(destination, other, '300');
    expect((await cancel(made.json().id, { reason: 'خطأ' })).statusCode).toBe(422);
    expect((await cancel(spent.id, { reason: 'خطأ' })).statusCode).toBe(200);
    expect((await cancel(made.json().id, { reason: 'خطأ' })).statusCode).toBe(200);
    expect(await balanceOf(db, source.id)).toBe('1000.0000');
  });
});

describe('تاريخ النقل الداخلي (قرار 01/12/2026)', () => {
  const internal = (payload: object) => app.inject({ method: 'POST', url: '/api/internal-transfers', cookies, payload });
  const setup = async () => {
    const source = await account('USD', '1000');
    const destination = await account('USD', '0');
    await db.owner.query('UPDATE account_currencies SET opening_date = current_date - 30 WHERE id = $1', [source.id]);
    await db.owner.query('UPDATE account_currencies SET opening_date = current_date - 10 WHERE id = $1', [destination.id]);
    return { sourceId: source.id, destinationId: destination.id, amount: '100' };
  };

  it('تاريخ سابق مسموح ويُحفظ على العملية وحركتها وقيودها', async () => {
    const body = await setup();
    const at = jerusalem(5);
    const response = await internal({ ...body, at });
    expect(response.statusCode).toBe(201);
    const row = (await list(`?range=custom&from=${at.slice(0, 10)}&to=${at.slice(0, 10)}`)).rows.find((r) => r.id === response.json().id);
    expect(row).toMatchObject({ kind: 'int', date: at.slice(0, 10), time: at.slice(11) });
    const entries = await db.app.query<{ day: string }>(
      `SELECT DISTINCT to_char(l.entry_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS day
       FROM ledger_entries l JOIN transfers t ON t.id = l.source_id WHERE t.group_id = $1`,
      [response.json().id],
    );
    expect(entries.rows).toEqual([{ day: at.slice(0, 10) }]);
  });

  it('بدون تاريخ: الآن', async () => {
    const response = await internal(await setup());
    expect(response.statusCode).toBe(201);
    expect((await list('?range=today')).rows.some((r) => r.id === response.json().id)).toBe(true);
  });

  it('المستقبل مرفوض', async () => {
    const body = await setup();
    const response = await internal({ ...body, at: jerusalem(-2) });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toBe('تاريخ العملية لا يكون في المستقبل.');
    expect(await balanceOf(db, body.sourceId)).toBe('1000.0000');
  });

  it('قبل الرصيد الافتتاحي لأيٍّ من الحسابين مرفوض', async () => {
    const body = await setup();
    // بعد افتتاح المصدر (30 يوماً) وقبل افتتاح الوجهة (10 أيام)
    const beforeDestination = await internal({ ...body, at: jerusalem(20) });
    expect(beforeDestination.statusCode).toBe(422);
    expect(beforeDestination.json().error.message).toContain('قبل تاريخ الرصيد الافتتاحي للحساب');
    const beforeBoth = await internal({ ...body, at: jerusalem(40) });
    expect(beforeBoth.statusCode).toBe(422);
    expect(await balanceOf(db, body.sourceId)).toBe('1000.0000');
    expect(await balanceOf(db, body.destinationId)).toBe('0.0000');
  });

  it('صيغة تاريخ غير صالحة مرفوضة', async () => {
    const response = await internal({ ...(await setup()), at: '01/12/2026' });
    expect(response.statusCode).toBe(400);
  });
});
