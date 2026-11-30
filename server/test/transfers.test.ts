import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from '../src/auth.js';
import { withTransaction } from '../src/db.js';
import { compareAmounts } from '../src/money.js';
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

const expectDbError = (work: Promise<unknown>, code: string) => expect(work).rejects.toMatchObject({ code });
const account = (currency: string, initialBalance: string, provider = 'بنك فلسطين') =>
  createAccount(db, userId, { provider, currency, initialBalance });

interface Movement {
  type: 'IN' | 'OUT' | 'INTERNAL';
  amount: string;
  currency: string;
  source?: string;
  destination?: string;
  party?: string;
  commission?: string;
  at?: string;
}
/** عملية بحركاتها داخل transaction واحدة، بدور التطبيق. */
async function operation(kind: 'TRANSFER' | 'INTERNAL_TRANSFER', movements: Movement[], extra: { profit?: [string, string] } = {}) {
  return withTransaction(db.app, userId, async (client) => {
    const group = await client.query<{ id: string; number: string }>(
      'INSERT INTO operation_groups (kind, profit, profit_currency) VALUES ($1, $2, $3) RETURNING id, number',
      [kind, extra.profit?.[0] ?? null, extra.profit?.[1] ?? null],
    );
    const ids: string[] = [];
    for (const m of movements) {
      const row = await client.query<{ id: string }>(
        `INSERT INTO transfers (group_id, type, amount, currency, commission, party_name, source_account_currency_id, destination_account_currency_id, transfer_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, now())) RETURNING id`,
        [group.rows[0]!.id, m.type, m.amount, m.currency, m.commission ?? '0', m.party ?? null, m.source ?? null, m.destination ?? null, m.at ?? null],
      );
      ids.push(row.rows[0]!.id);
    }
    return { ...group.rows[0]!, movements: ids };
  });
}
const cancel = (groupId: string, reason: string | null, as: string | null = userId) =>
  withTransaction(db.app, as, (client) =>
    client.query('UPDATE operation_groups SET cancelled_at = now(), cancel_reason = $2 WHERE id = $1', [groupId, reason]),
  );

describe('الحوالة: دخول وخروج برقم واحد', () => {
  it('الرصيد بعد الحوالة: +المستلم على حساب الدخول، −المسلَّم من حساب الخروج', async () => {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await operation('TRANSFER', [
      { type: 'IN', amount: '200', currency: 'USD', destination: usd.id, party: 'يوسف ن.' },
      { type: 'OUT', amount: '700.50', currency: 'ILS', source: ils.id, party: 'يوسف ن.' },
    ]);
    expect(op.number).toMatch(/^TR-\d{4,}$/);
    expect(Number(op.number.slice(3))).toBeGreaterThanOrEqual(1001);
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
    expect(await balanceOf(db, ils.id)).toBe('4299.5000');

    const entries = await db.app.query<{ amount: string; description: string }>(
      'SELECT amount::text, description FROM ledger_entries WHERE source_id = ANY ($1) ORDER BY id',
      [op.movements],
    );
    expect(entries.rows).toEqual([
      { amount: '200.0000', description: `استلام حوالة ${op.number} · يوسف ن.` },
      { amount: '-700.5000', description: `تسليم حوالة ${op.number} · يوسف ن.` },
    ]);
  });

  it('الأرقام لا تتكرر وتتزايد، وللنقل الداخلي تسلسل مستقل', async () => {
    const a = await account('USD', '100');
    const b = await account('USD', '0', 'البنك العربي');
    const first = await operation('TRANSFER', [{ type: 'IN', amount: '1', currency: 'USD', destination: a.id, party: 'س' }]);
    const second = await operation('TRANSFER', [{ type: 'IN', amount: '1', currency: 'USD', destination: a.id, party: 'س' }]);
    const internal = await operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '5', currency: 'USD', source: a.id, destination: b.id }]);
    expect(Number(second.number.slice(3))).toBe(Number(first.number.slice(3)) + 1);
    expect(internal.number).toMatch(/^NT-\d{4}$/);
    await expectDbError(db.owner.query('UPDATE operation_groups SET number = $1 WHERE id = $2', [first.number, second.id]), 'MD003');
  });

  it('اسم الطرف إلزامي حتى للزبون العابر', async () => {
    const usd = await account('USD', '10');
    await expectDbError(operation('TRANSFER', [{ type: 'IN', amount: '5', currency: 'USD', destination: usd.id }]), '23514');
    await expectDbError(operation('TRANSFER', [{ type: 'IN', amount: '5', currency: 'USD', destination: usd.id, party: '  ' }]), '23514');
  });

  it('الربح اليدوي يُحفظ مع الحوالة ولا يولّد أي قيد', async () => {
    const usdt = await account('USDT', '500', 'Binance');
    const op = await operation('TRANSFER', [{ type: 'IN', amount: '100', currency: 'USDT', destination: usdt.id, party: 'أبو كريم' }], { profit: ['15', 'USDT'] });
    expect(await balanceOf(db, usdt.id)).toBe('600.0000');
    const entries = await db.app.query('SELECT 1 FROM ledger_entries WHERE source_id = $1', [op.id]);
    expect(entries.rowCount).toBe(0);
    await expectDbError(operation('TRANSFER', [], { profit: ['5', 'ILS'] }), '23514');
    await expectDbError(operation('TRANSFER', [], { profit: ['-5', 'USD'] }), '23514');
    await expectDbError(operation('INTERNAL_TRANSFER', [], { profit: ['5', 'USD'] }), '23514');
  });
});

