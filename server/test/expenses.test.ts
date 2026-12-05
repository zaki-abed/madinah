import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { balanceOf, createAccount, createUser, openTestDb, unique, type TestDb } from './helpers.js';

// المصاريف (المرحلة B6): الرصيد بعد المصروف، الإلغاء يعيد المبلغ، لا حذف ولا تعديل، الإلغاء بلا سبب مرفوض،
// المستفيد لبند المكافآت فقط، وإدارة البنود والأنواع (ما عليه مصاريف يُوقَف ولا يُحذف).

let db: TestDb;
let app: FastifyInstance;
let userId: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف المصاريف' });
  userId = user.id;
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

type Type = { id: string; name: string; active: boolean; uses: number };
type Category = { id: string; name: string; active: boolean; bonus: boolean; tone: string; uses: number; types: Type[] };
type Expense = {
  id: string; number: string; date: string; categoryId: string; typeId: string; type: string; beneficiary: string | null;
  accountCurrencyId: string; account: string; currency: string; amount: string; note: string | null; by: string; cancelled: boolean; reason: string | null;
};
type Page = {
  today: string; me: string; categories: Category[]; expenses: Expense[]; team: { id: string; name: string }[];
  accounts: { id: string; name: string; currency: string; balance: string; active: boolean }[];
};
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
const page = async () => (await call('GET', '/api/expenses')).json() as Page;
const message = (response: { json(): { error: { message: string } } }) => response.json().error.message;
const account = (currency: string, initialBalance: string, provider = 'بنك فلسطين') =>
  createAccount(db, userId, { provider, currency, initialBalance });
const cat = async (name: string) => (await page()).categories.find((c) => c.name === name)!;
const typeOf = (c: Category, name: string) => c.types.find((t) => t.name === name)!;
/** مصروف «البيت · كهرباء» افتراضياً. */
async function body(accountCurrencyId: string, amount: string, extra: Record<string, unknown> = {}) {
  const p = await page();
  const home = p.categories.find((c) => c.name === 'البيت')!;
  return { categoryId: home.id, typeId: typeOf(home, 'كهرباء').id, date: p.today, accountCurrencyId, amount, note: '', ...extra };
}
const add = async (accountCurrencyId: string, amount: string, extra: Record<string, unknown> = {}) =>
  call('POST', '/api/expenses', await body(accountCurrencyId, amount, extra));
const added = async (...args: Parameters<typeof add>) => {
  const response = await add(...args);
  expect(response.statusCode, response.body).toBe(201);
  return response.json() as { id: string; number: string };
};
const cancel = (id: string, reason = 'سُجّل مرتين بالخطأ') => call('POST', `/api/expenses/${id}/cancel`, { reason });

describe('البنود والأنواع الأساسية', () => {
  it('تبدأ بالموجود في اللوحة، وبند المكافآت وحده «مكافآت»', async () => {
    const p = await page();
    const basic = p.categories.filter((c) => ['البيت', 'المصاريف التشغيلية', 'المكافآت'].includes(c.name));
    expect(basic.map((c) => [c.name, c.bonus, c.tone, c.types.map((t) => t.name)])).toEqual([
      ['البيت', false, 'navy', expect.arrayContaining(['مصروف البيت', 'كهرباء', 'إنترنت', 'مياه'])],
      ['المصاريف التشغيلية', false, 'teal', expect.arrayContaining(['اشتراكات'])],
      ['المكافآت', true, 'amber', expect.arrayContaining(['مكافأة'])],
    ]);
    expect(typeOf(basic[0]!, 'مصروف البيت').name).toBe(basic[0]!.types[0]!.name);
  });
});

