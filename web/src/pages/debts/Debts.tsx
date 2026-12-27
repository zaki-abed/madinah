import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Avatar } from '../../components/Avatar';
import { Cur } from '../../components/Cur';
import { DateCell } from '../../components/DateCell';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/debts.css';
import '../../styles/customers-extra.css';
import { errorMessage } from '../accounts/data';
import { DEBT_CURRENCIES, fmtD, tempAge, type Customer } from '../customers/shared';
import { CancelLegacyDialog, LegacyDebtDialog, LEGACY_CURRENCIES } from './LegacyDebtDialog';

// شاشة «الديون» (قرار 27/12/2026، القاعدة 48): تبويبان لا تُجمع أرقامهما.
//  - «الديون المؤقتة» (الافتتاحي): كل دين من حوالة بما بقي منه، الأقدم أولاً، بشارة عمره.
//  - «الديون القديمة»: ديون ما قبل النظام، تُسجَّل من «تسجيل دين قديم» وتُلغى بسبب، بلا ألوان عمر.
// السداد من نموذج الحوالة («سداد دين»)، والزر هنا يفتحه على الزبون والنوع مختارين.

/** دين مؤقت مفتوح (من /api/debts). */
export interface TempDebt {
  id: string;
  customerId: string;
  customer: string;
  address: string | null;
  active: boolean;
  operationId: string;
  ref: string;
  kind: 'DEBT' | 'UNIFY_IN';
  currency: string;
  amount: string;
  remaining: string;
  date: string;
  days: number;
}
/** دين قديم مسجّل، ومعه الملغى. */
interface LegacyDebt {
  id: string;
  number: string;
  customerId: string;
  customer: string;
  address: string | null;
  active: boolean;
  currency: string;
  amount: string;
  remaining: string;
  date: string;
  note: string | null;
  imported: boolean;
  lastPaymentDate: string | null;
  lastPaymentAmount: string | null;
  cancelled: boolean;
  reason: string | null;
}

type Tab = 'temp' | 'legacy';
type Age = 'all' | 'watch' | 'late';
const m2 = (value: string) => formatAmount(value);
const positive = (value: string) => !value.startsWith('-') && /[1-9]/.test(value);
const people = (n: number) => `${n}${n === 1 ? ' زبون' : ' زبائن'}`;
const repayLink = (customerId: string, cls: Tab, currency: string) =>
  `/transfers/new?repay=${customerId}&class=${cls}&cur=${currency}`;

/** مجموع كل عملة وعدد زبائنها، لكروت الملخص. كل تبويب بأرقامه وحده. */
function totalsOf(rows: { customerId: string; currency: string; remaining: string }[], currencies: readonly string[]) {
  return currencies
    .map((currency) => {
      const list = rows.filter((r) => r.currency === currency && positive(r.remaining));
      return { currency, amount: m2(sumAmounts(list.map((r) => r.remaining))), n: new Set(list.map((r) => r.customerId)).size };
    })
    .filter((t) => t.n > 0);
}

