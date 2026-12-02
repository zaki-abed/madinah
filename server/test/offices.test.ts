import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { createUser, openTestDb, unique, type TestDb } from './helpers.js';

// المرحلة 4د-1: المكاتب، الرصيد الافتتاحي، ونسبة العمولة بسجلها.

let db: TestDb;
let app: FastifyInstance;
let cookies: Record<string, string>;

beforeAll(async () => {
  db = openTestDb();
  app = await buildApp({ pool: db.app, cookieSecure: false });
  const user = await createUser(db, { name: 'موظف المكاتب' });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
  cookies = { [SESSION_COOKIE]: login.cookies.find((c) => c.name === SESSION_COOKIE)!.value };
});

afterAll(async () => {
  await app.close();
  await db.close();
});

const day = (offset: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short' }).format(new Date(Date.now() + offset * 86_400_000));
const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as object }) });
type Office = {
  id: string; name: string; phone: string | null; currency: string; active: boolean; balance: string; pct: string;
  openingBalance: string; openingDate: string; hasMovements: boolean; rates: { pct: string; from: string }[];
};
const get = async (id: string) => ((await api('GET', '/api/offices')).json().offices as Office[]).find((o) => o.id === id)!;
async function create(extra: Record<string, unknown> = {}) {
  const name = unique('مكتب');
  const response = await api('POST', '/api/offices', { name, phone: '+970 599 412 731', currency: 'USD', pct: '7', ...extra });
  expect(response.statusCode).toBe(201);
  return { id: response.json().id as string, name };
}

describe('إضافة مكتب', () => {
  it('يُحفظ بعملته ونسبته ورصيده الافتتاحي «له»', async () => {
    const o = await create({ opening: '1,485', side: 'له', openingDate: day(-30) });
    expect(await get(o.id)).toMatchObject({
      name: o.name, phone: '+970 599 412 731', currency: 'USD', active: true, pct: '7',
      openingBalance: '1485.0000', openingDate: day(-30), balance: '1485.0000', hasMovements: false,
      rates: [{ pct: '7', from: day(-30) }],
    });
  });

  it('الرصيد الافتتاحي «عليه» يُحفظ سالباً، وبدونه صفر بتاريخ اليوم', async () => {
    const owes = await create({ pct: '0', opening: '200', side: 'عليه' });
    expect(await get(owes.id)).toMatchObject({ currency: 'USD', balance: '-200.0000', openingDate: day(0), pct: '0' });
    const empty = await create({ pct: '' });
    expect(await get(empty.id)).toMatchObject({ balance: '0.0000', pct: '0' });
  });

  it('رسائل التحقق بنصوص اللوحة', async () => {
    const o = await create();
    const message = async (payload: unknown) => {
      const response = await api('POST', '/api/offices', payload);
      expect(response.statusCode).toBe(400);
      return response.json().error.message as string;
    };
    expect(await message({ name: '  ' })).toBe('اكتب اسم المكتب.');
    expect(await message({ name: o.name })).toBe('يوجد مكتب بنفس الاسم.');
    expect(await message({ name: unique('مكتب'), pct: '101' })).toBe('نسبة العمولة يجب أن تكون بين 0 و100.');
    expect(await message({ name: unique('مكتب'), pct: '-1' })).toBe('نسبة العمولة يجب أن تكون بين 0 و100.');
    expect(await message({ name: unique('مكتب'), opening: '-5' })).toBe('الرصيد الافتتاحي يجب أن يكون رقماً موجباً، واختر له أو عليه.');
    expect(await message({ name: unique('مكتب'), opening: '5', openingDate: day(1) })).toBe('تاريخ الرصيد الافتتاحي لا يكون في المستقبل.');
  });

  it('حساب المكتب بالدولار فقط، في الخادم وفي القاعدة', async () => {
    for (const currency of ['USDT', 'ILS', 'EUR', 'EGP']) {
      const response = await api('POST', '/api/offices', { name: unique('مكتب'), currency });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe('حساب المكتب بالدولار فقط.');
    }
    expect((await api('GET', '/api/offices')).json().currencies).toEqual(['USD']);
    await expect(
      db.app.query("INSERT INTO offices (name, currency) VALUES ($1, 'USDT')", [unique('مكتب')]),
    ).rejects.toMatchObject({ code: 'MD028', message: 'حساب المكتب بالدولار فقط.' });
  });
});

describe('تعديل البيانات والرصيد الافتتاحي', () => {
  it('الاسم والجوال يُعدَّلان، والعملة لا تتغير', async () => {
    const o = await create();
    const renamed = unique('مكتب معدّل');
    expect((await api('PATCH', `/api/offices/${o.id}`, { name: renamed, phone: '', currency: 'ILS' })).statusCode).toBe(200);
    expect(await get(o.id)).toMatchObject({ name: renamed, phone: null, currency: 'USD' });
    await expect(db.app.query("UPDATE offices SET currency = 'ILS' WHERE id = $1", [o.id])).rejects.toMatchObject({
      code: 'MD028', message: 'عملة حساب المكتب لا تتغير بعد إنشائه، لأن كشف الحساب مسجّل بها.',
    });
  });

  it('الرصيد الافتتاحي وتاريخه يُعدَّلان ما دام المكتب بلا حركات', async () => {
    const o = await create({ opening: '100', side: 'له' });
    const edit = await api('PATCH', `/api/offices/${o.id}`, { name: o.name, phone: '1', opening: '350', side: 'عليه', openingDate: day(-10) });
    expect(edit.statusCode).toBe(200);
    expect(await get(o.id)).toMatchObject({ openingBalance: '-350.0000', openingDate: day(-10), balance: '-350.0000' });
    await expect(db.app.query('UPDATE offices SET opening_date = current_date + 3 WHERE id = $1', [o.id])).rejects.toMatchObject({ code: 'MD028' });
  });
});