describe('إضافة مصروف', () => {
  it('يُخصم من الحساب برقم EX، ويظهر في السجل وفي كشف الحساب', async () => {
    const a = await account('ILS', '1000');
    const { id, number } = await added(a.id, '340.50', { note: '  فاتورة شهر 11 ' });
    expect(number).toMatch(/^EX-\d{4,}$/);
    expect(await balanceOf(db, a.id)).toBe('659.5000');
    const row = (await page()).expenses.find((e) => e.id === id)!;
    expect(row).toMatchObject({
      number, type: 'كهرباء', beneficiary: null, accountCurrencyId: a.id, currency: 'ILS', amount: '340.5000',
      note: 'فاتورة شهر 11', by: 'موظف المصاريف', cancelled: false, reason: null,
    });
    expect(row.account.startsWith('بنك فلسطين – ')).toBe(true);
    const statement = (await call('GET', `/api/account-currencies/${a.id}/statement`)).json();
    expect(statement.rows).toEqual([expect.objectContaining({ title: `مصروف ${number} · البيت · كهرباء`, kind: 'مصروف', amount: '-340.5000', balance: '659.5000' })]);
    // الأرقام متتابعة ولا تتكرر
    const next = await added(a.id, '1');
    expect(Number(next.number.slice(3))).toBe(Number(number.slice(3)) + 1);
  });

  it('لا خروج بأكثر من رصيد الحساب، وكل الرصيد مسموح', async () => {
    const a = await account('USD', '100');
    const over = await add(a.id, '100.01');
    expect(over.statusCode).toBe(400);
    expect(message(over)).toBe('المبلغ أكبر من رصيد الحساب المتاح (100.00 USD).');
    expect(await balanceOf(db, a.id)).toBe('100.0000');
    await added(a.id, '100');
    expect(await balanceOf(db, a.id)).toBe('0.0000');
    // القاعدة نفسها ترفضه، لا الخادم فقط
    const b = await body(a.id, '5');
    await expect(
      withTransaction(db.app, userId, (client) =>
        client.query('INSERT INTO expenses (expense_date, category_id, type_id, account_currency_id, amount) VALUES ($1, $2, $3, $4, 5)', [
          b.date, b.categoryId, b.typeId, a.id,
        ]),
      ),
    ).rejects.toMatchObject({ code: 'MD021', message: 'المبلغ أكبر من رصيد الحساب المتاح (0.00 USD).' });
  });

  it('رسائل التحقق بنصوص اللوحة', async () => {
    const a = await account('USD', '500');
    const send = async (extra: Record<string, unknown>) => message(await add(a.id, '10', extra));
    expect(await send({ categoryId: '' })).toBe('اختر البند.');
    expect(await send({ typeId: '' })).toBe('اختر النوع.');
    expect(await send({ date: '' })).toBe('أدخل التاريخ.');
    expect(await send({ accountCurrencyId: '' })).toBe('اختر الحساب.');
    for (const amount of ['', '0', '-5', 'abc']) expect(await send({ amount })).toBe('أدخل مبلغاً صحيحاً أكبر من صفر.');
    // نوع من بند آخر
    const ops = await cat('المصاريف التشغيلية');
    expect(await send({ typeId: typeOf(ops, 'اشتراكات').id })).toBe('اختر النوع.');
    expect(await balanceOf(db, a.id)).toBe('500.0000');
    expect((await app.inject({ method: 'POST', url: '/api/expenses', payload: {} })).statusCode).toBe(401);
  });

  it('التاريخ: السابق مسموح، والمستقبل وما قبل الرصيد الافتتاحي مرفوضان', async () => {
    const a = await account('USD', '500');
    const { today } = await page();
    const shift = (days: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const future = await add(a.id, '10', { date: shift(1) });
    expect(future.statusCode).toBe(422);
    expect(message(future)).toBe('لا يمكن أن يكون تاريخ المصروف في المستقبل.');
    const early = await add(a.id, '10', { date: shift(-3) });
    expect(early.statusCode).toBe(422);
    expect(message(early)).toContain('تاريخ المصروف قبل تاريخ الرصيد الافتتاحي للحساب');
    await db.owner.query('UPDATE account_currencies SET opening_date = opening_date - 30 WHERE id = $1', [a.id]);
    const { id } = await added(a.id, '10', { date: shift(-3) });
    expect((await page()).expenses.find((e) => e.id === id)!.date).toBe(shift(-3));
  });

  it('لا مصروف على حساب غير نشط', async () => {
    const a = await account('USD', '500');
    await db.app.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [a.accountId]);
    const response = await add(a.id, '10');
    expect(response.statusCode).toBe(422);
    expect(message(response)).toContain('غير نشط، فلا تُسجَّل عليه حركة جديدة.');
  });
});

