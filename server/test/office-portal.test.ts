import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { resetPortalLimit } from '../src/offices.js';
import { createAccount, createUser, openTestDb, unique, type TestDb } from './helpers.js';

// المرحلة 4هـ: صفحة المكتب الخارجية. للعرض فقط، بالرمز، وبالصافي دون العمولة.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف صفحة المكتب' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});
beforeEach(() => resetPortalLimit());

afterAll(async () => {
  await app.close();
  await db.close();
});

const api = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
/** فتح الصفحة كما يفتحها المكتب: بلا جلسة. */
const open = (token: unknown) => app.inject({ method: 'POST', url: '/api/portal', payload: { token } as object });
type Portal = { token: string; enabled: boolean; createdAt: string; lastVisit: string | null };
async function office(extra: Record<string, unknown> = {}) {
  const name = unique('مكتب صفحة');
  const response = await api('POST', '/api/offices', { name, phone: '+970 599 000 333', pct: '7', ...extra });
  expect(response.statusCode).toBe(201);
  return { id: response.json().id as string, name };
}
const portalOf = async (id: string) =>
  ((await api('GET', '/api/offices')).json().offices as { id: string; portal: Portal }[]).find((o) => o.id === id)!.portal;
const account = (currency: string, initialBalance: string, provider = 'بنك فلسطين') =>
  createAccount(db, userId, { provider, currency, initialBalance });
const transfer = (payload: unknown) => api('POST', '/api/transfers', payload);

describe('رابط الصفحة', () => {
  it('لكل مكتب جديد رابط برمز طويل عشوائي، والصفحة مفعّلة', async () => {
    const a = await office();
    const b = await office();
    const pa = await portalOf(a.id);
    expect(pa).toMatchObject({ enabled: true, lastVisit: null });
    expect(pa.token).toMatch(/^[0-9a-f]{32}$/);
    expect((await portalOf(b.id)).token).not.toBe(pa.token);
  });

  it('تفتح بلا تسجيل دخول، وتسجّل آخر زيارة', async () => {
    const o = await office({ opening: '1485', side: 'له' });
    const { token } = await portalOf(o.id);
    const response = await open(token);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ name: o.name, currency: 'USD', balance: '1485.0000', openingBalance: '1485.0000', moves: [] });
    expect(response.headers['cache-control']).toBe('no-store');
    expect((await portalOf(o.id)).lastVisit).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  });

  it('معاينة موظف مسجّل الدخول لا تُحسب زيارة من المكتب', async () => {
    const o = await office();
    const { token } = await portalOf(o.id);
    expect((await api('POST', '/api/portal', { token })).statusCode).toBe(200);
    expect((await portalOf(o.id)).lastVisit).toBeNull();
  });

  it('رمز خاطئ أو بصيغة غير صحيحة: «غير متاحة» بلا أي بيانات', async () => {
    for (const token of ['0'.repeat(32), 'abc', '', null, "' OR 1=1 --"]) {
      const response = await open(token);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'هذه الصفحة غير متاحة حالياً. للاستفسار تواصلوا مع مكتب المدينة.' } });
    }
  });

  it('«رابط جديد» يوقف القديم فوراً ويصفّر آخر زيارة', async () => {
    const o = await office();
    const old = (await portalOf(o.id)).token;
    await open(old);
    const renewed = await api('POST', `/api/offices/${o.id}/portal/link`);
    expect(renewed.statusCode).toBe(201);
    const fresh = await portalOf(o.id);
    expect(fresh.token).toBe(renewed.json().token);
    expect(fresh.token).not.toBe(old);
    expect(fresh.lastVisit).toBeNull();
    expect((await open(old)).statusCode).toBe(404);
    expect((await open(fresh.token)).statusCode).toBe(200);
  });

  it('«عرض الصفحة»: الموقوفة لا تفتح، وتعود بالرابط نفسه عند التفعيل', async () => {
    const o = await office();
    const { token } = await portalOf(o.id);
    expect((await api('POST', `/api/offices/${o.id}/portal`, { enabled: false })).statusCode).toBe(200);
    expect((await open(token)).statusCode).toBe(404);
    expect(await portalOf(o.id)).toMatchObject({ token, enabled: false });
    await api('POST', `/api/offices/${o.id}/portal`, { enabled: true });
    expect((await open(token)).statusCode).toBe(200);
  });

  it('المكتب الموقوف تبقى صفحته تفتح', async () => {
    const o = await office({ opening: '50', side: 'عليه' });
    const { token } = await portalOf(o.id);
    await api('POST', `/api/offices/${o.id}/active`, { active: false });
    expect((await open(token)).json()).toMatchObject({ balance: '-50.0000' });
  });

  it('إدارة الرابط تحتاج تسجيل دخول، والرمز لا يُكتب يدوياً', async () => {
    const o = await office();
    const { token } = await portalOf(o.id);
    expect((await app.inject({ method: 'POST', url: `/api/offices/${o.id}/portal/link` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: `/api/offices/${o.id}/portal`, payload: { enabled: false } })).statusCode).toBe(401);
    // القاعدة تولّد الرمز دائماً، مهما أُرسل لها
    await db.owner.query("UPDATE office_portals SET token = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' WHERE office_id = $1", [o.id]);
    const after = (await portalOf(o.id)).token;
    expect(after).not.toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(after).not.toBe(token);
  });

  it('حذف المكتب يحذف صفحته', async () => {
    const o = await office();
    const { token } = await portalOf(o.id);
    expect((await api('DELETE', `/api/offices/${o.id}`)).statusCode).toBe(204);
    expect((await open(token)).statusCode).toBe(404);
  });

  it('حدّ المحاولات: بعد 60 طلباً في الدقيقة يُرفض الباقي', async () => {
    for (let i = 0; i < 60; i += 1) expect((await open('f'.repeat(32))).statusCode).toBe(404);
    const blocked = await open('f'.repeat(32));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.message).toBe('محاولات كثيرة. تُعاد المحاولة بعد دقيقة.');
  });
});