export function Debts() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'legacy' ? 'legacy' : 'temp';
  const [temporary, setTemporary] = useState<TempDebt[]>([]);
  const [legacy, setLegacy] = useState<LegacyDebt[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [today, setToday] = useState('');
  const [q, setQ] = useState('');
  const [cur, setCur] = useState('all');
  const [age, setAge] = useState<Age>('all');
  const [showClosed, setShowClosed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<LegacyDebt | null>(null);
  const [flash, setFlash] = useState('');
  const [pageErr, setPageErr] = useState('');

  const reload = useCallback(async () => {
    try {
      const [data, people] = await Promise.all([
        api<{ today: string; temporary: TempDebt[]; legacy: LegacyDebt[] }>('GET', '/api/debts'),
        api<{ customers: Customer[] }>('GET', '/api/customers'),
      ]);
      setTemporary(data.temporary);
      setLegacy(data.legacy);
      setToday(data.today);
      setCustomers(people.customers);
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);
  useEffect(() => {
    document.title = 'الديون · مكتب المدينة';
    void reload();
  }, [reload]);

  const pickTab = (next: Tab) => () => {
    setParams(next === 'legacy' ? { tab: 'legacy' } : {}, { replace: true });
    setCur('all');
    setFlash('');
  };
  const query = q.trim();
  const matchName = (name: string) => !query || name.includes(query);

  // ── الديون المؤقتة ──
  const tempTotals = totalsOf(temporary, DEBT_CURRENCIES);
  const tempDebtors = new Set(temporary.map((d) => d.customerId)).size;
  const tempLate = temporary.filter((d) => d.days >= 10).length;
  const tempRows = temporary.filter((d) => {
    if (cur !== 'all' && d.currency !== cur) return false;
    if (age === 'watch' && !(d.days >= 4 && d.days < 10)) return false;
    if (age === 'late' && d.days < 10) return false;
    return matchName(d.customer);
  });

  // ── الديون القديمة ──
  const legacyLive = legacy.filter((d) => !d.cancelled);
  const legacyTotals = totalsOf(legacyLive, LEGACY_CURRENCIES);
  const legacyDebtors = new Set(legacyLive.filter((d) => positive(d.remaining)).map((d) => d.customerId)).size;
  const legacyRows = legacy.filter((d) => {
    if (!showClosed && (d.cancelled || !positive(d.remaining))) return false;
    if (cur !== 'all' && d.currency !== cur) return false;
    return matchName(d.customer);
  });
  const closedCount = legacy.filter((d) => d.cancelled || !positive(d.remaining)).length;

  const chips = <T extends string>(current: T, list: [T, string][], pick: (value: T) => void) => (
    list.map(([value, label]) => (
      <button key={value} type="button" className={current === value ? 'on' : ''} aria-pressed={current === value} onClick={() => pick(value)}>{label}</button>
    ))
  );
  const curList = tab === 'temp' ? DEBT_CURRENCIES : LEGACY_CURRENCIES;
  const totals = tab === 'temp' ? tempTotals : legacyTotals;
  const debtors = tab === 'temp' ? tempDebtors : legacyDebtors;
  const who = (d: { customerId: string; customer: string; address: string | null; active: boolean }) => (
    <div className="who"><Avatar name={d.customer} /><div><Link to={`/clients/${d.customerId}`} className="nm">{d.customer}</Link>{!d.active && (<> <span className="pill neutral">موقوف</span></>)}<div className="cap">{d.address ?? '—'}</div></div></div>
  );
  const amountCell = (d: { amount: string; remaining: string; currency: string }) => (
    <><span className="bal"><b className="amt"><Cur>{m2(d.remaining)}</Cur></b><span className="en">{d.currency}</span></span>{d.amount !== d.remaining && (<div className="cap">من أصل <span className="amt">{m2(d.amount)}</span></div>)}</>
  );

  return (
    <div className="pg-debts" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
 <div><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>الديون</h1><p className="sub" style={{ margin: '4px 0 0' }}>الديون المؤقتة من الحوالات، والديون القديمة من قبل النظام. لا يُجمع النوعان.</p></div>
 {tab === 'legacy' && (<button className="btn pri" type="button" onClick={() => { setAdding(true); setFlash(''); }}>تسجيل دين قديم</button>)}
</header>

<div className="dtabs" role="tablist" aria-label="نوع الدين">
 <button type="button" role="tab" aria-selected={tab === 'temp'} className={`tab${tab === 'temp' ? ' on' : ''}`} onClick={pickTab('temp')}>الديون المؤقتة</button>
 <button type="button" role="tab" aria-selected={tab === 'legacy'} className={`tab${tab === 'legacy' ? ' on' : ''}`} onClick={pickTab('legacy')}>الديون القديمة</button>
</div>

{flash && (<div className="flash" role="status">{flash}</div>)}
{pageErr && (<div className="err" role="alert">{pageErr}</div>)}

<section className="card sts" aria-label={tab === 'temp' ? 'مجموع الديون المؤقتة' : 'مجموع الديون القديمة'}>
 <div className="st"><span className="cap">الزبائن المدينون</span><b className="amt"><Cur>{String(debtors)}</Cur></b>{tab === 'temp' && (<span className="cap">{tempLate ? `${tempLate} ${tempLate === 1 ? 'دين متأخر' : 'ديون متأخرة'}` : 'لا ديون متأخرة'}</span>)}</div>
 {totals.map((t) => (<div className="st" key={t.currency} style={{ ['--t' as string]: 'var(--c-out)' }}><span className="cap">{tab === 'temp' ? 'لنا عند الزبائن' : 'ديون قديمة لنا'}</span><b className="amt"><Cur>{`${t.amount} ${t.currency}`}</Cur></b><span className="cap">{people(t.n)}</span></div>))}
</section>
<p className="cap" style={{ margin: '-12px 0 0', fontSize: 'var(--fs-body)' }}>
 {tab === 'temp'
   ? (<>الدين المؤقت يُسجَّل من <Link to="/transfers/new" style={{ fontWeight: '500', textDecoration: 'none' }}>حوالة جديدة</Link> («استلمنا جزءاً» أو «لم نستلم شيئاً»). من اليوم الرابع «تحتاج متابعة»، ومن اليوم العاشر «متأخر».</>)
   : (<>الدين القديم لا يدخل في رأس المال ولا في أي رصيد حساب، ولا يُحذف: يُلغى مع ذكر السبب. التسديد من نموذج الحوالة باختيار «سداد دين».</>)}
</p>

<section className="card" style={{ overflow: 'hidden' }} aria-label={tab === 'temp' ? 'الديون المؤقتة' : 'الديون القديمة'}>
 <div className="tb">
  <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="اسم الزبون" /></label>
  <div className="tb-g"><span className="cap" style={{ fontWeight: '500' }}>العملة</span><div className="xa-seg" role="group" aria-label="العملة">{chips(cur, [['all', 'الكل'], ...curList.map((k): [string, string] => [k, k])], setCur)}</div></div>
  {tab === 'temp'
    ? (<div className="tb-g"><span className="cap" style={{ fontWeight: '500' }}>عمر الدين</span><div className="xa-seg" role="group" aria-label="عمر الدين">{chips<Age>(age, [['all', 'الكل'], ['watch', 'تحتاج متابعة'], ['late', 'متأخر']], setAge)}</div></div>)
    : (<label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)', cursor: 'pointer', marginInlineStart: 'auto' }}><input type="checkbox" checked={showClosed} onChange={() => setShowClosed((v) => !v)} style={{ width: '16px', height: '16px', accentColor: 'var(--c-brand)' }} />إظهار المسدَّدة والملغاة</label>)}
 </div>
 <div style={{ overflowX: 'auto' }}>
 {tab === 'temp' ? (
  <table className="tbl bd">
   <thead><tr><th>الزبون</th><th>المبلغ المتبقي</th><th>الحوالة</th><th>عمر الدين</th><th><span className="vh">إجراءات</span></th></tr></thead>
   <tbody>{tempRows.map((d) => {
     const badge = tempAge(d.days);
     return (
      <tr key={d.id}>
       <td>{who(d)}</td>
       <td>{amountCell(d)}</td>
       <td><div className="dref"><DateCell date={fmtD(d.date)} /><span className="cap">{d.kind === 'UNIFY_IN' ? 'توحيد' : 'حوالة'} <span className="en">{d.ref}</span></span></div></td>
       <td><span className={badge.cls}>{badge.text}</span></td>
       <td><div className="acts">{d.active && (<Link className="btn sm" to={repayLink(d.customerId, 'temp', d.currency)}>سداد دين</Link>)}<Link to={`/clients/${d.customerId}`} className="open">فتح الملف ←</Link></div></td>
      </tr>
     );
   })}</tbody>
  </table>
 ) : (
  <table className="tbl bd">
   <thead><tr><th>الزبون</th><th>المبلغ</th><th>من تاريخ</th><th>آخر دفعة</th><th>ملاحظة</th><th><span className="vh">إجراءات</span></th></tr></thead>
   <tbody>{legacyRows.map((d) => (
    <tr key={d.id} className={d.cancelled ? 'cx' : ''}>
     <td>{who(d)}</td>
     <td>{d.cancelled
       ? (<><span className="bal"><b className="amt" style={{ textDecoration: 'line-through', color: 'var(--c-text-2)' }}>{m2(d.amount)}</b><span className="en">{d.currency}</span></span> <span className="age a-d">ملغى</span></>)
       : positive(d.remaining) ? amountCell(d)
         : (<><span className="bal"><b className="amt">{m2(d.amount)}</b><span className="en">{d.currency}</span></span> <span className="age a-ok">مسدَّد بالكامل</span></>)}</td>
     <td><span className="amt">{fmtD(d.date)}</span><div className="cap en">{d.number}</div></td>
     <td>{d.lastPaymentDate
       ? (<><span className="amt">{fmtD(d.lastPaymentDate)}</span><div className="cap"><Cur>{`${m2(d.lastPaymentAmount ?? '0')} ${d.currency}`}</Cur></div></>)
       : (<span className="nil">—</span>)}</td>
     <td className="dnote">{d.cancelled ? (<span className="cap">السبب: {d.reason}</span>) : (d.note ?? <span className="nil">—</span>)}</td>
     <td><div className="acts">
      {!d.cancelled && d.active && positive(d.remaining) && (<Link className="btn sm" to={repayLink(d.customerId, 'legacy', d.currency)}>سداد دين</Link>)}
      {!d.cancelled && (<button type="button" className="tb-b" onClick={() => { setCancelling(d); setFlash(''); }}>إلغاء</button>)}
     </div></td>
    </tr>
   ))}</tbody>
  </table>
 )}
 </div>
 {(tab === 'temp' ? !tempRows.length : !legacyRows.length) && (<div className="sub" style={{ padding: '20px', textAlign: 'center' }}>{tab === 'temp' ? (temporary.length ? 'لا توجد ديون مطابقة' : 'لا توجد ديون مؤقتة مفتوحة') : (legacy.length ? 'لا توجد ديون مطابقة' : 'لا توجد ديون قديمة مسجّلة')}</div>)}
 <div className="cap" style={{ padding: '12px 20px', fontSize: 'var(--fs-body)' }}>
  {tab === 'temp'
    ? `${tempRows.length} من ${temporary.length} ديون مفتوحة · الأقدم أولاً`
    : `${legacyRows.length} من ${legacy.length} ديون قديمة${showClosed || !closedCount ? '' : ` · ${closedCount} مسدَّدة أو ملغاة مخفية`}`}
 </div>
</section>

{adding && (
  <LegacyDebtDialog
    customers={customers.filter((c) => c.active)}
    today={today}
    onClose={() => setAdding(false)}
    onSaved={async (text) => {
      setAdding(false);
      await reload();
      setFlash(text);
    }}
  />
)}
{cancelling && (
  <CancelLegacyDialog
    debt={cancelling}
    onClose={() => setCancelling(null)}
    onDone={async (text) => {
      setCancelling(null);
      await reload();
      setFlash(text);
    }}
  />
)}
</main>
    </div>
  );
}
