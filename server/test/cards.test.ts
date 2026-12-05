import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { createAccount, createUser, openTestDb, type TestDb } from './helpers.js';

// المرحلة C5: البطاقات والربط. آخر 4 أرقام فقط، لا حذف للبطاقة، والربط مع حسابات PayPal فقط.

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف البطاقات' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
type Link = { id: string; name: string };
type Card = { id: string; kind: string; network: string; holder: string; last4: string; expiry: string; status: string; links: Link[] };
type Row = { id: string; provider: string; name: string; cards: Card[]; receiveLinks: Link[]; details: Record<string, unknown> };
const page = async () => (await api('GET', '/api/cards')).json() as { accounts: Row[]; paypal: Link[] };
const listed = async (accountId: string) => (await page()).accounts.find((a) => a.id === accountId)!;
const cardApp = (provider = 'KAST') => createAccount(db, userId, { provider, currencies: [] });
const paypal = () => createAccount(db, userId, { provider: 'PayPal', currency: 'USD' });
const CARD = { kind: 'افتراضية', network: 'Visa', holder: '  ZAKI   ALMADINA ', last4: '4821', expiry: '08/28', state: 'فعّالة' };
const add = (accountId: string, extra: Record<string, unknown> = {}) => api('POST', `/api/cards/accounts/${accountId}/cards`, { ...CARD, ...extra });

