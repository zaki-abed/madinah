import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import { errorMessage } from '../accounts/data';
import { DEBT_CURRENCIES, fmtD, type Customer } from '../customers/shared';
import { DateCell } from '../../components/DateCell';

// «كشف حساب» الزبون (لوحة Customer.dc.html): حركات الدين والسداد بكل العملات، والرصيد الجاري لكل صف بعملته.
// الدين والسداد يُسجَّلان من نموذج الحوالة، فإلغاء الحركة من هنا يلغي حوالتها كلها مع سبب إلزامي.

interface Entry {
  id: string;
  operationId: string;
  ref: string;
  date: string;
  time: string;
  kind: 'debt' | 'pay' | 'unify-out' | 'unify-in';
  currency: string;
  amount: string;
  /** التوحيد: المجموع المتفق عليه بالدولار، والعملات التي حُوّلت. */
  total: string | null;
  unified: string | null;
  /** دين الجنيه: الباقي بالجنيه وسعر الصرف. */
  sourceAmount: string | null;
  rate: string | null;
  account: string | null;
  cancelled: boolean;
  reason: string | null;
}

/** صف في الكشف: دين افتتاحي أو حركة. */
interface Line {
  key: string;
  date: string;
  currency: string;
  /** موجب = مدين (أخذ)، سالب = دائن (سدّد). */
  plus: boolean;
  amount: string;
  entry: Entry | null;
}

const m2 = (value: string) => formatAmount(value);
const countWord = (n: number) => `${n}${n > 10 || n < 3 ? ' حركة' : ' حركات'}`;
const KIND = { debt: 'دين على الزبون', pay: 'دفعة من الزبون', 'unify-out': 'توحيد بالدولار — تحويل الرصيد', 'unify-in': 'توحيد بالدولار — دين بالدولار' };

