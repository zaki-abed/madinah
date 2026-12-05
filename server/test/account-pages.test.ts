import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, openTestDb, providerId, unique, type TestDb } from './helpers.js';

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

const get = (url: string) => app.inject({ method: 'GET', url, cookies });

/** حركة على الجدول التجريبي بتاريخ محدد. */
const moveOn = (accountCurrencyId: string, amount: string, date: string) =>
  withTransaction(db.app, userId, (client) =>
    client.query("INSERT INTO test_movements (account_currency_id, amount, moved_at) VALUES ($1, $2, ($3 || ' 12:00 Asia/Jerusalem')::timestamptz)", [
      accountCurrencyId, amount, date,
    ]),
  );

interface Statement {
  currency: string;
  opening: { date: string; balance: string };
  rows: { date: string; title: string; kind: string; amount: string; balance: string }[];
  totals: { debit: string; credit: string; count: number };
  closing: { date: string; balance: string };
}
const statement = async (id: string, query = '') => (await get(`/api/account-currencies/${id}/statement${query}`)).json() as Statement;

describe('صفحات الأنواع', () => {
  it('تتطلب جلسة، والصفحة غير المعروفة 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/account-pages/banks' })).statusCode).toBe(401);
    expect((await get('/api/account-pages/cash')).statusCode).toBe(404);
  });

  it('صفحة البنوك: بيانات الحساب بتسميات قالبه، وأرصدته ووثائقه وملاحظاته', async () => {
    const name = unique('حساب المكتب');
    const created = await app.inject({
      method: 'POST', url: '/api/accounts', cookies,
      payload: {
        providerId: await providerId(db, 'بنك فلسطين'), name, responsibleId: userId,
        details: { branch: 'المغازي', acctType: 'جاري', holder: 'مكتب المدينة', accNo: '0400991', iban_ILS: 'PS35PALS000000000400400991702' },
        currencies: [{ currency: 'ILS', initialBalance: '12000' }],
        documents: [{ type: 'هوية', holder: 'أحمد', expiry: '2030-01-05', note: 'قُدّمت عند فتح الحساب' }],
        note: 'حساب المكتب الرئيسي',
      },
    });
    expect(created.statusCode).toBe(201);
    const page = (await get('/api/account-pages/banks')).json() as {
      accounts: { id: string; provider: string; name: string; status: string; fields: { label: string; value: string; copy: boolean; en: boolean }[]; currencies: { currency: string; balance: string }[]; documents: unknown[]; notes: string[] }[];
      totals: { currency: string; total: string }[];
    };
    const account = page.accounts.find((a) => a.id === created.json().id)!;
    expect(account).toMatchObject({ provider: 'بنك فلسطين', name, status: 'ACTIVE' });
    expect(account.fields.map((f) => [f.label, f.value, f.copy])).toEqual([
      ['البنك', 'بنك فلسطين', true],
      ['الفرع', 'المغازي', true],
      ['نوع الحساب', 'جاري', true],
      ['اسم صاحب الحساب', 'مكتب المدينة', true],
      ['رقم الحساب', '0400991', true],
      ['IBAN الشيكل', 'PS35PALS000000000400400991702', true],
      ['المسؤول عنه في المكتب', 'أحمد', false],
    ]);
    expect(account.currencies.map((c) => [c.currency, c.balance])).toEqual([['ILS', '12000.0000']]);
    expect(account.documents).toMatchObject([{ type: 'هوية', holder: 'أحمد', expiry: '2030-01-05', note: 'قُدّمت عند فتح الحساب' }]);
    expect(account.notes).toEqual(['حساب المكتب الرئيسي']);

    const expected = await db.app.query<{ total: string }>(
      `SELECT sum(b.balance)::numeric(18,4)::text AS total FROM v_account_currency_balances b
       JOIN accounts a ON a.id = b.account_id JOIN providers p ON p.id = a.provider_id WHERE p.type = 'BANK' AND b.currency = 'ILS'`,
    );
    expect(page.totals.find((t) => t.currency === 'ILS')!.total).toBe(expected.rows[0]!.total);
    // كل صفحة تعرض حسابات نوعها فقط
    expect(page.accounts.every((a) => ['بنك فلسطين', 'البنك العربي'].includes(a.provider) || !['PayPal', 'Binance', 'KAST'].includes(a.provider))).toBe(true);
    const wallets = (await get('/api/account-pages/palestinian-wallets')).json().accounts as { id: string }[];
    expect(wallets.some((a) => a.id === account.id)).toBe(false);
  });

  it('Cash Plus من منصات USDT: يظهر في صفحتها، ولا صفحة مستقلة له', async () => {
    const mine = await createAccount(db, userId, { provider: 'Cash Plus', currencies: [['USDT', '500']] });
    const page = (await get('/api/account-pages/usdt-platforms')).json().accounts as { id: string; provider: string }[];
    expect(page.some((a) => a.id === mine.accountId && a.provider === 'Cash Plus')).toBe(true);
    expect((await get('/api/account-pages/cash-plus')).statusCode).toBe(404);
  });
});

