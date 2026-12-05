import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { createAccount, createUser, openTestDb, type TestDb } from './helpers.js';

// المرحلة A5: حدود الحسابات. تنبيه فقط بلا منع، والحد للحساب كله بعملة تُختار من عملاته.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف الحدود' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const api = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
type Limit = { period: string; direction: string; max: string | null; used: string; approximate: boolean; unpriced: string[] };
type Row = { id: string; name: string; providerType: string; limitCurrency: string | null; state: string; threshold: number; mode: string; weekStart: string; limits: Limit[] };
const listed = async (accountId: string) => ((await api('GET', '/api/limits')).json().accounts as Row[]).find((a) => a.id === accountId);
const save = (accountId: string, body: Record<string, unknown>) => api('POST', `/api/limits/${accountId}`, body);
const jerusalem = (daysAgo: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(Date.now() - daysAgo * 86_400_000))
    .replace(' ', 'T');

/** حساب بعملاته، برصيد افتتاحي بتاريخ قديم ليقبل عمليات بتاريخ سابق. */
async function account(currencies: [string, string][], provider = 'بنك فلسطين') {
  const created = await createAccount(db, userId, { provider, currencies });
  await db.owner.query('UPDATE account_currencies SET opening_date = current_date - 90 WHERE account_id = $1', [created.accountId]);
  return created;
}
const walk = { name: 'طرف عابر' };
const transfer = (inId: string, inAmount: string, outId: string, outAmount: string, at?: string) =>
  api('POST', '/api/transfers', { from: { ...walk, accountId: inId, amount: inAmount }, to: { ...walk, accountId: outId, amount: outAmount }, ...(at ? { at } : {}) });

/**
 * المستعمل من حدود حساب بأسعار محدّدة. داخل transaction تُلغى في النهاية وبتاريخ سعر بعيد،
 * فلا تتأثر بأسعار ملفات الاختبار الأخرى ولا تؤثر فيها.
 */