describe('المكافآت والمستفيد', () => {
  it('المستفيد إلزامي لبند المكافآت، من فريق العمل النشط', async () => {
    const a = await account('USD', '1000');
    const bonus = await cat('المكافآت');
    const base = { categoryId: bonus.id, typeId: typeOf(bonus, 'مكافأة').id };
    const none = await add(a.id, '300', base);
    expect(none.statusCode).toBe(400);
    expect(message(none)).toBe('اختر المستفيد من فريق العمل.');
    const member = await createUser(db, { name: 'هبة المستفيدة' });
    expect((await page()).team.some((m) => m.id === member.id && m.name === 'هبة المستفيدة')).toBe(true);
    const { id } = await added(a.id, '300', { ...base, beneficiaryId: member.id, note: 'مكافأة شهر 11' });
    expect((await page()).expenses.find((e) => e.id === id)).toMatchObject({ beneficiary: 'هبة المستفيدة', type: 'مكافأة', amount: '300.0000' });
    expect(await balanceOf(db, a.id)).toBe('700.0000');
    // المستفيد من مكافأة مسجّلة لا يُحذف من فريق العمل
    await expect(withTransaction(db.app, userId, (client) => client.query('DELETE FROM users WHERE id = $1', [member.id]))).rejects.toMatchObject({ code: 'MD013' });
    // عضو موقوف لا يُختار مستفيداً
    const stopped = await createUser(db, { name: 'عضو موقوف' });
    await withTransaction(db.app, userId, (client) => client.query('UPDATE users SET is_active = false WHERE id = $1', [stopped.id]));
    expect((await page()).team.some((m) => m.id === stopped.id)).toBe(false);
    const refused = await add(a.id, '50', { ...base, beneficiaryId: stopped.id });
    expect(refused.statusCode).toBe(422);
    expect(message(refused)).toBe('اختر المستفيد من فريق العمل.');
  });

  it('لا مستفيد لغير بند المكافآت', async () => {
    const a = await account('USD', '1000');
    // الخادم يتجاهل المستفيد لبند آخر
    const { id } = await added(a.id, '20', { beneficiaryId: userId });
    expect((await page()).expenses.find((e) => e.id === id)!.beneficiary).toBeNull();
    // والقاعدة ترفضه
    const b = await body(a.id, '20');
    await expect(
      withTransaction(db.app, userId, (client) =>
        client.query('INSERT INTO expenses (expense_date, category_id, type_id, account_currency_id, amount, beneficiary_id) VALUES ($1, $2, $3, $4, 20, $5)', [
          b.date, b.categoryId, b.typeId, a.id, userId,
        ]),
      ),
    ).rejects.toMatchObject({ code: 'MD032', message: 'المستفيد لبند «المكافآت» فقط.' });
  });
});