describe('عرض صفحات الحسابات كما في لوحاتها (قرارات 05/12/2026 رقم 17 و20)', () => {
  it('السطر الأول: لا «الجهة» في المحافظ، و«المنصة» مع «نسخ» في منصات USDT', async () => {
    const wallet = await createAccount(db, userId, { provider: 'Vodafone Cash', currencies: [['EGP', '0']] });
    const pal = await createAccount(db, userId, { provider: 'PalPay', currencies: [['ILS', '0']] });
    const crypto = await createAccount(db, userId, { provider: 'Binance', currencies: [['USDT', '0']] });
    type Page = { accounts: { id: string; fields: { label: string; value: string; copy: boolean }[] }[] };
    const first = async (page: string, id: string) => ((await get(`/api/account-pages/${page}`)).json() as Page).accounts.find((a) => a.id === id)!.fields[0]!;
    expect((await first('egyptian-wallets', wallet.accountId)).label).toBe('المسؤول عنه في المكتب');
    expect((await first('palestinian-wallets', pal.accountId)).label).toBe('المسؤول عنه في المكتب');
    expect(await first('usdt-platforms', crypto.accountId)).toMatchObject({ label: 'المنصة', value: 'Binance', copy: true });
  });

  it('سطر النقل الداخلي: الطرف الآخر ورقم العملية، والمبلغ قبل الخصم والخصم في سطر الوجهة فقط', async () => {
    const source = await createAccount(db, userId, { currency: 'USD', initialBalance: '5000' });
    const destination = await createAccount(db, userId, { currency: 'USD', initialBalance: '0' });
    const number = await withTransaction(db.app, userId, async (client) => {
      const group = await client.query<{ id: string; number: string }>("INSERT INTO operation_groups (kind) VALUES ('INTERNAL_TRANSFER') RETURNING id, number");
      await client.query(
        `INSERT INTO transfers (group_id, type, amount, currency, commission, source_account_currency_id, destination_account_currency_id)
         VALUES ($1, 'INTERNAL', 1000, 'USD', 20, $2, $3)`,
        [group.rows[0]!.id, source.id, destination.id],
      );
      return group.rows[0]!.number;
    });
    type Row = { amount: string; transfer: { type: string; number: string; party: string; gross: string | null; discount: string | null; fromOffice: boolean; hasDebt: boolean; profit: string | null } | null };
    const out = ((await statement(source.id)).rows as unknown as Row[])[0]!;
    expect(out.amount).toBe('-1000.0000');
    expect(out.transfer).toMatchObject({ type: 'INTERNAL', number, gross: null, discount: null, fromOffice: false, hasDebt: false, profit: null });
    expect(out.transfer!.party).toMatch(/^بنك فلسطين – /);
    const into = ((await statement(destination.id)).rows as unknown as Row[])[0]!;
    expect(into.amount).toBe('980.0000');
    expect(into.transfer).toMatchObject({ type: 'INTERNAL', number, gross: '1000.0000', discount: '20.0000' });
    // القيد نفسه لم يتغير: الوصف للعرض فقط
    expect(await balanceOf(db, destination.id)).toBe('980.0000');
  });

  it('حركة ليست حوالة: بلا أجزاء وصف، وتبقى بوصف القيد', async () => {
    const account = await createAccount(db, userId, { initialBalance: '100' });
    await moveOn(account.id, '50', '2026-11-02');
    expect(((await statement(account.id)).rows[0] as unknown as { transfer: unknown }).transfer).toBeNull();
  });
});