describe('ما يراه المكتب', () => {
  it('الصافي فقط: لا نسبة العمولة، ولا المبلغ قبل الخصم، ولا أسماء حساباتنا', async () => {
    const o = await office({ opening: '100', side: 'له' });
    const paypal = await account('USD', '0', 'PayPal');
    const bank = await account('USD', '5000');
    const ils = await account('ILS', '9000');
    const eur = await account('EUR', '0', 'PayPal');
    // 2,000 عبر PayPal − 7% = 1,860، وسلّمنا 1,000 لشخص آخر من رصيده
    const first = await transfer({ from: { officeId: o.id, accountId: paypal.id, amount: '2000' }, to: { name: 'يوسف النجار', accountId: bank.id, amount: '1000' }, officeUse: 'part' });
    // سلّمنا للمكتب نفسه 650 شيكل بسعر 3.25 = 200
    await transfer({ from: { officeId: o.id }, to: { officeId: o.id, accountId: ils.id, amount: '650' }, officeMode: 'bal', officeRate: '3.25' });
    // 1,000 يورو عبر PayPal − 7% = 930 يورو ÷ 0.93 = 1,000
    await transfer({ from: { officeId: o.id, accountId: eur.id, amount: '1000' }, to: {}, officeUse: 'bal', officeInRate: '0.93' });
    // حوالة ملغاة لا تظهر
    const cancelled = await transfer({ from: { officeId: o.id, accountId: paypal.id, amount: '500' }, to: {}, officeUse: 'bal' });
    await api('POST', `/api/transfers/${cancelled.json().id}/cancel`, { reason: 'خطأ' });

    const response = await open((await portalOf(o.id)).token);
    const page = response.json();
    expect(page.balance).toBe('1760.0000');
    expect(page.moves).toEqual([
      { kind: 'in', date: page.today, number: first.json().number, amount: '1860.0000', other: null, otherCurrency: null, rate: null, via: 'PayPal', party: null },
      { kind: 'out', date: page.today, number: first.json().number, amount: '1000.0000', other: null, otherCurrency: null, rate: null, via: 'بنك فلسطين', party: 'يوسف النجار' },
      { kind: 'out', date: page.today, number: expect.any(String), amount: '200.0000', other: '650.0000', otherCurrency: 'ILS', rate: '3.25', via: 'بنك فلسطين', party: null },
      { kind: 'in', date: page.today, number: expect.any(String), amount: '1000.0000', other: '930.0000', otherCurrency: 'EUR', rate: '0.93', via: 'PayPal', party: null },
    ]);
    // لا شيء من العمولة أو المبلغ قبل الخصم أو أسماء الحسابات في الرد كله
    const raw = response.body;
    for (const hidden of ['2000', '140', '"pct"', 'commission', 'gross', '"7"', '70.0000', 'حساب-', 'phone', 'portal', 'token']) {
      expect(raw).not.toContain(hidden);
    }
    // والرصيد يطابق كشف المكتب عندنا
    const inside = ((await api('GET', '/api/offices')).json().offices as { id: string; balance: string }[]).find((x) => x.id === o.id)!;
    expect(inside.balance).toBe(page.balance);
  });
});