describe('الإلغاء ومنع التعديل والحذف', () => {
  it('الإلغاء بسبب إلزامي، ويعيد المبلغ إلى رصيد الحساب، ويبقى المصروف في السجل', async () => {
    const a = await account('ILS', '1000');
    const { id } = await added(a.id, '90');
    expect(await balanceOf(db, a.id)).toBe('910.0000');
    const noReason = await cancel(id, '  ');
    expect(noReason.statusCode).toBe(400);
    expect(message(noReason)).toBe('سبب الإلغاء إلزامي.');
    expect((await cancel(id)).statusCode).toBe(200);
    expect(await balanceOf(db, a.id)).toBe('1000.0000');
    expect((await page()).expenses.find((e) => e.id === id)).toMatchObject({ cancelled: true, reason: 'سُجّل مرتين بالخطأ', amount: '90.0000' });
    const entries = await db.owner.query("SELECT 1 FROM ledger_entries WHERE source_type = 'EXPENSE' AND source_id = $1", [id]);
    expect(entries.rowCount).toBe(0);
    // الملغى لا يُلغى مرة ثانية
    const again = await cancel(id, 'سبب آخر');
    expect(again.statusCode).toBe(422);
    expect(message(again)).toBe('العملية ملغاة ولا يمكن تعديلها.');
    // القاعدة ترفض الإلغاء بلا سبب
    const other = await added(a.id, '5');
    await expect(
      withTransaction(db.app, userId, (client) => client.query("UPDATE expenses SET cancel_reason = '  ' WHERE id = $1", [other.id])),
    ).rejects.toMatchObject({ code: 'MD001' });
    expect((await cancel('019ae000-0000-7000-8000-000000000000')).statusCode).toBe(404);
  });

  it('المصروف لا يُعدَّل بعد الحفظ ولا يُحذف', async () => {
    const a = await account('ILS', '1000');
    const { id } = await added(a.id, '120');
    for (const change of ['amount = 1', "notes = 'تعديل'", "expense_date = expense_date - 1"]) {
      await expect(
        withTransaction(db.app, userId, (client) => client.query(`UPDATE expenses SET ${change} WHERE id = $1`, [id])),
      ).rejects.toMatchObject({ code: 'MD003' });
    }
    // الإلغاء لا يغيّر بيانات المصروف
    await expect(
      withTransaction(db.app, userId, (client) => client.query("UPDATE expenses SET cancel_reason = 'خطأ', amount = 1 WHERE id = $1", [id])),
    ).rejects.toMatchObject({ code: 'MD003' });
    await expect(db.app.query('DELETE FROM expenses WHERE id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.owner.query('DELETE FROM expenses WHERE id = $1', [id])).rejects.toMatchObject({ code: 'MD002' });
    expect(await balanceOf(db, a.id)).toBe('880.0000');
  });

  it('الحساب الذي عليه مصروف (ولو ملغى) عليه حركات، فلا يُحذف', async () => {
    const a = await account('ILS', '1000');
    const { id } = await added(a.id, '10');
    await cancel(id);
    const has = await db.owner.query<{ has: boolean }>('SELECT account_has_movements($1) AS has', [a.accountId]);
    expect(has.rows[0]!.has).toBe(true);
  });
});

describe('إدارة البنود والأنواع', () => {
  it('إضافة بند وأنواعه، ولا يتكرر اسم داخل المستوى نفسه', async () => {
    const name = unique('بند');
    const created = await call('POST', '/api/expense-categories', { name: `  ${name}  ` });
    expect(created.statusCode).toBe(201);
    expect(await cat(name)).toMatchObject({ active: true, bonus: false, tone: 'slate', uses: 0, types: [] });
    expect(message(await call('POST', '/api/expense-categories', { name }))).toBe(`البند «${name}» موجود.`);
    expect(message(await call('POST', '/api/expense-categories', { name: '  ' }))).toBe('اكتب اسم البند.');
    const id = created.json().id as string;
    expect((await call('POST', `/api/expense-categories/${id}/types`, { name: 'صيانة' })).statusCode).toBe(201);
    expect(message(await call('POST', `/api/expense-categories/${id}/types`, { name: ' صيانة ' }))).toBe('النوع «صيانة» موجود في هذا البند.');
    expect(message(await call('POST', `/api/expense-categories/${id}/types`, { name: '' }))).toBe('اكتب اسم النوع.');
    // الاسم نفسه مسموح في بند آخر
    const home = await cat('البيت');
    const same = await call('POST', `/api/expense-categories/${home.id}/types`, { name: unique('صيانة') });
    expect(same.statusCode).toBe(201);
    expect((await call('DELETE', `/api/expense-types/${same.json().id}`)).statusCode).toBe(204);
  });

  it('تعديل الاسم يظهر في المصاريف السابقة', async () => {
    const a = await account('ILS', '1000');
    const c = (await call('POST', '/api/expense-categories', { name: unique('بند') })).json().id as string;
    const t = (await call('POST', `/api/expense-categories/${c}/types`, { name: 'وقود' })).json().id as string;
    const { id } = await added(a.id, '50', { categoryId: c, typeId: t });
    const renamed = unique('محروقات');
    expect((await call('PATCH', `/api/expense-types/${t}`, { name: renamed })).statusCode).toBe(200);
    const newCat = unique('سيارة');
    expect((await call('PATCH', `/api/expense-categories/${c}`, { name: newCat })).statusCode).toBe(200);
    const p = await page();
    expect(p.expenses.find((e) => e.id === id)).toMatchObject({ type: renamed, categoryId: c });
    expect(p.categories.find((x) => x.id === c)).toMatchObject({ name: newCat, uses: 1 });
    // كشف الحساب يعرض الوصف بالأسماء الحالية، والقيد نفسه لا يخزّن اسم البند ولا النوع
    const statement = (await call('GET', `/api/account-currencies/${a.id}/statement`)).json();
    const number = p.expenses.find((e) => e.id === id)!.number;
    expect(statement.rows.map((r: { title: string }) => r.title)).toEqual([`مصروف ${number} · ${newCat} · ${renamed}`]);
    const stored = await db.owner.query<{ description: string }>("SELECT description FROM ledger_entries WHERE source_type = 'EXPENSE' AND source_id = $1", [id]);
    expect(stored.rows).toEqual([{ description: `مصروف ${number}` }]);
    expect(message(await call('PATCH', `/api/expense-types/${t}`, { name: ' ' }))).toBe('الاسم لا يكون فارغاً.');
    expect(message(await call('PATCH', `/api/expense-categories/${c}`, { name: 'البيت' }))).toBe('البند «البيت» موجود.');
  });

  it('ما عليه مصاريف لا يُحذف بل يُوقَف، والموقوف لا يُسجَّل عليه مصروف جديد', async () => {
    const a = await account('ILS', '1000');
    const c = (await call('POST', '/api/expense-categories', { name: unique('بند') })).json().id as string;
    const t = (await call('POST', `/api/expense-categories/${c}/types`, { name: 'نوع أول' })).json().id as string;
    const spare = (await call('POST', `/api/expense-categories/${c}/types`, { name: 'نوع بلا مصاريف' })).json().id as string;
    const { id } = await added(a.id, '50', { categoryId: c, typeId: t });
    const delType = await call('DELETE', `/api/expense-types/${t}`);
    expect(delType.statusCode).toBe(422);
    expect(message(delType)).toBe('النوع عليه مصاريف، فلا يُحذف بل يُوقَف.');
    const delCat = await call('DELETE', `/api/expense-categories/${c}`);
    expect(delCat.statusCode).toBe(422);
    expect(message(delCat)).toBe('البند عليه مصاريف، فلا يُحذف بل يُوقَف.');
    // حتى بعد إلغاء المصروف: يبقى في السجل، فيبقى البند
    await cancel(id);
    expect((await call('DELETE', `/api/expense-categories/${c}`)).statusCode).toBe(422);
    // النوع الذي لا مصاريف عليه يُحذف
    expect((await call('DELETE', `/api/expense-types/${spare}`)).statusCode).toBe(204);
    // إيقاف النوع ثم البند
    expect((await call('PATCH', `/api/expense-types/${t}`, { active: false })).statusCode).toBe(200);
    const onStoppedType = await add(a.id, '5', { categoryId: c, typeId: t });
    expect(onStoppedType.statusCode).toBe(422);
    expect(message(onStoppedType)).toBe('النوع «نوع أول» موقوف، فلا يُسجَّل عليه مصروف جديد.');
    await call('PATCH', `/api/expense-types/${t}`, { active: true });
    await call('PATCH', `/api/expense-categories/${c}`, { active: false });
    const onStoppedCat = await add(a.id, '5', { categoryId: c, typeId: t });
    expect(onStoppedCat.statusCode).toBe(422);
    expect(message(onStoppedCat)).toContain('موقوف، فلا يُسجَّل عليه مصروف جديد.');
    expect((await page()).categories.find((x) => x.id === c)).toMatchObject({ active: false, uses: 1 });
    expect(await balanceOf(db, a.id)).toBe('1000.0000');
  });

  it('بند بلا مصاريف يُحذف مع أنواعه، وبند المكافآت أساسي لا يُحذف', async () => {
    const c = (await call('POST', '/api/expense-categories', { name: unique('بند') })).json().id as string;
    await call('POST', `/api/expense-categories/${c}/types`, { name: 'نوع' });
    expect((await call('DELETE', `/api/expense-categories/${c}`)).statusCode).toBe(204);
    expect((await page()).categories.some((x) => x.id === c)).toBe(false);
    const bonus = await cat('المكافآت');
    const refused = await call('DELETE', `/api/expense-categories/${bonus.id}`);
    expect(refused.statusCode).toBe(422);
    expect(message(refused)).toMatch(/بند «المكافآت» أساسي ولا يُحذف\.|البند عليه مصاريف/);
    await expect(
      withTransaction(db.app, userId, (client) => client.query('UPDATE expense_categories SET is_bonus = true WHERE id <> $1', [bonus.id])),
    ).rejects.toMatchObject({});
  });
});

describe('المصروف في لوحة التحكم', () => {
  it('يدخل في خرج الشهر وينقص رأس المال، والإلغاء يعيدهما', async () => {
    const a = await account('JOD', '500');
    const dash = async () => (await call('GET', '/api/dashboard')).json() as {
      vaults: { key: string; total: string; month: { out: string } }[]; capital: { currency: string; net: string }[];
    };
    const pick = (d: Awaited<ReturnType<typeof dash>>) => ({
      out: Number(d.vaults.find((v) => v.key === 'JOD')!.month.out), net: Number(d.capital.find((c) => c.currency === 'JOD')!.net),
    });
    const before = pick(await dash());
    const { id } = await added(a.id, '40');
    const after = pick(await dash());
    expect(after.out - before.out).toBeCloseTo(-40, 2);
    expect(after.net - before.net).toBeCloseTo(-40, 2);
    await cancel(id);
    const undone = pick(await dash());
    expect(undone.out - before.out).toBeCloseTo(0, 2);
    expect(undone.net - before.net).toBeCloseTo(0, 2);
  });
});