describe('كشف الحساب', () => {
  it('الرصيد الافتتاحي أول سطر، والرصيد الجاري = الافتتاحي + القيود بالترتيب', async () => {
    const account = await createAccount(db, userId, { currency: 'USD', initialBalance: '1000' });
    await moveOn(account.id, '250.50', '2026-10-05');
    await moveOn(account.id, '-100', '2026-10-20');
    await moveOn(account.id, '40', '2026-11-03');

    const all = await statement(account.id);
    expect(all.currency).toBe('USD');
    expect(all.opening.balance).toBe('1000.0000');
    expect(all.rows.map((r) => [r.date, r.amount, r.balance])).toEqual([
      ['2026-10-05', '250.5000', '1250.5000'],
      ['2026-10-20', '-100.0000', '1150.5000'],
      ['2026-11-03', '40.0000', '1190.5000'],
    ]);
    expect(all.rows[0]).toMatchObject({ title: 'حركة اختبار', kind: 'حوالة' });
    expect(all.totals).toEqual({ debit: '100.0000', credit: '290.5000', count: 3 });
    expect(all.closing.balance).toBe('1190.5000');
    const view = await db.app.query<{ balance: string }>('SELECT balance::text FROM v_account_currency_balances WHERE account_currency_id = $1', [account.id]);
    expect(all.closing.balance).toBe(view.rows[0]!.balance);
  });

  it('فترة محددة: رصيد أول الفترة = ما قبلها، والإجماليات للفترة فقط', async () => {
    const account = await createAccount(db, userId, { currency: 'USD', initialBalance: '1000' });
    await moveOn(account.id, '250', '2026-10-05');
    await moveOn(account.id, '-100', '2026-10-20');
    await moveOn(account.id, '40', '2026-11-03');

    const october = await statement(account.id, '?from=2026-10-10&to=2026-10-31');
    expect(october.opening).toEqual({ date: '2026-10-10', balance: '1250.0000' });
    expect(october.rows.map((r) => [r.date, r.balance])).toEqual([['2026-10-20', '1150.0000']]);
    expect(october.totals).toEqual({ debit: '100.0000', credit: '0.0000', count: 1 });
    expect(october.closing).toEqual({ date: '2026-10-31', balance: '1150.0000' });

    const empty = await statement(account.id, '?from=2026-12-01');
    expect(empty.rows).toEqual([]);
    expect(empty.opening.balance).toBe('1190.0000');
    expect(empty.closing.balance).toBe('1190.0000');
    expect(empty.totals).toEqual({ debit: '0.0000', credit: '0.0000', count: 0 });
  });

  it('حساب بلا حركات: الرصيد الافتتاحي فقط بتاريخه', async () => {
    const account = await createAccount(db, userId, { currency: 'ILS', initialBalance: '75' });
    await db.app.query("UPDATE account_currencies SET opening_date = '2026-09-01' WHERE id = $1", [account.id]);
    const result = await statement(account.id);
    expect(result.opening).toEqual({ date: '2026-09-01', balance: '75.0000' });
    expect(result.rows).toEqual([]);
    expect(result.closing.balance).toBe('75.0000');
  });

  it('الحركة الملغاة تخرج من الكشف', async () => {
    const account = await createAccount(db, userId, { currency: 'USD', initialBalance: '10' });
    await moveOn(account.id, '5', '2026-10-05');
    const movement = await db.app.query<{ id: string }>('SELECT id FROM test_movements WHERE account_currency_id = $1', [account.id]);
    await withTransaction(db.app, userId, (client) =>
      client.query("UPDATE test_movements SET cancelled_at = now(), cancel_reason = 'خطأ' WHERE id = $1", [movement.rows[0]!.id]),
    );
    const result = await statement(account.id);
    expect(result.rows).toEqual([]);
    expect(result.closing.balance).toBe('10.0000');
  });

  it('مدخلات غير صالحة', async () => {
    expect((await get('/api/account-currencies/not-a-uuid/statement')).statusCode).toBe(400);
    expect((await get('/api/account-currencies/01938f4e-0000-7000-8000-000000000000/statement')).statusCode).toBe(404);
    const account = await createAccount(db, userId);
    expect((await get(`/api/account-currencies/${account.id}/statement?from=10/2026`)).statusCode).toBe(400);
  });
});

