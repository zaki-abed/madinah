import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { createAccount, createUser, openTestDb, type TestDb } from './helpers.js';

// صندوق USDT وصندوق الجنيه (المرحلة D5): دفتر يدوي يحسب متوسط التكلفة والربح.
// المعادلات كما في اللوحتين، والأرقام المتوقعة هنا محسوبة بشكل مستقل (كسور تامة).
// لا تعديل بعد الحفظ، لا حذف، الإلغاء بسبب إلزامي، ولا بيع بأكثر من المتاح في تاريخه.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف الصناديق' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

// الصندوق واحد لكل عملة، فيُفرَّغ قبل كل اختبار. التفريغ بدور المالك مع تعطيل الـ Triggers،
// لأن الحذف ممنوع في القاعدة على الجميع. هذا الملف وحده يكتب في fund_deals.
beforeEach(async () => {
  const client = await db.owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE fund_deals DISABLE TRIGGER USER');
    await client.query('DELETE FROM fund_deals');
    await client.query('ALTER TABLE fund_deals ENABLE TRIGGER USER');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

afterAll(async () => {
  await app.close();
  await db.close();
});

type Fund = 'usdt' | 'egp';
type Deal = {
  id: string; date: string; type: string; party: string; amount: string; rate: string; cancelled: boolean; reason: string | null;
  usd: string | null; sale: string | null; costSold: string | null; pnl: string | null; avg: string | null; stockAfter: string | null;
};
type Page = {
  fund: string; today: string; deals: Deal[]; accounts: { name: string; balance: string }[]; accountsTotal: string; diff: string;
  summary: { stock: string; avg: string; cost: string; perUnit: string; pnl: string };
};
const api = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
const page = async (fund: Fund) => (await api('GET', `/api/funds/${fund}`)).json() as Page;
const add = (fund: Fund, date: string, type: string, amount: unknown, rate: unknown, party = 'طرف الصفقة') =>
  api('POST', `/api/funds/${fund}/deals`, { date, type, party, amount, rate });
const added = async (...args: Parameters<typeof add>) => {
  const response = await add(...args);
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id as string;
};
const cancel = (id: string, reason = 'سُجّلت مرتين بالخطأ') => api('POST', `/api/funds/deals/${id}/cancel`, { reason });
const message = (response: { json(): { error: { message: string } } }) => response.json().error.message;
const deal = (p: Page, id: string) => p.deals.find((d) => d.id === id)!;

describe('صندوق USDT', () => {
  it('متوسط التكلفة مرجّح بالكمية ويتغيّر بالشراء فقط، وربح البيع من المتوسط', async () => {
    const b1 = await added('usdt', '2026-11-01', 'BUY', '8790', '5');
    const b2 = await added('usdt', '2026-11-08', 'BUY', '2,000', '4.5');
    const s1 = await added('usdt', '2026-11-09', 'SELL', '2000', '0');
    const b3 = await added('usdt', '2026-11-10', 'BUY', '135', '1');
    const b4 = await added('usdt', '2026-11-10', 'BUY', '1575', '7');
    const p = await page('usdt');
    expect(p.summary).toMatchObject({ stock: '10500.00', avg: '5.1710', pnl: '98.15' });
    expect(deal(p, b1)).toMatchObject({ avg: '5.0000', stockAfter: '8790.00', pnl: null, rate: '5' });
    expect(deal(p, b2)).toMatchObject({ avg: '4.9073', stockAfter: '10790.00', rate: '4.5' });
    // البيع لا يغيّر المتوسط
    expect(deal(p, s1)).toMatchObject({ avg: '4.9073', pnl: '98.15', stockAfter: '8790.00' });
    expect(deal(p, b3)).toMatchObject({ avg: '4.8482' });
    expect(deal(p, b4)).toMatchObject({ avg: '5.1710', stockAfter: '10500.00' });
    // الأحدث أولاً
    expect(p.deals.map((d) => d.id)).toEqual([b4, b3, s1, b2, b1]);
  });

  it('البيع بنسبة أعلى من المتوسط خسارة', async () => {
    await added('usdt', '2026-11-01', 'BUY', '1000', '2');
    const s = await added('usdt', '2026-11-02', 'SELL', '400', '3.5');
    const p = await page('usdt');
    expect(deal(p, s).pnl).toBe('-6.00');
    expect(p.summary).toMatchObject({ stock: '600.00', avg: '2.0000', pnl: '-6.00' });
  });

  it('في اليوم نفسه يُحسب الشراء قبل البيع ولو أُدخل البيع أولاً', async () => {
    await added('usdt', '2026-11-01', 'BUY', '100', '4');
    const s = await added('usdt', '2026-11-05', 'SELL', '100', '1');
    // شراء بتاريخ البيع نفسه، أُدخل بعده: يدخل في المتوسط قبل البيع
    await added('usdt', '2026-11-05', 'BUY', '100', '6');
    const p = await page('usdt');
    expect(deal(p, s)).toMatchObject({ avg: '5.0000', pnl: '4.00', stockAfter: '100.00' });
  });

  it('يرفض البيع بأكثر من الرصيد المتاح في تاريخه', async () => {
    await added('usdt', '2026-11-10', 'BUY', '500', '3');
    const over = await add('usdt', '2026-11-11', 'SELL', '500.01', '1');
    expect(over.statusCode).toBe(422);
    expect(message(over)).toBe('مبلغ البيع أكبر من الرصيد المتاح في ذلك التاريخ.');
    // بيع بتاريخ يسبق الشراء: لا رصيد في ذلك التاريخ
    const early = await add('usdt', '2026-11-09', 'SELL', '100', '1');
    expect(early.statusCode).toBe(422);
    expect((await page('usdt')).deals).toHaveLength(1);
    // بيع سابق يأكل رصيد بيع لاحق مسجّل
    await added('usdt', '2026-11-12', 'SELL', '450', '1');
    await added('usdt', '2026-11-01', 'BUY', '20', '3');
    const squeeze = await add('usdt', '2026-11-11', 'SELL', '100', '1');
    expect(squeeze.statusCode).toBe(422);
  });

  it('يرفض إلغاء شراء تعتمد عليه مبيعات لاحقة، ويقبله بعد إلغاء البيع', async () => {
    const buy = await added('usdt', '2026-11-01', 'BUY', '300', '3');
    const sell = await added('usdt', '2026-11-02', 'SELL', '200', '1');
    const refused = await cancel(buy);
    expect(refused.statusCode).toBe(422);
    expect(message(refused)).toBe('لا يمكن إلغاء هذا الشراء لأن عمليات بيع لاحقة تعتمد عليه.');
    expect((await cancel(sell)).statusCode).toBe(200);
    expect((await cancel(buy)).statusCode).toBe(200);
    const p = await page('usdt');
    expect(p.summary).toMatchObject({ stock: '0.00', pnl: '0.00' });
  });

  it('النسبة قد تكون صفراً أو سالبة، والفارغة مرفوضة', async () => {
    await added('usdt', '2026-11-01', 'BUY', '100', '-1.5');
    expect((await page('usdt')).summary.avg).toBe('-1.5000');
    const empty = await add('usdt', '2026-11-01', 'BUY', '100', '');
    expect(empty.statusCode).toBe(400);
    expect(message(empty)).toBe('يرجى إدخال نسبة مئوية صالحة.');
    expect(message(await add('usdt', '2026-11-01', 'BUY', '0', '1'))).toBe('يرجى إدخال مبلغ صالح وأكبر من الصفر.');
    expect(message(await add('usdt', '2026-11-01', 'BUY', 'abc', '1'))).toBe('يرجى إدخال مبلغ صالح وأكبر من الصفر.');
  });
});

describe('صندوق الجنيه', () => {
  it('قيمة الصفقة بالدولار، وتكلفة المخزون، وربح البيع = قيمة البيع − تكلفة المباع', async () => {
    const b1 = await added('egp', '2026-09-01', 'BUY', '55000', '53.5');
    const s1 = await added('egp', '2026-09-02', 'SELL', '20000', '50.5');
    const b2 = await added('egp', '2026-10-15', 'BUY', '100000', '51');
    const s2 = await added('egp', '2026-10-29', 'SELL', '65000', '49.63');
    const p = await page('egp');
    expect(deal(p, b1)).toMatchObject({ usd: '1028.04', stockAfter: '55000.00', pnl: null });
    expect(deal(p, s1)).toMatchObject({ usd: '396.04', sale: '396.04', costSold: '373.83', pnl: '22.21', stockAfter: '35000.00' });
    expect(deal(p, b2)).toMatchObject({ usd: '1960.78', stockAfter: '135000.00' });
    expect(deal(p, s2)).toMatchObject({ sale: '1309.69', costSold: '1259.07', pnl: '50.62', stockAfter: '70000.00', rate: '49.63' });
    expect(p.summary).toEqual({ stock: '70000.00', avg: '51.6254', cost: '1355.92', perUnit: '0.0194', pnl: '72.83' });
  });

  it('إذا نفد المخزون تبدأ دورة جديدة بتكلفة الشراء التالي فقط', async () => {
    await added('egp', '2026-09-01', 'BUY', '10000', '50');
    const out = await added('egp', '2026-09-02', 'SELL', '10000', '40');
    let p = await page('egp');
    expect(deal(p, out)).toMatchObject({ sale: '250.00', costSold: '200.00', pnl: '50.00', stockAfter: '0.00' });
    expect(p.summary).toEqual({ stock: '0.00', avg: '0.0000', cost: '0.00', perUnit: '0.0000', pnl: '50.00' });
    await added('egp', '2026-09-03', 'BUY', '6000', '48');
    p = await page('egp');
    expect(p.summary).toEqual({ stock: '6000.00', avg: '48.0000', cost: '125.00', perUnit: '0.0208', pnl: '50.00' });
  });

  it('يرفض البيع بأكثر من المخزون المتاح في تاريخه، وسعر الصرف غير الموجب', async () => {
    await added('egp', '2026-09-10', 'BUY', '1000', '50');
    const over = await add('egp', '2026-09-11', 'SELL', '1000.5', '49');
    expect(over.statusCode).toBe(422);
    expect(message(over)).toBe('الكمية المباعة أكبر من المخزون المتاح في ذلك التاريخ.');
    expect(message(await add('egp', '2026-09-11', 'SELL', '100', '0'))).toBe('يرجى إدخال سعر صرف صالح وأكبر من الصفر.');
    expect(message(await add('egp', '2026-09-11', 'SELL', '', '49'))).toBe('يرجى إدخال كمية جنيه صالحة وأكبر من الصفر.');
    // القاعدة نفسها ترفض سعراً غير موجب
    await expect(
      withTransaction(db.app, userId, (client) =>
        client.query("INSERT INTO fund_deals (fund, deal_date, kind, quantity, rate) VALUES ('EGP', '2026-09-11', 'BUY', 10, 0)"),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('يرفض إلغاء شراء تعتمد عليه مبيعات لاحقة', async () => {
    const buy = await added('egp', '2026-09-01', 'BUY', '5000', '50');
    await added('egp', '2026-09-02', 'SELL', '100', '49');
    const refused = await cancel(buy);
    expect(refused.statusCode).toBe(422);
    expect(message(refused)).toBe('لا يمكن إلغاء هذا الشراء لأن عمليات بيع لاحقة تعتمد عليه.');
  });

  it('الصندوقان مستقلان', async () => {
    await added('egp', '2026-09-01', 'BUY', '5000', '50');
    expect((await page('usdt')).deals).toEqual([]);
    expect((await page('usdt')).summary).toEqual({ stock: '0.00', avg: '0.0000', cost: '0.00', perUnit: '0.0000', pnl: '0.00' });
    expect((await add('usdt', '2026-09-02', 'SELL', '10', '1')).statusCode).toBe(422);
  });
});

describe('قواعد الصفقات', () => {
  it('الإلغاء بسبب إلزامي، والملغاة تبقى في السجل ولا تدخل في الحساب', async () => {
    const keep = await added('usdt', '2026-11-01', 'BUY', '1000', '5');
    const dup = await added('usdt', '2026-11-01', 'BUY', '3000', '4.5');
    const noReason = await cancel(dup, '   ');
    expect(noReason.statusCode).toBe(400);
    expect(message(noReason)).toBe('اكتب سبب الإلغاء.');
    expect((await cancel(dup)).statusCode).toBe(200);
    const p = await page('usdt');
    expect(p.summary).toMatchObject({ stock: '1000.00', avg: '5.0000' });
    expect(deal(p, dup)).toMatchObject({ cancelled: true, reason: 'سُجّلت مرتين بالخطأ', avg: null, stockAfter: null });
    expect(deal(p, keep).cancelled).toBe(false);
    // الملغاة لا تُلغى مرة ثانية ولا تُعدَّل
    const again = await cancel(dup, 'سبب آخر');
    expect(again.statusCode).toBe(422);
    expect(message(again)).toBe('العملية ملغاة ولا يمكن تعديلها.');
    // القاعدة ترفض الإلغاء بلا سبب
    await expect(
      withTransaction(db.app, userId, (client) => client.query("UPDATE fund_deals SET cancel_reason = '  ' WHERE id = $1", [keep])),
    ).rejects.toMatchObject({ code: 'MD001' });
  });

  it('الصفقة المحفوظة لا تُعدَّل ولا تُحذف', async () => {
    const id = await added('egp', '2026-09-01', 'BUY', '5000', '50');
    for (const change of ['quantity = 6000', 'rate = 51', "party = 'اسم آخر'", "deal_date = '2026-09-02'", "kind = 'SELL'"]) {
      await expect(
        withTransaction(db.app, userId, (client) => client.query(`UPDATE fund_deals SET ${change} WHERE id = $1`, [id])),
      ).rejects.toMatchObject({ code: 'MD031', message: 'الصفقة المحفوظة لا تُعدَّل. التصحيح بإلغائها مع ذكر السبب ثم إدخال صفقة جديدة.' });
    }
    // الإلغاء لا يغيّر بيانات الصفقة
    await expect(
      withTransaction(db.app, userId, (client) => client.query("UPDATE fund_deals SET cancel_reason = 'خطأ', quantity = 1 WHERE id = $1", [id])),
    ).rejects.toMatchObject({ code: 'MD003' });
    // دور التطبيق بلا صلاحية حذف، والمالك يمنعه الـ Trigger
    await expect(db.app.query('DELETE FROM fund_deals WHERE id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.owner.query('DELETE FROM fund_deals WHERE id = $1', [id])).rejects.toMatchObject({ code: 'MD002' });
    expect(deal(await page('egp'), id)).toMatchObject({ amount: '5000.0000', rate: '50', cancelled: false });
  });

  it('يرفض تاريخاً في المستقبل وتاريخاً غير صالح', async () => {
    const { today } = await page('usdt');
    expect((await add('usdt', today, 'BUY', '10', '1')).statusCode).toBe(201);
    const next = new Date(`${today}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const future = await add('usdt', next.toISOString().slice(0, 10), 'BUY', '10', '1');
    expect(future.statusCode).toBe(422);
    expect(message(future)).toBe('تاريخ الصفقة لا يكون في المستقبل.');
    for (const bad of ['', '11/11/2026', '2026-02-30']) {
      const response = await add('usdt', bad, 'BUY', '10', '1');
      expect(response.statusCode).toBe(400);
      expect(message(response)).toBe('أدخل التاريخ بصيغة YYYY-MM-DD.');
    }
    expect(message(await add('usdt', today, 'HOLD', '10', '1'))).toBe('اختر نوع الصفقة: شراء أو بيع.');
  });

  it('الصندوق دفتر فقط: لا قيود ولا أثر على أي رصيد', async () => {
    const wallet = await createAccount(db, userId, { provider: 'Binance', currency: 'USDT', initialBalance: '750' });
    await added('usdt', '2026-11-01', 'BUY', '1000', '5');
    const sell = await added('usdt', '2026-11-02', 'SELL', '400', '2');
    await cancel(sell);
    const p = await page('usdt');
    // رصيد الحساب الحقيقي كما هو، ويظهر في شريط التوزيع للمقارنة
    const balance = await db.owner.query<{ balance: string }>('SELECT balance::text FROM v_account_currency_balances WHERE account_currency_id = $1', [wallet.id]);
    expect(balance.rows[0]!.balance).toBe('750.0000');
    expect(p.accounts.some((a) => a.name.startsWith('Binance – ') && a.balance === '750.0000')).toBe(true);
    // الفرق = رصيد الصندوق − مجموع الحسابات
    expect(Number(p.diff)).toBeCloseTo(Number(p.summary.stock) - Number(p.accountsTotal), 2);
    // لا مصدر قيود اسمه الصندوق، ولا ربط بين جدول الصفقات وأي جدول غير المستخدمين
    const sources = await db.owner.query<{ t: string }>("SELECT unnest(enum_range(NULL::ledger_source))::text AS t");
    expect(sources.rows.map((r) => r.t).some((t) => t.includes('FUND'))).toBe(false);
    const fk = await db.owner.query(
      `SELECT 1 FROM information_schema.table_constraints c
       JOIN information_schema.constraint_column_usage u USING (constraint_name, constraint_schema)
       WHERE c.constraint_type = 'FOREIGN KEY' AND (c.table_name = 'fund_deals' AND u.table_name <> 'users' OR u.table_name = 'fund_deals')`,
    );
    expect(fk.rowCount).toBe(0);
  });

  it('صندوق غير معروف وصفقة غير موجودة، ولا دخول بلا جلسة', async () => {
    expect((await api('GET', '/api/funds/usd')).statusCode).toBe(404);
    expect((await cancel('019ae000-0000-7000-8000-000000000000')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/funds/usdt' })).statusCode).toBe(401);
  });
});