describe('النقل الداخلي', () => {
  it('−المبلغ من المصدر، +(المبلغ − الخصم) للوجهة', async () => {
    const source = await account('USD', '2500', 'PayPal');
    const destination = await account('USD', '14500');
    const op = await operation('INTERNAL_TRANSFER', [
      { type: 'INTERNAL', amount: '1000', currency: 'USD', commission: '20', source: source.id, destination: destination.id },
    ]);
    expect(await balanceOf(db, source.id)).toBe('1500.0000');
    expect(await balanceOf(db, destination.id)).toBe('15480.0000');
    const entries = await db.app.query<{ amount: string }>('SELECT amount::text FROM ledger_entries WHERE source_id = $1 ORDER BY id', [op.movements[0]]);
    expect(entries.rows.map((r) => r.amount)).toEqual(['-1000.0000', '980.0000']);
  });

  it('بنفس العملة فقط، وبين حسابين مختلفين، والخصم أقل من المبلغ', async () => {
    const usd = await account('USD', '100');
    const ils = await account('ILS', '100');
    const other = await account('USD', '0', 'البنك العربي');
    await expectDbError(operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '10', currency: 'USD', source: usd.id, destination: ils.id }]), 'MD007');
    await expectDbError(operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '10', currency: 'USD', source: usd.id, destination: usd.id }]), '23514');
    await expectDbError(operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '10', currency: 'USD', commission: '10', source: usd.id, destination: other.id }]), '23514');
    await expectDbError(operation('TRANSFER', [{ type: 'INTERNAL', amount: '10', currency: 'USD', source: usd.id, destination: other.id }]), 'MD020');
  });
});

describe('ما ترفضه القاعدة', () => {
  it('الخروج بأكثر من رصيد الحساب، في الحوالة والنقل الداخلي', async () => {
    const usd = await account('USD', '1000');
    const other = await account('USD', '0', 'البنك العربي');
    await expect(operation('TRANSFER', [{ type: 'OUT', amount: '1000.01', currency: 'USD', source: usd.id, party: 'س' }])).rejects.toMatchObject({
      code: 'MD021',
      message: 'المبلغ أكبر من رصيد حساب المصدر (1,000.00 USD).',
    });
    await expectDbError(operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '2000', currency: 'USD', source: usd.id, destination: other.id }]), 'MD021');
    // كامل الرصيد مسموح
    await operation('TRANSFER', [{ type: 'OUT', amount: '1000', currency: 'USD', source: usd.id, party: 'س' }]);
    expect(await balanceOf(db, usd.id)).toBe('0.0000');
  });

  it('ما دخل في الحوالة نفسها يُحتسب في رصيد التسليم', async () => {
    const usd = await account('USD', '0');
    await operation('TRANSFER', [
      { type: 'IN', amount: '300', currency: 'USD', destination: usd.id, party: 'س' },
      { type: 'OUT', amount: '250', currency: 'USD', source: usd.id, party: 'ص' },
    ]);
    expect(await balanceOf(db, usd.id)).toBe('50.0000');
  });

  it('حساب غير نشط لا تُسجَّل عليه حركة جديدة', async () => {
    const usd = await account('USD', '100');
    await db.app.query("UPDATE accounts SET status = 'FROZEN' WHERE id = $1", [usd.accountId]);
    await expectDbError(operation('TRANSFER', [{ type: 'IN', amount: '5', currency: 'USD', destination: usd.id, party: 'س' }]), 'MD020');
    await expectDbError(operation('TRANSFER', [{ type: 'OUT', amount: '5', currency: 'USD', source: usd.id, party: 'س' }]), 'MD020');
  });

  it('التاريخ: السابق مسموح، والمستقبل وما قبل الرصيد الافتتاحي مرفوضان', async () => {
    const usd = await account('USD', '100');
    await db.app.query("UPDATE account_currencies SET opening_date = current_date - 10 WHERE id = $1", [usd.id]);
    const move = (at: string): Movement => ({ type: 'IN', amount: '5', currency: 'USD', destination: usd.id, party: 'س', at });
    const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    await operation('TRANSFER', [move(days(-3))]);
    await expectDbError(operation('TRANSFER', [move(days(1))]), 'MD022');
    await expectDbError(operation('TRANSFER', [move(days(-20))]), 'MD022');
    const row = await db.app.query<{ ok: boolean }>(
      "SELECT business_date = (transfer_at AT TIME ZONE 'Asia/Jerusalem')::date AS ok FROM transfers WHERE destination_account_currency_id = $1",
      [usd.id],
    );
    expect(row.rows).toEqual([{ ok: true }]);
  });

  it('عملة الحركة = عملة الحساب', async () => {
    const usd = await account('USD', '100');
    await expectDbError(operation('TRANSFER', [{ type: 'IN', amount: '5', currency: 'ILS', destination: usd.id, party: 'س' }]), 'MD007');
  });
});

