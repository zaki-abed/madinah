/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, useEffect, useState } from 'react';
import { api } from '../../api';
import { useBalances } from '../../balances';
import { DateCell } from '../../components/DateCell';
import { formatAmount, isNegative, sumAmounts } from '../../money';
import { errorMessage } from '../accounts/data';
import { Cur } from '../../components/Cur';
import { Move, mvColor } from '../../components/Move';

// كشف الحساب المشترك (لوحة BankAccounts.dc.html): صفحات الحسابات الأربع وتبويب «الكشف» في «البطاقات والربط» (القرار 31).
// يُقرأ من دفتر القيود: رصيد أول الفترة، الحركات برصيدها الجاري، والإجماليات. للعرض فقط.

interface Statement {
  currency: string;
  opening: { date: string; balance: string };
  rows: {
    id: string; date: string; title: string; kind: string; amount: string; balance: string;
    /** الحوالة والنقل الداخلي: أجزاء الوصف كما في اللوحات. */
    transfer: { type: 'IN' | 'OUT' | 'INTERNAL'; number: string; party: string | null; gross: string | null; discount: string | null; fromOffice: boolean; hasDebt: boolean; profit: string | null; profitCurrency: string | null } | null;
  }[];
  totals: { debit: string; credit: string; count: number };
  closing: { date: string; balance: string };
}
const HIDDEN = '••••••';
const showDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

/** «هذا الشهر» و«الشهر الماضي» بتوقيت القدس. */
function monthRange(offset: number): [string, string] {
  const [year, month] = today().split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(year, month - 1 + offset, 1));
  const last = new Date(Date.UTC(year, month + offset, 0));
  return [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)];
}

export interface StatementAccount {
  id: string;
  provider: string;
  name: string;
  currencies: { id: string; currency: string; balance: string }[];
}