describe('نسبة العمولة', () => {
  it('نسبة جديدة بتاريخ سريان لاحق، والسجل يبقى', async () => {
    const o = await create({ pct: '2', openingDate: day(-20) });
    const response = await api('POST', `/api/offices/${o.id}/rate`, { pct: '7.5', from: day(0) });
    expect(response.statusCode).toBe(201);
    expect(await get(o.id)).toMatchObject({ pct: '7.5', rates: [{ pct: '2', from: day(-20) }, { pct: '7.5', from: day(0) }] });
    // النسبة السارية في كل تاريخ: القديمة قبل السريان، والأولى لما قبل أول تاريخ
    const at = async (offset: number) =>
      (await db.app.query<{ r: string }>('SELECT trim_scale(office_rate_at($1, $2::date))::text AS r', [o.id, day(offset)])).rows[0]!.r;
    expect(await at(-1)).toBe('2');
    expect(await at(-60)).toBe('2');
    expect(await at(5)).toBe('7.5');
  });

  it('نسبة مستقبلية لا تسري قبل تاريخها', async () => {
    const o = await create({ pct: '3' });
    expect((await api('POST', `/api/offices/${o.id}/rate`, { pct: '5', from: day(10) })).statusCode).toBe(201);
    expect((await get(o.id)).pct).toBe('3');
  });

  it('التحقق: نسبة بين 0 و100، وتاريخ اليوم أو بعده وبعد آخر تاريخ', async () => {
    const o = await create({ pct: '3' });
    const message = async (payload: unknown) => {
      const response = await api('POST', `/api/offices/${o.id}/rate`, payload);
      expect(response.statusCode).toBe(400);
      return response.json().error.message as string;
    };
    expect(await message({ pct: '', from: day(0) })).toBe('اكتب نسبة بين 0 و100.');
    expect(await message({ pct: '150', from: day(0) })).toBe('اكتب نسبة بين 0 و100.');
    expect(await message({ pct: '5' })).toBe('اختر تاريخ السريان.');
    expect(await message({ pct: '5', from: day(-1) })).toBe('تاريخ السريان يكون اليوم أو بعده.');
    expect((await api('POST', `/api/offices/${o.id}/rate`, { pct: '5', from: day(3) })).statusCode).toBe(201);
    expect(await message({ pct: '6', from: day(3) })).toContain('تاريخ السريان يجب أن يكون بعد');
    expect(await message({ pct: '6', from: day(2) })).toContain('تاريخ السريان يجب أن يكون بعد');
  });

  it('السجل لا يُعدَّل ولا يُحذف، والقاعدة ترفض تاريخاً سابقاً', async () => {
    const o = await create({ pct: '3', openingDate: day(-20) });
    await expect(db.app.query('UPDATE office_commission_rates SET rate = 1 WHERE office_id = $1', [o.id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.app.query('DELETE FROM office_commission_rates WHERE office_id = $1', [o.id])).rejects.toMatchObject({ code: '42501' });
    await expect(db.owner.query('UPDATE office_commission_rates SET rate = 1 WHERE office_id = $1', [o.id])).rejects.toMatchObject({ code: 'MD028' });
    await expect(db.owner.query('DELETE FROM office_commission_rates WHERE office_id = $1', [o.id])).rejects.toMatchObject({ code: 'MD028' });
    await expect(
      db.app.query('INSERT INTO office_commission_rates (office_id, rate, effective_from) VALUES ($1, 9, $2)', [o.id, day(-5)]),
    ).rejects.toMatchObject({ code: 'MD028', message: 'تاريخ السريان يكون اليوم أو بعده.' });
    expect((await get(o.id)).rates).toEqual([{ pct: '3', from: day(-20) }]);
  });
});

describe('الإيقاف والحذف', () => {
  it('الإيقاف والتفعيل يحفظان الحالة', async () => {
    const o = await create();
    expect((await api('POST', `/api/offices/${o.id}/active`, { active: false })).statusCode).toBe(200);
    expect((await get(o.id)).active).toBe(false);
    expect((await api('POST', `/api/offices/${o.id}/active`, { active: true })).statusCode).toBe(200);
    expect((await get(o.id)).active).toBe(true);
  });

  it('المكتب الذي بلا حركات يُحذف مع سجل نسبته', async () => {
    const o = await create({ opening: '500' });
    await api('POST', `/api/offices/${o.id}/rate`, { pct: '4', from: day(1) });
    expect((await api('DELETE', `/api/offices/${o.id}`)).statusCode).toBe(204);
    expect(await get(o.id)).toBeUndefined();
    expect((await db.app.query('SELECT 1 FROM office_commission_rates WHERE office_id = $1', [o.id])).rowCount).toBe(0);
    expect((await api('DELETE', `/api/offices/${o.id}`)).statusCode).toBe(404);
  });

  it('لا كتابة مباشرة لقيد على مكتب', async () => {
    const o = await create();
    await expect(
      db.owner.query(`INSERT INTO ledger_entries (entry_at, currency, office_id, amount, source_type, source_id) VALUES (now(), 'USD', $1, 5, 'TRANSFER', $1)`, [o.id]),
    ).rejects.toMatchObject({ code: 'MD005' });
  });
});