describe('الإلغاء بدل الحذف', () => {
  async function sample() {
    const usd = await account('USD', '1000');
    const ils = await account('ILS', '5000');
    const op = await operation('TRANSFER', [
      { type: 'IN', amount: '200', currency: 'USD', destination: usd.id, party: 'يوسف' },
      { type: 'OUT', amount: '700', currency: 'ILS', source: ils.id, party: 'يوسف' },
    ]);
    return { usd, ils, op };
  }

  it('الإلغاء بسبب يعكس الأثر على كل الحركات معاً، وتبقى في السجل', async () => {
    const { usd, ils, op } = await sample();
    await cancel(op.id, '  أُدخلت بالخطأ ');
    expect(await balanceOf(db, usd.id)).toBe('1000.0000');
    expect(await balanceOf(db, ils.id)).toBe('5000.0000');
    const rows = await db.app.query<{ cancel_reason: string; cancelled_by: string; amount: string }>(
      'SELECT cancel_reason, cancelled_by, amount::text FROM transfers WHERE group_id = $1 ORDER BY id',
      [op.id],
    );
    expect(rows.rows).toEqual([
      { cancel_reason: 'أُدخلت بالخطأ', cancelled_by: userId, amount: '200.0000' },
      { cancel_reason: 'أُدخلت بالخطأ', cancelled_by: userId, amount: '700.0000' },
    ]);
    expect((await db.app.query('SELECT 1 FROM ledger_entries WHERE source_id = ANY ($1)', [op.movements])).rowCount).toBe(0);
  });

  it('الإلغاء بدون سبب أو بدون عضو مرفوض، والأثر يبقى', async () => {
    const { usd, op } = await sample();
    await expectDbError(cancel(op.id, null), 'MD001');
    await expectDbError(cancel(op.id, '   '), 'MD001');
    await expectDbError(cancel(op.id, 'سبب', null), 'MD001');
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
  });

  it('الحذف ممنوع، حتى لمالك القاعدة', async () => {
    const { op } = await sample();
    await expectDbError(db.app.query('DELETE FROM transfers WHERE group_id = $1', [op.id]), '42501');
    await expectDbError(db.owner.query('DELETE FROM transfers WHERE group_id = $1', [op.id]), 'MD002');
    await expectDbError(db.owner.query('DELETE FROM operation_groups WHERE id = $1', [op.id]), 'MD002');
  });

  it('لا تعديل بعد الحفظ، ولا تُلغى حركة وحدها', async () => {
    const { usd, op } = await sample();
    await expectDbError(db.app.query('UPDATE transfers SET amount = 1 WHERE group_id = $1', [op.id]), 'MD003');
    await expectDbError(db.app.query("UPDATE operation_groups SET notes = 'x' WHERE id = $1", [op.id]), 'MD003');
    await expectDbError(
      withTransaction(db.app, userId, (client) =>
        client.query("UPDATE transfers SET cancelled_at = now(), cancel_reason = 'سبب' WHERE id = $1", [op.movements[0]]),
      ),
      'MD003',
    );
    expect(await balanceOf(db, usd.id)).toBe('1200.0000');
  });

  it('العملية الملغاة لا تُعدَّل ولا يُتراجع عن إلغائها', async () => {
    const { op } = await sample();
    await cancel(op.id, 'مكررة');
    await expectDbError(cancel(op.id, 'سبب آخر'), 'MD003');
    await expectDbError(
      db.app.query('UPDATE operation_groups SET cancelled_at = NULL, cancelled_by = NULL, cancel_reason = NULL WHERE id = $1', [op.id]),
      'MD003',
    );
    await expectDbError(db.app.query('UPDATE transfers SET amount = 1 WHERE group_id = $1', [op.id]), 'MD003');
  });

  it('حركة ملغاة تبقى «حركة على الحساب»: الرصيد الافتتاحي مقفل والحساب لا يُحذف', async () => {
    const { usd, op } = await sample();
    await cancel(op.id, 'خطأ');
    await expectDbError(db.app.query('UPDATE account_currencies SET initial_balance = 5 WHERE id = $1', [usd.id]), 'MD004');
    await expectDbError(db.app.query('DELETE FROM accounts WHERE id = $1', [usd.accountId]), 'MD004');
  });

  it('إلغاء نقل داخلي يعيد الرصيدين', async () => {
    const source = await account('USD', '500');
    const destination = await account('USD', '0', 'البنك العربي');
    const op = await operation('INTERNAL_TRANSFER', [{ type: 'INTERNAL', amount: '100', currency: 'USD', commission: '3', source: source.id, destination: destination.id }]);
    await cancel(op.id, 'حساب خاطئ');
    expect(await balanceOf(db, source.id)).toBe('500.0000');
    expect(await balanceOf(db, destination.id)).toBe('0.0000');
  });
});