export function useStatement(A: StatementAccount | undefined) {
  const balances = useBalances();
  const [cur, setCur] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [desc, setDesc] = useState(false);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [err, setErr] = useState('');
  const setPageErr = setErr;
  const accountId = A?.id ?? '';

  // الانتقال لحساب آخر يعيد الكشف لعملته الأولى ولكل الفترة
  useEffect(() => {
    setCur('');
    setFrom('');
    setTo('');
    setQ('');
    setErr('');
  }, [accountId]);

  const money = (value: string) => (balances.hidden ? HIDDEN : formatAmount(value).replace('−', ''));
  const side = (balance: string) => (isNegative(balance) ? 'سالب' : '');
  const currency = A?.currencies.find((c) => c.currency === cur) ?? A?.currencies[0];

  // كشف العملة المختارة للفترة المختارة
  useEffect(() => {
    if (!currency) {
      setStatement(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    api<Statement>('GET', `/api/account-currencies/${currency.id}/statement?${params}`)
      .then((data) => {
        if (!cancelled) setStatement(data);
      })
      .catch((caught) => {
        if (!cancelled) setPageErr(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [currency?.id, from, to]);

  const query = q.trim().toLowerCase();
  const rows = (statement?.rows ?? []).filter((row) => !query || `${row.title} ${row.kind}`.toLowerCase().includes(query));
  const shown = desc ? [...rows].reverse() : rows;
  const [thisFrom, thisTo] = monthRange(0);
  const [lastFrom, lastTo] = monthRange(-1);
  const presets: [string, string, string][] = [['كل الفترة', '', ''], ['هذا الشهر', thisFrom, thisTo], ['الشهر الماضي', lastFrom, lastTo]];
  // وصف سطر الكشف كما في اللوحات (قرار 05/12/2026 رقم 20): السطر الأول نوع الحركة والطرف، والثاني رقم العملية،
  // والثالث (كهرماني) عند الدين أو الخصم أو الربح. غير الحوالات يبقى بوصف القيد.
  const describe = (row: Statement['rows'][number]) => {
    const t = row.transfer;
    if (!t) return { l1: row.title, l2: row.kind === row.title ? '' : row.kind, l3: '', hasL3: false };
    const out = isNegative(row.amount);
    const l1 = t.type === 'INTERNAL' ? `نقل داخلي ${out ? 'إلى' : 'من'} ${t.party ?? ''}` : `${t.type === 'IN' ? 'استلام' : 'تسليم'} حوالة · ${t.party ?? ''}`;
    const l2 = [`رقم العملية ${t.number}`, t.fromOffice ? 'من رصيد المكتب' : '', t.gross ? `قبل الخصم ${money(t.gross)}` : ''].filter(Boolean).join(' · ');
    const l3 = t.discount ? `خصم ${money(t.discount)} · ليس ربحاً` : t.hasDebt ? 'عليها دين' : t.profit ? `ربح ${money(t.profit)} ${t.profitCurrency ?? ''}`.trim() : '';
    return { l1, l2, l3, hasL3: !!l3 };
  };
  const inRows = rows.filter((r) => !isNegative(r.amount));
  const outRows = rows.filter((r) => isNegative(r.amount));
  const countText = (n: number) => (n === 0 ? 'لا حركات' : n === 1 ? 'حركة واحدة' : n === 2 ? 'حركتان' : n <= 10 ? `${n} حركات` : `${n} حركة`);
  /** المبلغ بإشارته، بلا إشارة للصفر ولا عند إخفاء الأرصدة. */
  const signed = (sign: string, value: string | undefined) => {
    if (!statement || value === undefined) return '';
    const shown = money(value);
    if (balances.hidden) return shown;
    return Number(value) === 0 ? '—' : `${sign}${shown}`;
  };
  const vm: any = {
    showCurBar: (A?.currencies.length ?? 0) > 1,
    curTabs: (A?.currencies ?? []).map((c) => {
      const on = c.id === currency?.id;
      return { amount: money(c.balance), code: c.currency, label: `رصيد ${c.currency}`, bal: `${money(c.balance)} ${c.currency}`, cls: on ? 'on' : '', sel: on ? 'true' : 'false', go: () => setCur(c.currency) };
    }),
    hasFlash: false, flash: '',
    bsName: A ? `${A.provider} – ${A.name}` : '', bsCur: currency?.currency ?? '',
    bsRange: `${from ? showDate(from) : 'بداية الحساب'} – ${to ? showDate(to) : 'اليوم'}`,
    bsFrom: from, bsTo: to, bsQ: q,
    bsOnFrom: (e: { target: { value: string } }) => setFrom(e.target.value),
    bsOnTo: (e: { target: { value: string } }) => setTo(e.target.value),
    bsOnQ: (e: { target: { value: string } }) => setQ(e.target.value),
    bsPresets: presets.map(([label, f, t]) => {
      const on = from === f && to === t;
      return { label, cls: `chipf${on ? ' on' : ''}`, pressed: on ? 'true' : 'false', go: () => { setFrom(f); setTo(t); } };
    }),
    bsSortLabel: desc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً', bsToggleSort: () => setDesc(!desc),
    bsSearching: !!query,
    bsOpenDate: showDate(statement?.opening.date ?? ''), bsOpenBal: statement ? money(statement.opening.balance) : '', bsOpenSide: statement ? side(statement.opening.balance) : '',
    bsRows: shown.map((row) => ({
      d: showDate(row.date), ...describe(row),
      dr: isNegative(row.amount) ? money(row.amount) : '', cr: isNegative(row.amount) ? '' : money(row.amount),
      bal: money(row.balance), side: side(row.balance),
    })),
    bsEmpty: shown.length === 0,
    // عند البحث: المجاميع والعدد للسطور الظاهرة فقط، كما في اللوحة
    bsDr: statement ? money(query ? sumAmounts(rows.filter((r) => isNegative(r.amount)).map((r) => r.amount)) : statement.totals.debit) : '',
    bsCr: statement ? money(query ? sumAmounts(rows.filter((r) => !isNegative(r.amount)).map((r) => r.amount)) : statement.totals.credit) : '',
    // شريط الملخص: الوارد والصادر بإشارتهما وعدد حركاتهما، وتسمية الرصيد الأخير حسب نهاية الفترة
    bsCrTxt: signed('+', query ? sumAmounts(inRows.map((r) => r.amount)) : statement?.totals.credit),
    bsDrTxt: signed('−', query ? sumAmounts(outRows.map((r) => r.amount)) : statement?.totals.debit),
    bsInCount: countText(inRows.length), bsOutCount: countText(outRows.length),
    bsCloseLabel: !statement || statement.closing.date >= today() ? 'الرصيد الحالي' : 'رصيد النهاية',
    bsCount: statement ? (rows.length === 0 ? 'لا حركات' : rows.length === 1 ? 'حركة واحدة' : rows.length === 2 ? 'حركتان' : rows.length <= 10 ? `${rows.length} حركات` : `${rows.length} حركة`) : '',
    bsClose: statement ? money(statement.closing.balance) : '', bsCloseSide: statement ? side(statement.closing.balance) : '',
    bsCloseDate: showDate(statement?.closing.date ?? ''),
  };
  return { has: !!currency, ready: !!currency && !!statement, err, vm };
}

/**
 * اختيار عملة الكشف، في سطر التبويبات نفسه (طلب 09/12/2026): كل زر يحمل رمز العملة ورصيدها الآن.
 * الحساب بعملة واحدة يظهر رصيدها نصاً بلا اختيار. يحترم «إخفاء الأرصدة».
 */
export function CurrencyPicker({ s }: { s: ReturnType<typeof useStatement> }) {
  const tabs: any[] = s.vm.curTabs;
  if (!tabs.length) return null;
  if (tabs.length === 1) return (<div className="xa-cur one"><span className="en">{tabs[0].code}</span><b className="amt"><Cur>{tabs[0].amount}</Cur></b></div>);
  return (
    <div className="xa-cur" role="tablist" aria-label="عملة الكشف">
      {tabs.map((t) => (<button type="button" role="tab" key={t.code} className={t.cls} aria-selected={t.sel} onClick={t.go}><span className="en">{t.code}</span><b className="amt"><Cur>{t.amount}</Cur></b></button>))}
    </div>
  );
}

export function StatementSection({ s }: { s: ReturnType<typeof useStatement> }) {
  const { bsCrTxt, bsDrTxt, bsInCount, bsOutCount, bsCloseLabel, bsClose, bsCloseDate, bsCloseSide, bsCount, bsCr, bsCur, bsDr, bsEmpty, bsFrom, bsName, bsOnFrom, bsOnQ, bsOnTo, bsOpenBal, bsOpenDate, bsOpenSide, bsPresets, bsQ, bsRange, bsRows, bsSearching, bsSortLabel, bsTo, bsToggleSort, curTabs, flash, hasFlash, showCurBar } = s.vm;
  return (<>

  {/* ملخص الفترة (طلب 09/12/2026): أربع خانات متساوية بلا رموز بينها، والتاريخ تحت رقمه */}
  <section className="stats4 sb4" aria-label="ملخص الفترة">
    <div className="s4"><span className="cap" style={{ fontWeight: '500' }}>رصيد البداية</span><span className="v"><Cur>{bsOpenBal}</Cur></span><span className="cap">من <span className="amt">{bsOpenDate}</span></span></div>
    <div className="s4"><span className="cap" style={{ fontWeight: '500' }}>الوارد</span><span className="v" style={{ color: mvColor(bsCrTxt, 'in') }}><Cur>{bsCrTxt}</Cur></span><span className="cap">{bsInCount}</span></div>
    <div className="s4"><span className="cap" style={{ fontWeight: '500' }}>الصادر</span><span className="v" style={{ color: mvColor(bsDrTxt, 'out') }}><Cur>{bsDrTxt}</Cur></span><span className="cap">{bsOutCount}</span></div>
    <div className="s4"><span style={{ fontSize: 'var(--fs-help)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>{bsCloseLabel}</span><span className="v"><Cur>{bsClose}</Cur></span><span style={{ fontSize: 'var(--fs-help)', color: 'var(--c-text-2-gray)' }}>حتى <span className="amt">{bsCloseDate}</span></span></div>
  </section>

{/* الكشف (طلب 09/12/2026): بلا رأس مكرر ولا أزرار تصدير معطّلة، عناوين عربية بتسميات الشريط، والجدول يمتد مع الصفحة برأس ثابت */}
<section className="card bscard" aria-label="كشف الحساب">
 {hasFlash && (<><div className="bsnote" style={{ background: 'var(--c-badge-ok-bg)', color: 'var(--c-in)', borderColor: '#BFE3CF' }}>{flash}</div></>)}
 <div className="bstool">
  <label className="bsf"><span>من</span><input type="date" value={bsFrom} onChange={bsOnFrom} /></label>
  <label className="bsf"><span>إلى</span><input type="date" value={bsTo} onChange={bsOnTo} /></label>
  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }} role="group" aria-label="فترات جاهزة">{bsPresets.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} style={{ height: '34px', fontSize: 'var(--fs-help)' }} onClick={c.go} aria-pressed={c.pressed}>{c.label}</button></Fragment>))}</div>
  <label className="bss"><span className="vh">بحث</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" value={bsQ} onChange={bsOnQ} placeholder="بحث برقم العملية أو الطرف" /></label>
  <button type="button" className="btn mb" onClick={bsToggleSort}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/></svg>{bsSortLabel}</button>
 </div>
 {bsSearching && (<><div className="bsnote">تُعرض نتائج البحث فقط · الرصيد الجاري لكل صف محسوب على كل الحركات، والرصيد الختامي لكامل الفترة</div></>)}
 <div className="bswrap"><table className="bst" dir="rtl">
  <thead><tr><th style={{ width: '104px' }}>التاريخ</th><th className="ar">البيان</th><th className="n" style={{ width: '130px' }}>الصادر</th><th className="n" style={{ width: '130px' }}>الوارد</th><th className="n" style={{ width: '150px' }}>الرصيد</th></tr></thead>
  <tbody>
   <tr className="ob"><td className="dt"><DateCell date={bsOpenDate} /></td><td className="ar"><b>رصيد افتتاحي</b></td><td className="n"><span className="nil">—</span></td><td className="n"><span className="nil">—</span></td><td className="n"><b>{bsOpenBal}</b><span className="bsd">{bsOpenSide}</span></td></tr>
   {bsRows.map((r: any, r_i: number) => (<Fragment key={r_i}><tr>
    <td className="dt"><DateCell date={r.d} /></td>
    <td className="ar"><span className="l1"><b>{r.l1}</b>{r.hasL3 && (<span className="l3">{r.l3}</span>)}</span><span className="l2">{r.l2}</span></td>
    <td className="n dr"><Move value={r.dr} dir="out" /></td><td className="n cr"><Move value={r.cr} dir="in" /></td>
    <td className="n"><b>{r.bal}</b><span className="bsd">{r.side}</span></td>
   </tr></Fragment>))}
   {bsEmpty && (<><tr><td colSpan={5} className="ar" style={{ textAlign: 'center', color: 'var(--c-text-2-gray)', padding: '20px' }}>لا توجد حركات في هذه الفترة</td></tr></>)}
  </tbody>
  <tfoot>
   <tr><td colSpan={2} className="ar">الإجمالي · {bsCount}</td><td className="n"><Move value={bsDr} dir="out" /></td><td className="n"><Move value={bsCr} dir="in" /></td><td className="n"></td></tr>
   <tr className="bsclose"><td colSpan={4} className="ar">الرصيد الختامي · <span className="amt">{bsCloseDate}</span></td><td className="n">{bsClose}<span className="bsd" style={{ color: 'var(--c-text-2-gray)' }}>{bsCloseSide}</span></td></tr>
  </tfoot>
 </table></div>
</section>
</>);
}