// القرارات 27–30 (05/12/2026): خصائص الحساب في صفحته، وسجل التعديلات من سجل التدقيق.
describe('تبويب «الحساب»', () => {
  const as = <T>(work: (client: import('pg').PoolClient) => Promise<T>) => withTransaction(db.app, userId, work);
  const changes = async (id: string) =>
    ((await get(`/api/accounts/${id}/changes`)).json().changes as { date: string; time: string; what: string; detail: string; by: string }[]);

  it('الصفحة تعيد خصائص الحساب وعدد بطاقاته', async () => {
    const bank = await createAccount(db, userId, { currency: 'USD' });
    const wallet = await createAccount(db, userId, { provider: 'Vodafone Cash', currency: 'EGP' });
    const find = async (page: string, id: string) =>
      ((await get(`/api/account-pages/${page}`)).json().accounts as { id: string; supports: unknown; cards: number }[]).find((a) => a.id === id)!;
    expect(await find('banks', bank.accountId)).toMatchObject({ supports: { documents: true, limits: true, cards: false }, cards: 0 });
    expect(await find('egyptian-wallets', wallet.accountId)).toMatchObject({ supports: { documents: false, limits: true, cards: false } });
  });

  it('سجل التعديلات: فارغ بعد الإضافة، ثم سطر لكل تعديل بالقيمة السابقة والجديدة ومن عدّل، الأحدث أولاً', async () => {
    const name = unique('حساب السجل');
    const created = await app.inject({
      method: 'POST', url: '/api/accounts', cookies,
      payload: {
        providerId: await providerId(db, 'بنك فلسطين'), name, responsibleId: userId,
        details: { branch: 'الرمال', acctType: 'جاري', holder: 'مكتب المدينة', accNo: '0400771', iban_ILS: 'PS35PALS000000000400400771702' },
        currencies: [{ currency: 'ILS', initialBalance: '10' }],
        documents: [{ type: 'هوية', holder: 'أحمد' }],
        note: 'ملاحظة الإضافة',
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    // ما أُضيف مع الحساب (عملة، وثيقة، ملاحظة) ليس تعديلاً
    expect(await changes(id)).toEqual([]);

    await as((c) => c.query("UPDATE accounts SET details = jsonb_set(details, '{branch}', '\"غزة\"') WHERE id = $1", [id]));
    await as((c) => c.query('UPDATE accounts SET name = $2 WHERE id = $1', [id, `${name} 2`]));
    await as((c) => c.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [id]));
    await as((c) => c.query('UPDATE accounts SET supports_cards = true, supports_limits = false WHERE id = $1', [id]));
    await as((c) => c.query("INSERT INTO account_currencies (account_id, currency, initial_balance) VALUES ($1, 'USD', 25)", [id]));
    await as((c) => c.query("INSERT INTO account_documents (account_id, doc_type, holder_name) VALUES ($1, 'جواز سفر', 'زكي')", [id]));
    await as((c) => c.query("UPDATE account_documents SET expiry_date = '2030-01-05' WHERE account_id = $1 AND doc_type = 'جواز سفر'", [id]));
    await as((c) => c.query("UPDATE account_notes SET body = 'نص آخر' WHERE account_id = $1", [id]));
    await as((c) => c.query('DELETE FROM account_notes WHERE account_id = $1', [id]));

    const log = await changes(id);
    expect(log.map((x) => [x.what, x.detail])).toEqual([
      ['تعديل «الملاحظات»', 'حُذفت الملاحظة'],
      ['تعديل «الملاحظات»', 'نص جديد'],
      ['تعديل وثيقة', 'جواز سفر زكي · تاريخ الانتهاء: — ← 05/01/2030'],
      ['إضافة وثيقة', 'جواز سفر زكي'],
      ['إضافة عملة', 'USD · رصيد افتتاحي 25.00'],
      ['خصائص الحساب: البطاقات والربط', 'لا يدعم ← يدعم'],
      ['خصائص الحساب: الليميت', 'يدعم ← لا يدعم'],
      ['تعديل «الحالة»', 'نشط ← مجمّد'],
      ['تعديل «اسم الحساب»', `${name} ← ${name} 2`],
      ['تعديل «الفرع»', 'الرمال ← غزة'],
    ]);
    expect(log.every((x) => x.by === 'أحمد' && /^\d{2}\/\d{2}\/\d{4}$/.test(x.date) && /^\d{2}:\d{2}$/.test(x.time))).toBe(true);
    expect((await get('/api/accounts/00000000-0000-4000-8000-000000000000/changes')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/accounts/${id}/changes` })).statusCode).toBe(401);
  });
});

// القرار 29 (05/12/2026): التعديل من صفحة الحساب، وكل حفظ يظهر في سجل التعديلات.
describe('التعديل من صفحة الحساب', () => {
  const call = (method: 'POST' | 'PATCH' | 'PUT', url: string, payload: unknown) => app.inject({ method, url, cookies, payload: payload as object });
  const changes = async (id: string) =>
    ((await get(`/api/accounts/${id}/changes`)).json().changes as { what: string; detail: string; by: string }[]).map((x) => [x.what, x.detail]);
  type Page = { id: string; name: string; status: string; responsibleId: string; details: Record<string, string>; addable: string[]; hasMovements: boolean;
    supports: Record<string, boolean>; notes: string[]; documents: { id: string; type: string; holder: string; expiry: string | null; note: string | null }[];
    currencies: { currency: string; balance: string }[] };
  const pageOf = async (id: string, page = 'banks') => ((await get(`/api/account-pages/${page}`)).json().accounts as Page[]).find((a) => a.id === id)!;
  const DETAILS = { branch: 'الرمال', acctType: 'جاري', holder: 'مكتب المدينة', accNo: '0400551', iban_ILS: 'PS35PALS000000000400400551702' };
  const bank = async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/accounts', cookies,
      payload: { providerId: await providerId(db, 'بنك فلسطين'), name: unique('حساب التعديل'), responsibleId: userId, details: DETAILS, currencies: [{ currency: 'ILS', initialBalance: '10' }] },
    });
    expect(created.statusCode).toBe(201);
    return created.json().id as string;
  };

  it('البيانات: الاسم والحالة والحقول تُحفظ بتحقق «إضافة حساب»، وكل حقل تغيّر سطر في السجل', async () => {
    const id = await bank();
    const before = await pageOf(id);
    expect(before).toMatchObject({ details: DETAILS, responsibleId: userId, addable: ['JOD', 'USD'], hasMovements: false });
    const body = { name: before.name, status: 'ACTIVE', responsibleId: userId, details: DETAILS };

    // بلا تغيير: لا شيء يُكتب
    expect((await call('PATCH', `/api/accounts/${id}/data`, body)).json()).toEqual({ changed: 0 });
    expect(await changes(id)).toEqual([]);

    const bad = await call('PATCH', `/api/accounts/${id}/data`, { ...body, details: { ...DETAILS, iban_ILS: 'PS35', holder: '' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toBe('حقل «اسم صاحب الحساب» مطلوب · IBAN الشيكل: IBAN فلسطيني: يبدأ بـ PS وطوله 29 خانة');
    expect((await call('PATCH', `/api/accounts/${id}/data`, { ...body, name: '' })).json().error.message).toBe('اكتب اسم الحساب.');
    expect((await call('PATCH', `/api/accounts/${id}/data`, { ...body, responsibleId: null })).json().error.message).toBe('حقل «المسؤول عنه في المكتب» مطلوب.');
    const other = await bank();
    expect((await call('PATCH', `/api/accounts/${id}/data`, { ...body, name: (await pageOf(other)).name })).json().error.message).toBe('يوجد حساب بنفس الاسم في بنك فلسطين.');

    const renamed = `${before.name} 2`;
    const saved = await call('PATCH', `/api/accounts/${id}/data`, { ...body, name: renamed, status: 'RESTRICTED', details: { ...DETAILS, branch: 'غزة', swift: 'PALSPS22' } });
    expect(saved.json()).toEqual({ changed: 4 });
    expect(await pageOf(id)).toMatchObject({ name: renamed, status: 'RESTRICTED', details: { ...DETAILS, branch: 'غزة', swift: 'PALSPS22' } });
    expect((await changes(id)).sort()).toEqual([
      ['تعديل «SWIFT / BIC»', '— ← PALSPS22'],
      ['تعديل «الحالة»', 'نشط ← مقيّد'],
      ['تعديل «الفرع»', 'الرمال ← غزة'],
      ['تعديل «اسم الحساب»', `${before.name} ← ${renamed}`],
    ].sort());
    // الرصيد لا يتأثر بأي تعديل
    expect((await pageOf(id)).currencies).toMatchObject([{ currency: 'ILS', balance: '10.0000' }]);
    expect((await app.inject({ method: 'PATCH', url: `/api/accounts/${id}/data`, payload: body })).statusCode).toBe(401);
  });

  it('الخصائص: تُحفظ وتُسجَّل، والليميت لا يُفعَّل لحساب بلا عملات', async () => {
    const id = await bank();
    expect((await call('PATCH', `/api/accounts/${id}/features`, { documents: true, limits: true, cards: false })).json()).toEqual({ changed: 0 });
    expect((await call('PATCH', `/api/accounts/${id}/features`, { documents: false, limits: false, cards: true })).statusCode).toBe(200);
    expect((await pageOf(id)).supports).toEqual({ documents: false, limits: false, cards: true });
    expect((await changes(id)).sort()).toEqual([
      ['خصائص الحساب: البطاقات والربط', 'لا يدعم ← يدعم'],
      ['خصائص الحساب: الليميت', 'يدعم ← لا يدعم'],
      ['خصائص الحساب: الوثائق', 'يدعم ← لا يدعم'],
    ].sort());
    const card = await createAccount(db, userId, { provider: 'KAST', currencies: [] });
    const refused = await call('PATCH', `/api/accounts/${card.accountId}/features`, { documents: true, limits: true, cards: true });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe('لا يُفعَّل الليميت لحساب بلا عملات.');
  });

  it('الوثائق: النوع وصاحبها إلزاميان، تُضاف وتُعدَّل، وللحساب الذي يدعمها فقط', async () => {
    const id = await bank();
    for (const payload of [{ type: '', holder: 'أحمد' }, { type: 'هوية', holder: '  ' }]) {
      const response = await call('POST', `/api/accounts/${id}/documents`, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe('نوع الوثيقة وصاحبها مطلوبان.');
    }
    const added = await call('POST', `/api/accounts/${id}/documents`, { type: ' عقد ', holder: 'أحمد', expiry: null, note: '' });
    expect(added.statusCode).toBe(201);
    const docId = added.json().id as string;
    expect((await pageOf(id)).documents).toEqual([{ id: docId, type: 'عقد', holder: 'أحمد', expiry: null, note: null }]);

    expect((await call('PATCH', `/api/accounts/${id}/documents/${docId}`, { type: 'عقد', holder: 'أحمد' })).json()).toEqual({ changed: 0 });
    expect((await call('PATCH', `/api/accounts/${id}/documents/${docId}`, { type: 'عقد', holder: 'أحمد', expiry: '2031-02-03', note: 'نسخة أصلية' })).json()).toEqual({ changed: 1 });
    expect((await pageOf(id)).documents).toEqual([{ id: docId, type: 'عقد', holder: 'أحمد', expiry: '2031-02-03', note: 'نسخة أصلية' }]);
    expect((await call('PATCH', `/api/accounts/${id}/documents/${docId}`, { type: '', holder: 'أحمد' })).json().error.message).toBe('نوع الوثيقة وصاحبها مطلوبان.');
    // وثيقة حساب آخر لا تُعدَّل من هذا الحساب
    const other = await bank();
    expect((await call('PATCH', `/api/accounts/${other}/documents/${docId}`, { type: 'عقد', holder: 'زكي' })).json().error.message).toBe('الوثيقة غير موجودة.');
    expect(await changes(id)).toEqual([
      ['تعديل وثيقة', 'عقد أحمد · تاريخ الانتهاء: — ← 03/02/2031 · الملاحظة: — ← نسخة أصلية'],
      ['إضافة وثيقة', 'عقد أحمد'],
    ]);
    // لا حذف لوثيقة من الواجهة، والحساب الذي لا يدعم الوثائق تُرفض وثيقته في القاعدة
    const wallet = await createAccount(db, userId, { provider: 'Vodafone Cash', currency: 'EGP' });
    const refused = await call('POST', `/api/accounts/${wallet.accountId}/documents`, { type: 'هوية', holder: 'أحمد' });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.message).toBe('هذا الحساب لا يدعم الوثائق.');
  });

  it('الملاحظة: نص واحد يُستبدل، والنص الفارغ يحذفها', async () => {
    const id = await bank();
    expect((await call('PUT', `/api/accounts/${id}/note`, { body: '  ملاحظة أولى ' })).json()).toEqual({ changed: 1 });
    expect((await call('PUT', `/api/accounts/${id}/note`, { body: 'ملاحظة أولى' })).json()).toEqual({ changed: 0 });
    expect((await call('PUT', `/api/accounts/${id}/note`, { body: 'ملاحظة ثانية\nبسطرين' })).json()).toEqual({ changed: 1 });
    expect((await pageOf(id)).notes).toEqual(['ملاحظة ثانية\nبسطرين']);
    expect((await call('PUT', `/api/accounts/${id}/note`, { body: '' })).json()).toEqual({ changed: 1 });
    expect((await pageOf(id)).notes).toEqual([]);
    expect(await changes(id)).toEqual([
      ['تعديل «الملاحظات»', 'حُذفت الملاحظة'],
      ['تعديل «الملاحظات»', 'نص جديد'],
      ['تعديل «الملاحظات»', 'نص جديد'],
    ]);
  });

  it('إضافة عملة: من عملات الجهة فقط، برصيد افتتاحي، ولا تتكرر', async () => {
    const id = await bank();
    expect((await call('POST', `/api/accounts/${id}/currencies`, { currency: 'EGP' })).json().error.message).toBe('العملة EGP غير متاحة لحسابات بنك فلسطين.');
    expect((await call('POST', `/api/accounts/${id}/currencies`, { currency: 'ILS' })).json().error.message).toBe('العملة ILS موجودة في الحساب.');
    expect((await call('POST', `/api/accounts/${id}/currencies`, { currency: 'USD', initialBalance: 'abc' })).json().error.message).toBe('الرصيد الافتتاحي USD غير صالح.');
    expect((await call('POST', `/api/accounts/${id}/currencies`, { currency: 'USD', initialBalance: '1,250.5' })).statusCode).toBe(201);
    const page = await pageOf(id);
    expect(page.currencies.map((c) => [c.currency, c.balance]).sort()).toEqual([['ILS', '10.0000'], ['USD', '1250.5000']]);
    expect(page.addable).toEqual(['JOD']);
    expect(await changes(id)).toEqual([['إضافة عملة', 'USD · رصيد افتتاحي 1,250.50']]);
  });
});