/** `version` يتغير بعد عملية من خارج الكشف (مثل التوحيد) ليُعاد تحميله. */
export function Statement({ customer, today, version, onChanged, onCounts }: { customer: Customer; today: string; version: number; onChanged: () => Promise<void>; onCounts?: (counts: Record<string, number>) => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [tab, setTab] = useState('all');
  const [showCancelled, setShowCancelled] = useState(false);
  const [desc, setDesc] = useState(false);
  const [cId, setCId] = useState<string | null>(null);
  const [cReason, setCReason] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const loaded = (await api<{ entries: Entry[] }>('GET', `/api/customers/${customer.id}/statement`)).entries;
      setEntries(loaded);
      // عدد الحركات السارية لكل عملة، لكروت الأرصدة في ملف الزبون
      const counts: Record<string, number> = {};
      for (const e of loaded) if (!e.cancelled) counts[e.currency] = (counts[e.currency] ?? 0) + 1;
      onCounts?.(counts);
      setLoadErr('');
    } catch (caught) {
      setLoadErr(errorMessage(caught));
    }
  }, [customer.id]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const list = entries ?? [];
  const allCur = tab === 'all';
  const opening = (currency: string) => customer.openings.find((o) => o.currency === currency);
  const curs = DEBT_CURRENCIES.filter((c) => opening(c) || list.some((e) => e.currency === c));

  // الصفوف بترتيب التاريخ: الدين الافتتاحي أولاً ثم الحركات. الرصيد الجاري لكل عملة على حدة، بدون الملغاة.
  const lines: Line[] = [
    ...customer.openings.map((o) => ({ key: `o-${o.currency}`, date: o.date, currency: o.currency, plus: true, amount: o.amount, entry: null })),
    ...list.map((e) => ({ key: e.id, date: e.date, currency: e.currency, plus: e.kind === 'debt' || e.kind === 'unify-in', amount: e.amount, entry: e })),
  ];
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const running = new Map<string, string>();
  const balance: Record<string, string> = {};
  for (const line of lines) {
    if (line.entry?.cancelled) continue;
    balance[line.currency] = sumAmounts([balance[line.currency] ?? '0', line.plus ? line.amount : `-${line.amount}`]);
    running.set(line.key, balance[line.currency]!);
  }
  const positive = (value: string) => !value.startsWith('-') && /[1-9]/.test(value);

  const inTab = lines.filter((l) => allCur || l.currency === tab);
  // في كشف عملة واحدة: الدين الافتتاحي يظهر في صف «رصيد افتتاحي»، لا كحركة
  const shown = inTab.filter((l) => (l.entry ? showCancelled || !l.entry.cancelled : allCur));
  const ordered = desc ? [...shown].reverse() : shown;
  const cc = (currency: string) => (allCur ? ` ${currency}` : '');
  const rows = ordered.map((l) => {
    const e = l.entry;
    const x = !!e?.cancelled;
    let l3 = '';
    if (e?.kind === 'debt' && e.rate) l3 = `استلم ${m2(e.sourceAmount!)} ج.م بسعر ${e.rate} — سُجّل بالدولار`;
    if (e?.kind === 'unify-out') l3 = `تحويل إلى دولار بسعر ${e.rate} (${e.ref})`;
    if (e?.kind === 'unify-in') l3 = `توحيد ${e.unified ?? ''} · المتفق عليه ${m2(e.total ?? '0')} USD`;
    if (x) l3 = `السبب: ${e!.reason}`;
    const rb = running.get(l.key) ?? '0';
    return {
      key: l.key, date: fmtD(l.date), cancelled: x, rowCls: x ? 'cx' : '',
      l1: e ? KIND[e.kind] : 'دين افتتاحي',
      ref: e?.ref ?? '', account: e?.account ?? '', l2: e ? '' : 'دين من قبل النظام', l3,
      dr: l.plus ? m2(l.amount) + cc(l.currency) : '', cr: l.plus ? '' : m2(l.amount) + cc(l.currency),
      strike: x ? { textDecoration: 'line-through', color: '#71717a' } : {},
      bal: x ? '—' : m2(rb) + cc(l.currency), side: !x && positive(rb) ? 'عليه' : '',
      canCancel: !!e && !x,
      cancel: () => {
        setCId(e!.id);
        setCReason('');
        setErr('');
      },
    };
  });
  const live = shown.filter((l) => !l.entry?.cancelled);
  const totDr = sumAmounts(live.filter((l) => l.plus).map((l) => l.amount));
  const totCr = sumAmounts(live.filter((l) => !l.plus).map((l) => l.amount));
  // كما في اللوحة: عدد الملغاة المخفية في كل العملات
  const hidden = list.filter((e) => e.cancelled).length;
  const countText = countWord(rows.length) + (!showCancelled && hidden ? ` · ${hidden} ملغاة مخفية` : '');
  const tabOpening = allCur ? undefined : opening(tab);
  const firstDate = tabOpening?.date ?? inTab[0]?.date;
  const closeBal = allCur ? '0' : balance[tab] ?? '0';

  const cE = list.find((e) => e.id === cId);
  // التوحيد يُلغى كاملاً: كل حركاته برقم واحد
  const cGroup = cE ? list.filter((e) => e.operationId === cE.operationId) : [];
  const cUnify = !!cE && cE.kind.startsWith('unify');
  async function saveCancel() {
    if (!cE || saving) return;
    if (!cReason.trim()) return setErr('اكتب سبب الإلغاء.');
    setSaving(true);
    try {
      await api('POST', `/api/transfers/${cE.operationId}/cancel`, { reason: cReason.trim() });
      setCId(null);
      setErr('');
      await Promise.all([load(), onChanged()]);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  const tabs = [{ k: 'all', label: 'الكل' }, ...curs.map((c) => ({ k: c, label: c }))];
  return (
    <>
<section className="card" style={{ overflow: 'hidden' }} aria-label="كشف الحساب">
 <div className="tb">
  <div><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>كشف حساب <span className="en" style={{ fontSize: 'var(--fs-help)', fontWeight: '500', color: '#52525b' }}>Account Statement</span></h2><div className="cap">{customer.name} · العملة <b className="en">{allCur ? 'كل العملات' : tab}</b> · الفترة بداية الحساب – اليوم</div></div>
  <button className="tb-b" type="button" disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير الكشف</button>
 </div>
 <div className="tb" style={{ justifyContent: 'flex-start', gap: '12px' }}>
  <div className="xa-seg" role="group" aria-label="العملة">{tabs.map((t) => (<button key={t.k} type="button" className={tab === t.k ? 'on' : ''} aria-pressed={tab === t.k} onClick={() => setTab(t.k)}>{t.label}</button>))}</div>
  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-body)', fontWeight: '500', color: '#52525b', cursor: 'pointer' }}><input type="checkbox" checked={showCancelled} onChange={() => setShowCancelled((v) => !v)} style={{ width: '16px', height: '16px', accentColor: '#16B8A6' }} />إظهار الملغاة</label>
  <button type="button" className="tb-b" style={{ marginInlineStart: 'auto' }} onClick={() => setDesc((v) => !v)}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/></svg>{desc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً'}</button>
 </div>
 {loadErr && (<div className="err" role="alert" style={{ margin: '12px 20px' }}>{loadErr}</div>)}
 {allCur && (<div className="bsnote">الكشف يعرض كل العملات معاً، والرصيد الجاري لكل صف بعملته · اختر عملة لعرض الإجمالي والرصيد الختامي</div>)}
 <div style={{ overflow: 'auto', maxHeight: '560px' }}><table className="bst" dir="rtl">
  <thead><tr><th style={{ width: '96px' }}>التاريخ<small>Date</small></th><th className="ar">البيان<small>Description</small></th><th className="n" style={{ width: '140px' }}>مدين<small>Debit · أخذ</small></th><th className="n" style={{ width: '140px' }}>دائن<small>Credit · سدّد</small></th><th className="n" style={{ width: '170px' }}>الرصيد الجاري<small>Current Balance</small></th><th style={{ width: '44px' }}><span className="vh">إجراءات</span></th></tr></thead>
  <tbody>
   {!allCur && !desc && firstDate && (<tr className="ob"><td className="dt"><DateCell date={fmtD(firstDate)} /></td><td className="ar"><b>رصيد افتتاحي</b> <span className="en" style={{ color: '#52525b', fontSize: 'var(--fs-help)' }}>Opening Balance</span></td><td className="n"></td><td className="n"></td><td className="n"><b>{m2(tabOpening?.amount ?? '0')}</b>{tabOpening && (<span className="bsd">عليه</span>)}</td><td></td></tr>)}
   {rows.map((r) => (<tr className={r.rowCls} key={r.key}>
    <td className="dt"><DateCell date={r.date} /></td>
    <td className="ar"><b className="l1">{r.l1}{r.cancelled && (<> <span className="tp cn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg>ملغاة</span></>)}</b>{r.ref ? (<span className="l2">رقم العملية <span className="en">{r.ref}</span>{r.account && (<> · الحساب المقابل: {r.account}</>)}</span>) : (<span className="l2">{r.l2}</span>)}{r.l3 && (<span className="l3">{r.l3}</span>)}</td>
    <td className="n dr"><span style={r.strike}>{r.dr}</span></td><td className="n cr"><span style={r.strike}>{r.cr}</span></td>
    <td className="n"><b>{r.bal}</b><span className="bsd">{r.side}</span></td>
    <td>{r.canCancel && (<button className="ib" type="button" aria-label="إلغاء الحركة" title="إلغاء مع سبب" onClick={r.cancel}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg></button>)}</td>
   </tr>))}
   {entries !== null && !rows.length && (<tr><td colSpan={6} className="ar" style={{ textAlign: 'center', color: '#52525b', padding: '20px' }}>لا توجد حركات</td></tr>)}
  </tbody>
  <tfoot>{!allCur && (<>
   <tr><td colSpan={2} className="ar">الإجمالي <span className="en" style={{ fontSize: 'var(--fs-help)', opacity: '.8' }}>Totals</span> · {countText}</td><td className="n">{m2(totDr)}</td><td className="n">{m2(totCr)}</td><td className="n"></td><td></td></tr>
   <tr className="cl"><td colSpan={4} className="ar">الرصيد الختامي <span className="en" style={{ fontSize: 'var(--fs-help)', opacity: '.8' }}>Closing Balance</span> · <span className="amt">{fmtD(today)}</span></td><td className="n">{m2(closeBal)}<span className="bsd" style={{ color: '#52525b' }}>{positive(closeBal) ? 'عليه' : ''}</span></td><td></td></tr>
  </>)}</tfoot>
 </table></div>
 {allCur && (<div className="cap" style={{ padding: '12px 20px', fontSize: 'var(--fs-body)' }}>{countText} · الدين والسداد يُسجَّلان من <Link to="/transfers/new" style={{ fontWeight: '500' }}>حوالة جديدة</Link></div>)}
</section>

{cE && (
<div className="ov" role="dialog" aria-modal="true" aria-label="إلغاء حركة"><div className="modal" style={{ maxWidth: '480px' }}>
 <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>إلغاء <span className="en">{cE.ref}</span></h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>{cUnify ? (<>يُلغى التوحيد كاملاً ({cGroup.length} حركات) وترجع الأرصدة كما كانت.</>) : (<>{KIND[cE.kind]} <span className="amt">{m2(cE.amount)} {cE.currency}</span> · <span className="amt">{fmtD(cE.date)}</span></>)}</p></div><button className="x" type="button" aria-label="إغلاق" onClick={() => setCId(null)}>×</button></div>
 <p style={{ margin: '0', fontSize: 'var(--fs-body)' }}>لا تُحذف الحركة، بل تبقى في الكشف بحالة «ملغاة» ولا تدخل في الرصيد.{!cUnify && (<> تُلغى الحوالة <span className="en">{cE.ref}</span> كلها، فينعكس أثرها على الحسابات أيضاً.</>)}</p>
 <label className="f"><label>سبب الإلغاء (إلزامي)</label><textarea value={cReason} onChange={(e) => setCReason(e.target.value)} placeholder="مثال: سُجّلت مرتين بالخطأ"></textarea></label>
 {err && (<div className="err" role="alert">{err}</div>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={() => setCId(null)}>تراجع</button><button className="btn" type="button" style={{ background: '#b91e46', borderColor: '#b91e46', color: '#fff' }} onClick={saveCancel} disabled={saving}>تأكيد الإلغاء</button></div>
</div></div>
)}
    </>
  );
}