async function usage(accountId: string, rates: Record<string, string>, drop: string[] = []) {
  const client = await db.owner.connect();
  try {
    await client.query('BEGIN');
    for (const currency of drop) await client.query('DELETE FROM exchange_rates WHERE currency = $1', [currency]);
    for (const [currency, rate] of Object.entries(rates)) {
      await client.query("INSERT INTO exchange_rates (currency, rate_date, usd_rate, source) VALUES ($1, '2099-01-01', $2, 'test')", [currency, rate]);
    }
    const result = await client.query<{ period: string; direction: string; used: string; approximate: boolean; unpriced: string[] }>(
      `SELECT period::text, direction::text, used_amount::text AS used, approximate, unpriced
       FROM v_account_limit_usage WHERE account_id = $1 ORDER BY period, direction`,
      [accountId],
    );
    return Object.fromEntries(result.rows.map((row) => [row.period + row.direction, row]));
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
const ALL = [
  { period: 'd', direction: 'both', max: '2000' },
  { period: 'w', direction: 'both', max: '10000' },
  { period: 'm', direction: 'out', max: '50,000' },
];

describe('تسجيل الليميت', () => {
  it('الحساب بلا ليميت مسجّل يظهر «غير معرّف»', async () => {
    const a = await account([['USD', '0']]);
    expect(await listed(a.accountId)).toMatchObject({ state: 'unknown', threshold: 80, mode: 'cal', weekStart: 'sat', limits: [] });
  });

  it('يُحفظ بفتراته واتجاهاته ونسبة التنبيه وطريقة الاحتساب، والحفظ يستبدل ما قبله', async () => {
    const a = await account([['USD', '0']]);
    expect((await save(a.accountId, { state: 'has', threshold: 90, mode: 'cal', weekStart: 'mon', rows: [...ALL, { period: 'w', direction: 'out', max: '' }] })).statusCode).toBe(200);
    expect(await listed(a.accountId)).toMatchObject({
      state: 'has', threshold: 90, mode: 'cal', weekStart: 'mon',
      limits: [
        { period: 'd', direction: 'both', max: '2000.00', used: '0.00', approximate: false, unpriced: [] },
        { period: 'w', direction: 'both', max: '10000.00' },
        // المبلغ الفارغ = «غير معرّف» لهذه الفترة
        { period: 'w', direction: 'out', max: null },
        { period: 'm', direction: 'out', max: '50000.00' },
      ],
    });
    expect((await save(a.accountId, { state: 'has', rows: [{ period: 'd', direction: 'out', max: '500' }] })).statusCode).toBe(200);
    expect((await listed(a.accountId))!.limits).toMatchObject([{ period: 'd', direction: 'out', max: '500.00' }]);
    // «لا يوجد ليميت» يمسح الحدود
    expect((await save(a.accountId, { state: 'none', rows: ALL })).statusCode).toBe(200);
    expect(await listed(a.accountId)).toMatchObject({ state: 'none', limits: [] });
  });

  it('رسائل التحقق بنصوص اللوحة', async () => {
    const a = await account([['USD', '0']]);
    const message = async (body: Record<string, unknown>) => {
      const response = await save(a.accountId, body);
      expect(response.statusCode).toBe(400);
      return response.json().error.message as string;
    };
    expect(await message({ state: 'has', rows: [] })).toBe('أضف حداً واحداً على الأقل، أو اختر «غير معرّف» أو «لا يوجد ليميت».');
    expect(await message({ state: 'has', rows: [ALL[0], ALL[0]] })).toBe('يوجد ليميت مكرر لنفس الفترة والاتجاه.');
    for (const max of ['0', '-5', 'abc']) {
      expect(await message({ state: 'has', rows: [{ period: 'd', direction: 'both', max }] })).toBe('مبلغ الحد يجب أن يكون أكبر من صفر، أو يُترك فارغاً إذا كان غير معرّف.');
    }
    expect(await message({ state: 'has', threshold: 50, rows: ALL })).toBe('نسبة التنبيه 70% أو 80% أو 90%.');
    expect((await save('00000000-0000-4000-8000-000000000000', { state: 'none' })).statusCode).toBe(404);
  });

  it('الليميت يتبع خاصية الحساب لا نوعه: ما لا يدعمه لا يظهر في القائمة، والقاعدة ترفض', async () => {
    // منصة USDT: بلا ليميت افتراضياً
    const usdt = await account([['USDT', '0']], 'Binance');
    expect(await listed(usdt.accountId)).toBeUndefined();
    const response = await save(usdt.accountId, { state: 'has', rows: ALL });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toBe('هذا الحساب لا يدعم الليميت.');
    // بعد تفعيل الخاصية يظهر ويُسجَّل له حد بعملته
    await db.owner.query('UPDATE accounts SET supports_limits = true WHERE id = $1', [usdt.accountId]);
    expect((await save(usdt.accountId, { state: 'has', currency: 'USDT', rows: ALL })).statusCode).toBe(200);
    expect(await listed(usdt.accountId)).toMatchObject({ state: 'has', limitCurrency: 'USDT' });
  });

  it('إيقاف «يدعم الليميت» يخفي الحساب ولا يحذف حدوده المسجّلة', async () => {
    const a = await account([['USD', '0']]);
    expect((await save(a.accountId, { state: 'has', rows: ALL })).statusCode).toBe(200);
    await db.owner.query('UPDATE accounts SET supports_limits = false WHERE id = $1', [a.accountId]);
    expect(await listed(a.accountId)).toBeUndefined();
    const kept = await db.owner.query('SELECT count(*)::int AS n FROM account_limits WHERE account_id = $1', [a.accountId]);
    expect(kept.rows[0].n).toBe(ALL.length);
    await db.owner.query('UPDATE accounts SET supports_limits = true WHERE id = $1', [a.accountId]);
    expect((await listed(a.accountId))!.limits).toHaveLength(ALL.length);
  });

  it('القاعدة: «يدعم الليميت» لا يُفعَّل لحساب بلا عملات', async () => {
    const card = await createAccount(db, userId, { provider: 'KAST', currencies: [] });
    await expect(db.owner.query('UPDATE accounts SET supports_limits = true WHERE id = $1', [card.accountId]))
      .rejects.toMatchObject({ code: 'MD029', message: 'لا يُفعَّل الليميت لحساب بلا عملات.' });
  });

  it('القاعدة: لا حدود على حساب «غير معرّف»، ولا حد مكرر أو غير موجب', async () => {
    const a = await account([['USD', '0']]);
    await save(a.accountId, { state: 'unknown' });
    const insert = (max: string) => db.owner.query("INSERT INTO account_limits (account_id, period, direction, max_amount) VALUES ($1, 'D', 'BOTH', $2)", [a.accountId, max]);
    await expect(insert('100')).rejects.toMatchObject({ code: 'MD029' });
    await save(a.accountId, { state: 'has', rows: [{ period: 'd', direction: 'both', max: '100' }] });
    await expect(insert('100')).rejects.toMatchObject({ code: '23505' });
    await expect(db.owner.query('UPDATE account_limits SET max_amount = 0 WHERE account_id = $1', [a.accountId])).rejects.toMatchObject({ code: '23514' });
  });
});

describe('المستعمل من الحد', () => {
  it('«الدخول والخروج» عداد واحد، و«الخروج فقط» يحسب الخارج. الملغاة لا تُحسب', async () => {
    const a = await account([['USD', '5000']]);
    const other = await account([['USD', '5000']]);
    await save(a.accountId, { state: 'has', rows: ALL });
    // دخل 300 وخرج 200
    expect((await transfer(a.id, '300', other.id, '50')).statusCode).toBe(201);
    expect((await transfer(other.id, '10', a.id, '200')).statusCode).toBe(201);
    const cancelled = await transfer(other.id, '10', a.id, '900');
    await api('POST', `/api/transfers/${cancelled.json().id}/cancel`, { reason: 'خطأ' });
    expect((await listed(a.accountId))!.limits).toMatchObject([
      { period: 'd', direction: 'both', used: '500.00', approximate: false },
      { period: 'w', direction: 'both', used: '500.00' },
      { period: 'm', direction: 'out', used: '200.00' },
    ]);
  });

  it('النقل الداخلي: خروج من المصدر بالمبلغ، ودخول إلى الوجهة بالصافي بعد الخصم', async () => {
    const source = await account([['USD', '5000']]);
    const destination = await account([['USD', '0']]);
    for (const acc of [source, destination]) await save(acc.accountId, { state: 'has', rows: [{ period: 'd', direction: 'both', max: '9000' }, { period: 'd', direction: 'out', max: '9000' }] });
    expect((await api('POST', '/api/internal-transfers', { sourceId: source.id, destinationId: destination.id, amount: '1000', discount: '15' })).statusCode).toBe(201);
    expect((await listed(source.accountId))!.limits.map((l) => l.used)).toEqual(['1000.00', '1000.00']);
    expect((await listed(destination.accountId))!.limits.map((l) => l.used)).toEqual(['985.00', '0.00']);
  });

  it('المصروف يُحسب خروجاً من الحد مثل الحوالة الصادرة، والملغى لا يُحسب', async () => {
    const a = await account([['USD', '5000']]);
    expect((await save(a.accountId, { state: 'has', rows: [
      { period: 'd', direction: 'both', max: '2000' }, { period: 'm', direction: 'out', max: '50000' },
    ] })).statusCode).toBe(200);
    const pageData = (await api('GET', '/api/expenses')).json() as { today: string; categories: { id: string; name: string; types: { id: string; name: string }[] }[] };
    const home = pageData.categories.find((c) => c.name === 'البيت')!;
    const expense = (amount: string, date = pageData.today) =>
      api('POST', '/api/expenses', { categoryId: home.id, typeId: home.types[0]!.id, date, accountCurrencyId: a.currencies.USD, amount });
    const first = await expense('300');
    expect(first.statusCode, first.body).toBe(201);
    let used = await usage(a.accountId, {});
    expect(used.DBOTH).toMatchObject({ used: '300.00', approximate: false });
    expect(used.MOUT).toMatchObject({ used: '300.00' });
    // مع حوالة صادرة: العداد واحد
    const other = await account([['USD', '0']]);
    expect((await transfer(other.currencies.USD!, '10', a.currencies.USD!, '200')).statusCode).toBe(201);
    used = await usage(a.accountId, {});
    expect(used.DBOTH!.used).toBe('500.00');
    expect(used.MOUT!.used).toBe('500.00');
    // مصروف بتاريخ أمس: خارج اليومي وداخل الشهري إن كان في الشهر نفسه
    const yesterday = jerusalem(1).slice(0, 10);
    expect((await expense('50', yesterday)).statusCode).toBe(201);
    used = await usage(a.accountId, {});
    expect(used.DBOTH!.used).toBe('500.00');
    expect(used.MOUT!.used).toBe(yesterday.slice(0, 7) === pageData.today.slice(0, 7) ? '550.00' : '500.00');
    // الملغى لا يُحسب
    expect((await api('POST', `/api/expenses/${first.json().id}/cancel`, { reason: 'اختبار' })).statusCode).toBe(200);
    expect((await usage(a.accountId, {})).DBOTH!.used).toBe('200.00');
  });

  it('عملة الحد من عملات الحساب: الدولار إن وُجد، وإلا أول عملة، ولا تُقبل عملة من خارجه', async () => {
    const bank = await account([['ILS', '0'], ['USD', '0']]);
    const wallet = await account([['EGP', '0']], 'Vodafone Cash');
    const rows = [{ period: 'm', direction: 'both', max: '200000' }];
    await save(bank.accountId, { state: 'has', rows });
    await save(wallet.accountId, { state: 'has', rows });
    expect((await listed(bank.accountId))!.limitCurrency).toBe('USD');
    expect((await listed(wallet.accountId))!.limitCurrency).toBe('EGP');
    await save(bank.accountId, { state: 'has', currency: 'ILS', rows });
    expect((await listed(bank.accountId))!.limitCurrency).toBe('ILS');
    const foreign = await save(wallet.accountId, { state: 'has', currency: 'USD', rows });
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().error.message).toBe('عملة الحد تُختار من عملات الحساب نفسه.');
    await expect(db.owner.query("UPDATE account_limit_settings SET currency = 'USD' WHERE account_id = $1", [wallet.accountId]))
      .rejects.toMatchObject({ code: 'MD029', message: 'عملة الحد تُختار من عملات الحساب نفسه.' });
  });

  it('حركات عملة الحد تُحسب كما هي بلا تحويل ولا حاجة لأي سعر', async () => {
    const wallet = await account([['EGP', '500000']], 'Vodafone Cash');
    const other = await account([['USD', '5000']]);
    await save(wallet.accountId, { state: 'has', rows: [{ period: 'm', direction: 'both', max: '200000' }] });
    expect((await transfer(other.id, '1', wallet.id, '164000')).statusCode).toBe(201);
    // حتى بلا سعر محفوظ للجنيه: 164,000 جنيه من 200,000
    expect((await usage(wallet.accountId, {}, ['EGP'])).MBOTH).toMatchObject({ used: '164000.00', approximate: false, unpriced: [] });
  });

  it('حد بغير الدولار: العملات الأخرى تُحوَّل لعملة الحد', async () => {
    const a = await account([['ILS', '9000'], ['USD', '5000']]);
    const other = await account([['USD', '5000']]);
    await save(a.accountId, { state: 'has', currency: 'ILS', rows: [{ period: 'd', direction: 'out', max: '5000' }] });
    expect((await transfer(other.id, '1', a.currencies.ILS!, '1000')).statusCode).toBe(201);
    expect((await transfer(other.id, '1', a.currencies.USD!, '100')).statusCode).toBe(201);
    // 1,000 شيكل كما هي + 100 دولار ÷ 0.25 = 1,400 شيكل
    expect((await usage(a.accountId, { ILS: '0.25' })).DOUT).toMatchObject({ used: '1400.00', approximate: true, unpriced: [] });
    // عملة الحد نفسها بلا سعر: الدولار لا يمكن تحويله إليها، فيُذكر ولا يُحسب
    expect((await usage(a.accountId, {}, ['ILS'])).DOUT).toMatchObject({ used: '1000.00', approximate: false, unpriced: ['USD'] });
  });

  it('حد بالدولار: عملات الحساب الأخرى تُحوَّل للدولار بالسعر التقريبي، ويُعلَّم المستعمل «تقريبي»', async () => {
    const a = await account([['USD', '5000'], ['ILS', '9000'], ['JOD', '0']]);
    const other = await account([['USD', '5000']]);
    await save(a.accountId, { state: 'has', rows: [{ period: 'd', direction: 'both', max: '2000' }, { period: 'd', direction: 'out', max: '2000' }] });
    // خرج 100 دولار و1,000 شيكل، ودخل 50 ديناراً
    expect((await transfer(other.id, '1', a.currencies.USD!, '100')).statusCode).toBe(201);
    expect((await transfer(other.id, '1', a.currencies.ILS!, '1000')).statusCode).toBe(201);
    expect((await transfer(a.currencies.JOD!, '50', other.id, '1')).statusCode).toBe(201);
    const used = await usage(a.accountId, { ILS: '0.25', JOD: '1.4' });
    // 100 + 1,000 × 0.25 + 50 × 1.4 = 420، والخروج فقط 350
    expect(used.DBOTH).toMatchObject({ used: '420.00', approximate: true, unpriced: [] });
    expect(used.DOUT).toMatchObject({ used: '350.00', approximate: true });
  });

  it('عملة بلا سعر لا تُحسب وتُذكر، والدولار وحده ليس تقريبياً', async () => {
    const a = await account([['USD', '5000'], ['JOD', '500']]);
    const other = await account([['USD', '5000']]);
    await save(a.accountId, { state: 'has', rows: [{ period: 'd', direction: 'out', max: '2000' }] });
    expect((await transfer(other.id, '1', a.currencies.USD!, '100')).statusCode).toBe(201);
    expect((await usage(a.accountId, {})).DOUT).toMatchObject({ used: '100.00', approximate: false, unpriced: [] });
    expect((await transfer(other.id, '1', a.currencies.JOD!, '70')).statusCode).toBe(201);
    expect((await usage(a.accountId, {}, ['JOD'])).DOUT).toMatchObject({ used: '100.00', approximate: false, unpriced: ['JOD'] });
  });

  it('التقويمي: اليوم والأسبوع من بدايته المختارة والشهر الحالي', async () => {
    const other = await account([['USD', '9000']]);
    // أيام مضت منذ بداية الأسبوع، بتوقيت القدس
    const dow = new Date(`${jerusalem(0).slice(0, 10)}T12:00:00Z`).getUTCDay();
    const dayOfMonth = Number(jerusalem(0).slice(8, 10));
    for (const [weekStart, startDow] of [['sat', 6], ['sun', 0], ['mon', 1]] as const) {
      const a = await account([['USD', '9000']]);
      await save(a.accountId, { state: 'has', mode: 'cal', weekStart, rows: [{ period: 'd', direction: 'out', max: '5000' }, { period: 'w', direction: 'out', max: '5000' }, { period: 'm', direction: 'out', max: '5000' }] });
      expect((await transfer(other.id, '1', a.id, '100')).statusCode).toBe(201);
      expect((await transfer(other.id, '1', a.id, '40', jerusalem(1))).statusCode).toBe(201);
      expect((await transfer(other.id, '1', a.id, '7', jerusalem(40))).statusCode).toBe(201);
      const sinceWeekStart = (dow - startDow + 7) % 7;
      expect((await listed(a.accountId))!.limits.map((l) => l.used)).toEqual([
        '100.00',
        sinceWeekStart >= 1 ? '140.00' : '100.00',
        dayOfMonth >= 2 ? '140.00' : '100.00',
      ]);
    }
  });

  it('المتحرك: آخر 24 ساعة و7 أيام و30 يوماً من الآن', async () => {
    const a = await account([['USD', '9000']]);
    const other = await account([['USD', '9000']]);
    await save(a.accountId, { state: 'has', mode: 'roll', rows: [{ period: 'd', direction: 'out', max: '5000' }, { period: 'w', direction: 'out', max: '5000' }, { period: 'm', direction: 'out', max: '5000' }] });
    for (const [amount, daysAgo] of [['100', 0], ['40', 3], ['7', 20], ['900', 45]] as const) {
      expect((await transfer(other.id, '1', a.id, amount, daysAgo ? jerusalem(daysAgo) : undefined)).statusCode).toBe(201);
    }
    expect((await listed(a.accountId))!.limits.map((l) => l.used)).toEqual(['100.00', '140.00', '147.00']);
  });

  it('تنبيه فقط: العملية التي تتجاوز الحد تُحفظ', async () => {
    const a = await account([['USD', '9000']]);
    const other = await account([['USD', '9000']]);
    await save(a.accountId, { state: 'has', rows: [{ period: 'd', direction: 'out', max: '100' }] });
    expect((await transfer(other.id, '1', a.id, '5000')).statusCode).toBe(201);
    expect((await api('POST', '/api/internal-transfers', { sourceId: a.id, destinationId: other.id, amount: '1000' })).statusCode).toBe(201);
    expect((await listed(a.accountId))!.limits[0]).toMatchObject({ max: '100.00', used: '6000.00' });
  });
});