describe('البطاقات', () => {
  it('تُضاف بآخر 4 أرقام فقط وتظهر تحت حسابها', async () => {
    const a = await cardApp();
    const response = await add(a.accountId);
    expect(response.statusCode).toBe(201);
    const row = await listed(a.accountId);
    expect(row.provider).toBe('KAST');
    expect(row.cards).toEqual([
      { id: response.json().id, kind: 'VIRTUAL', network: 'Visa', holder: 'ZAKI ALMADINA', last4: '4821', expiry: '08/28', status: 'ACTIVE', links: [] },
    ]);
  });

  it('رسائل التحقق: لا رقم كامل، والحقول الإلزامية', async () => {
    const a = await cardApp();
    const message = async (extra: Record<string, unknown>) => {
      const response = await add(a.accountId, extra);
      expect(response.statusCode).toBe(400);
      return response.json().error.message as string;
    };
    for (const last4 of ['4111111111111111', '482', '48a1', '']) {
      expect(await message({ last4 })).toBe('اكتب آخر 4 أرقام فقط. لا يُحفظ رقم البطاقة الكامل ولا CVV.');
    }
    expect(await message({ kind: '' })).toBe('اختر نوع البطاقة: افتراضية أو فعلية.');
    expect(await message({ network: 'Amex' })).toBe('اختر شبكة البطاقة: Visa أو Mastercard.');
    expect(await message({ holder: ' ' })).toBe('اكتب الاسم المكتوب على البطاقة.');
    for (const expiry of ['13/28', '2028-08', '']) expect(await message({ expiry })).toBe('اكتب تاريخ الانتهاء بصيغة MM/YY.');
    expect((await add(a.accountId)).statusCode).toBe(201);
    expect(await message({})).toBe('توجد بطاقة بنفس الشبكة وآخر 4 أرقام في هذا الحساب.');
    expect((await listed(a.accountId)).cards).toHaveLength(1);
  });

  it('تُعدَّل بياناتها وحالتها (فعّالة، مجمّدة، ملغاة)', async () => {
    const a = await cardApp('nsave');
    const id = (await add(a.accountId)).json().id as string;
    const edit = await api('PATCH', `/api/cards/${id}`, { kind: 'فعلية', network: 'Mastercard', holder: 'AHMAD ALMADINA', last4: '6612', expiry: '5/27', state: 'مجمّدة' });
    expect(edit.statusCode).toBe(200);
    expect((await listed(a.accountId)).cards[0]).toMatchObject({ kind: 'PHYSICAL', network: 'Mastercard', holder: 'AHMAD ALMADINA', last4: '6612', expiry: '05/27', status: 'FROZEN' });
    expect((await api('PATCH', `/api/cards/${id}`, { ...CARD, state: 'ملغاة' })).statusCode).toBe(200);
    expect((await listed(a.accountId)).cards[0]!.status).toBe('CANCELLED');
  });

  it('لا تُحذف: الملغاة تبقى في السجل، والتطبيق بلا صلاحية حذف', async () => {
    const a = await cardApp();
    const id = (await add(a.accountId, { state: 'ملغاة' })).json().id as string;
    expect((await api('DELETE', `/api/cards/${id}`)).statusCode).toBe(404);
    await expect(db.app.query('DELETE FROM cards WHERE id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    expect((await listed(a.accountId)).cards).toHaveLength(1);
  });

  it('القاعدة: للحساب الذي يدعم البطاقات فقط، ولا تُنقل بين الحسابات، وآخر 4 أرقام فقط', async () => {
    const a = await cardApp();
    const other = await cardApp('nsave');
    const bank = await createAccount(db, userId, { currency: 'USD' });
    const insert = (accountId: string, last4 = '1234') =>
      db.owner.query("INSERT INTO cards (account_id, kind, network, holder_name, last4, exp_month, exp_year) VALUES ($1, 'VIRTUAL', 'Visa', 'X', $2, 1, 2030) RETURNING id", [accountId, last4]);
    await expect(insert(bank.accountId)).rejects.toMatchObject({ code: 'MD030', message: 'هذا الحساب لا يدعم البطاقات.' });
    await expect(insert(a.accountId, '4111111111111111')).rejects.toMatchObject({ code: '23514' });
    const id = (await insert(a.accountId)).rows[0].id;
    await expect(db.owner.query('UPDATE cards SET account_id = $2 WHERE id = $1', [id, other.accountId])).rejects.toMatchObject({ code: 'MD030' });
    expect((await add(bank.accountId)).statusCode).toBe(422);
  });

  it('البطاقات تتبع خاصية الحساب لا نوعه، والإيقاف يخفي الحساب ولا يحذف بطاقاته', async () => {
    // حساب بنكي: لا يظهر، وبعد تفعيل الخاصية يظهر وتُضاف له بطاقة
    const bank = await createAccount(db, userId, { currency: 'USD' });
    expect((await page()).accounts.find((x) => x.id === bank.accountId)).toBeUndefined();
    await db.owner.query('UPDATE accounts SET supports_cards = true WHERE id = $1', [bank.accountId]);
    expect((await add(bank.accountId)).statusCode).toBe(201);
    expect((await listed(bank.accountId)).cards).toHaveLength(1);
    // تطبيق بطاقات أُوقفت خاصيته: يختفي من الصفحة، وتُرفض بطاقة جديدة، وبطاقته باقية
    const a = await cardApp();
    expect((await add(a.accountId)).statusCode).toBe(201);
    await db.owner.query('UPDATE accounts SET supports_cards = false WHERE id = $1', [a.accountId]);
    expect((await page()).accounts.find((x) => x.id === a.accountId)).toBeUndefined();
    expect((await add(a.accountId, { last4: '9999' })).statusCode).toBe(422);
    const kept = await db.owner.query('SELECT count(*)::int AS n FROM cards WHERE account_id = $1', [a.accountId]);
    expect(kept.rows[0].n).toBe(1);
  });
});

describe('الربط مع PayPal', () => {
  it('«تعديل الربط» يستبدل حسابات PayPal المربوطة بالبطاقة', async () => {
    const a = await cardApp();
    const p1 = await paypal();
    const p2 = await paypal();
    const id = (await add(a.accountId)).json().id as string;
    expect((await page()).paypal.map((p) => p.id)).toEqual(expect.arrayContaining([p1.accountId, p2.accountId]));
    expect((await api('POST', `/api/cards/links/card/${id}`, { paypalIds: [p1.accountId, p2.accountId, p1.accountId] })).statusCode).toBe(200);
    expect((await listed(a.accountId)).cards[0]!.links.map((l) => l.id).sort()).toEqual([p1.accountId, p2.accountId].sort());
    expect((await api('POST', `/api/cards/links/card/${id}`, { paypalIds: [p2.accountId] })).statusCode).toBe(200);
    expect((await listed(a.accountId)).cards[0]!.links.map((l) => l.id)).toEqual([p2.accountId]);
    expect((await api('POST', `/api/cards/links/card/${id}`, { paypalIds: [] })).statusCode).toBe(200);
    expect((await listed(a.accountId)).cards[0]!.links).toEqual([]);
  });

  it('حساب استلام الدولار يُربط أيضاً', async () => {
    const a = await cardApp('nsave');
    const p = await paypal();
    expect((await api('POST', `/api/cards/links/receive/${a.accountId}`, { paypalIds: [p.accountId] })).statusCode).toBe(200);
    expect((await listed(a.accountId)).receiveLinks.map((l) => l.id)).toEqual([p.accountId]);
  });

  it('الربط مع حسابات PayPal فقط، في الخادم والقاعدة', async () => {
    const a = await cardApp();
    const bank = await createAccount(db, userId, { currency: 'USD' });
    const id = (await add(a.accountId)).json().id as string;
    const response = await api('POST', `/api/cards/links/card/${id}`, { paypalIds: [bank.accountId] });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.message).toBe('الربط مع حسابات PayPal فقط.');
    expect((await listed(a.accountId)).cards[0]!.links).toEqual([]);
    const p = await paypal();
    await expect(db.owner.query('INSERT INTO card_links (receive_account_id, paypal_account_id) VALUES ($1, $2)', [bank.accountId, p.accountId]))
      .rejects.toMatchObject({ code: 'MD030' });
    await expect(db.owner.query('INSERT INTO card_links (card_id, receive_account_id, paypal_account_id) VALUES ($1, $2, $3)', [id, a.accountId, p.accountId]))
      .rejects.toMatchObject({ code: '23514' });
  });

  it('تحتاج تسجيل دخول', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/cards' })).statusCode).toBe(401);
  });
});