describe('واجهة النقل الداخلي', () => {
  const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/internal-transfers', cookies, payload: payload as object });

  it('مقارنة المبالغ بلا float', () => {
    expect(compareAmounts('1000.01', '1000')).toBe(1);
    expect(compareAmounts('0.1000', '0.1')).toBe(0);
    expect(compareAmounts('-1', '0')).toBe(-1);
    expect(compareAmounts('99999999999999.9999', '99999999999999.9998')).toBe(1);
  });

  it('نقل مع خصم، والرقم يعود للواجهة', async () => {
    const source = await account('USD', '2500', 'PayPal');
    const destination = await account('USD', '0');
    const response = await post({ sourceId: source.id, destinationId: destination.id, amount: '1,000.00', discount: '20', notes: 'سحب PayPal' });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ currency: 'USD' });
    expect(response.json().number).toMatch(/^NT-\d{4}$/);
    expect(await balanceOf(db, source.id)).toBe('1500.0000');
    expect(await balanceOf(db, destination.id)).toBe('980.0000');
    const saved = await db.app.query<{ notes: string; created_by: string }>('SELECT notes, created_by FROM operation_groups WHERE id = $1', [response.json().id]);
    expect(saved.rows[0]).toEqual({ notes: 'سحب PayPal', created_by: userId });
  });

  it('الأخطاء بنصوص التصميم، وكلها معاً', async () => {
    const source = await account('USD', '500');
    const destination = await account('USD', '0', 'البنك العربي');
    const ils = await account('ILS', '0');
    const errors = async (payload: object) => (await post({ sourceId: source.id, destinationId: destination.id, ...payload })).json().error.errors as string[];
    expect(await errors({ amount: '', discount: '-1' })).toEqual(['أدخل مبلغاً صحيحاً أكبر من صفر.', 'قيمة الخصم يجب أن تكون صفراً أو أكثر.']);
    expect(await errors({ amount: '600' })).toEqual(['المبلغ أكبر من رصيد حساب المصدر (500.00 USD).']);
    expect(await errors({ amount: '100', discount: '100' })).toEqual(['الخصم يجب أن يكون أقل من المبلغ قبل الخصم.']);
    expect(await errors({ amount: '100', destinationId: source.id })).toEqual(['لا يوجد حساب وجهة آخر بهذه العملة.']);
    expect(await errors({ amount: '100', destinationId: ils.id })).toEqual(['النقل الداخلي بنفس العملة فقط.']);
    expect(await balanceOf(db, source.id)).toBe('500.0000');
    expect((await app.inject({ method: 'POST', url: '/api/internal-transfers', payload: {} })).statusCode).toBe(401);
  });

  it('قائمة الحسابات: النشطة فقط، مع الرقم المتوقع', async () => {
    const active = await account('USD', '10');
    const closed = await account('USD', '10');
    await db.app.query("UPDATE accounts SET status = 'CLOSED' WHERE id = $1", [closed.accountId]);
    const data = (await app.inject({ method: 'GET', url: '/api/transfer-accounts', cookies })).json() as {
      accounts: { id: string; balance: string; currency: string; title: string }[];
      nextNumbers: { transfer: string; internal: string };
    };
    expect(data.accounts.find((a) => a.id === active.id)).toMatchObject({ balance: '10.0000', currency: 'USD' });
    expect(data.accounts.some((a) => a.id === closed.id)).toBe(false);
    expect(data.nextNumbers.transfer).toMatch(/^TR-\d{4,}$/);
    expect(data.nextNumbers.internal).toMatch(/^NT-\d{4}$/);
  });
});
