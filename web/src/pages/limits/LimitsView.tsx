/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Limits.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function LimitsView({ vm }: { vm: any }) {
  const { addRow, alertChips, alertHead, cards, chips, close, cntAll, cntAllSub, cntBad, cntNoLim, cntWarn, eCur, eHas, eHasNote, eLsChips, eLsNote, eMode, eModeNote, eName, eRows, eShowWs, eThr, eWs, err, hasAlerts, hasErr, hasNoLim, isEdit, noLim, noLimChev, noLimCount, noLimExp, noLimOpen, noRows, onMode, onThr, onWs, onlyAlerts, save, toggleAlerts, toggleNoLim } = vm;
  return (
    <div className="pg-limits" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
 <div><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>حدود الحسابات</h1><p className="sub" style={{ margin: '4px 0 0' }}>حدود الدخول والخروج لكل حساب: يومي وأسبوعي وشهري، مع تنبيه قبل الوصول للحد</p></div>
</header>
{vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}
{vm.hasFlash && (<div className="flash" role="status">{vm.flash}</div>)}

<section className="card sts" aria-label="ملخص">
 <div className="st" style={{ ['--c' as any]: '#16B8A6', ['--t' as any]: '#0A5F56' }}><span className="cap"><i className="dot"></i>عليها ليميت</span><b className="amt"><Cur>{cntAll}</Cur></b><span className="cap">{cntAllSub}</span></div>
 <div className="st" style={{ ['--c' as any]: '#71717a', ['--t' as any]: '#3f3f46' }}><span className="cap"><i className="dot"></i>بدون ليميت</span><b className="amt"><Cur>{cntNoLim}</Cur></b><span className="cap">غير معرّف أو لا يوجد</span></div>
 <div className="st" style={{ ['--c' as any]: '#F2B84B', ['--t' as any]: '#875a1f' }}><span className="cap"><i className="dot"></i>قريب من الحد</span><b className="amt"><Cur>{cntWarn}</Cur></b><span className="cap">وصل لنسبة التنبيه</span></div>
 <div className="st" style={{ ['--c' as any]: '#D9534A', ['--t' as any]: '#b91e46' }}><span className="cap"><i className="dot"></i>وصل للحد</span><b className="amt"><Cur>{cntBad}</Cur></b><span className="cap">تجاوز الحد · تنبيه فقط</span></div>
</section>

{hasAlerts && (<>
<section className="ab" aria-label="التنبيهات">
 <div className="ab-h"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/></svg><b>{alertHead}</b></div>
 <div className="ab-chips">{alertChips.map((a: any, a_i: number) => (<Fragment key={a_i}><button type="button" className={a.cls} onClick={a.go}>{a.label}</button></Fragment>))}</div>
</section>
</>)}

<div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
 <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>{chips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.go}>{c.label}</button></Fragment>))}</div>
 <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-body)', fontWeight: '500', color: '#52525b', cursor: 'pointer' }}><input type="checkbox" checked={onlyAlerts} onChange={toggleAlerts} style={{ width: '18px', height: '18px', accentColor: '#16B8A6' }} />التنبيهات فقط</label>
</div>

<section className="card" style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '6px' }} aria-label="الحسابات التي عليها ليميت">
 <div className="lt" role="table" aria-label="حدود الحسابات">
  <div className="lt-r lt-h" role="row"><span role="columnheader">الحساب</span><span role="columnheader">يومي</span><span role="columnheader">أسبوعي</span><span role="columnheader">شهري</span><span role="columnheader">الحالة</span><span role="columnheader"><span className="vh">إجراء</span></span></div>
  {cards.map((c: any, c_i: number) => (<Fragment key={c_i}>
   <div className={c.rowCls} role="row">
    <div role="cell" style={{ display: 'flex', flexDirection: 'column', minWidth: '0' }}><b style={{ fontSize: 'var(--fs-body)', lineHeight: '22px' }}>{c.name}</b><span className="cap">{c.sub}</span></div>
    {c.cols.map((x: any, x_i: number) => (<Fragment key={x_i}>
     <div role="cell" className="lt-c">
      {x.has && (<><div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }} title={x.title}><b className="amt" style={x.leftStyle}><Cur>{x.left}</Cur></b><span className="cap">من <span className="amt">{x.max}</span></span></div><div className="lt-bar"><div style={x.bar}></div></div>{(x.approx || x.dir || x.unpriced) && (<span className="cap lt-n">{[x.dir, x.approx ? '≈ تقريبي' : '', x.unpriced].filter(Boolean).join(' · ')}</span>)}</>)}
      {x.none && (<><span className="cap">{x.noneTxt}</span></>)}
     </div>
    </Fragment>))}
    <div role="cell"><span className={c.statePill}>{c.state}</span></div>
    <div role="cell" style={{ textAlign: 'left' }}><button className="btn" type="button" style={{ minHeight: '36px', padding: '0 12px', fontSize: 'var(--fs-body)' }} onClick={c.edit}>تعديل</button></div>
   </div>
  </Fragment>))}
  {hasNoLim && (<>
   <button type="button" className="lt-g" onClick={toggleNoLim} aria-expanded={noLimExp}><span>{noLimChev}</span><b>حسابات بدون ليميت</b><span className="cap">{noLimCount} · غير معرّف أو لا يوجد ليميت · بدون تنبيه</span></button>
   {noLimOpen && (<>
    {noLim.map((c: any, c_i: number) => (<Fragment key={c_i}>
     <div className="lt-r lt-m" role="row">
      <div role="cell" style={{ display: 'flex', flexDirection: 'column', minWidth: '0' }}><b style={{ fontSize: 'var(--fs-body)', lineHeight: '22px' }}>{c.name}</b><span className="cap">{c.sub}</span></div>
      {c.cols.map((x: any, x_i: number) => (<Fragment key={x_i}><div role="cell" className="lt-c"><span className="cap">{x.noneTxt}</span></div></Fragment>))}
      <div role="cell"><span className={c.statePill}>{c.state}</span></div>
      <div role="cell" style={{ textAlign: 'left' }}><button className="btn" type="button" style={{ minHeight: '36px', padding: '0 12px', fontSize: 'var(--fs-body)' }} onClick={c.edit}>تعديل</button></div>
     </div>
    </Fragment>))}
   </>)}
  </>)}
 </div>
 {noRows && (<><div className="note" style={{ textAlign: 'center' }}>لا توجد حسابات ضمن هذا الاختيار</div></>)}
</section>
<p className="cap" style={{ margin: '0', fontSize: 'var(--fs-body)' }}>المستخدم يُحسب من حركات النظام نفسه (حوالات، نقل داخلي، مصاريف). في «الدخول والخروج» يُجمع الداخل والخارج في عداد واحد. الحد للحساب كله بعملة من عملاته: حركات هذه العملة تُحسب كما هي، وحركات عملاته الأخرى تُحوَّل إليها ويظهر بجانبها «≈ تقريبي» · {vm.ratesNote}. الحد تنبيه فقط ولا يمنع أي عملية.</p>



{isEdit && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="تعديل الليميت"><div className="modal" style={{ maxWidth: '600px' }}>
 <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>ليميت {eName}</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>اترك المبلغ فارغاً إذا كانت فترة معيّنة غير معرّفة</p></div><button className="x" type="button" aria-label="إغلاق" onClick={close}>×</button></div>
 <div className="chips" role="group" aria-label="وجود ليميت" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>{eLsChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}</button></Fragment>))}</div>
 {eHasNote && (<><div className="note">{eLsNote}</div></>)}
 {eHas && (<>
 {vm.eMulti && (<label className="f" style={{ maxWidth: '280px' }}><label>عملة الحد</label><select value={eCur} onChange={vm.onCur} aria-label="عملة الحد">{vm.eCurs.map((c: string) => (<option key={c} value={c}>{c}</option>))}</select><span className="cap">حركات هذه العملة تُحسب كما هي، وعملات الحساب الأخرى تُحوَّل إليها بالسعر التقريبي.</span></label>)}
 <div className="lr cap" style={{ fontWeight: '500' }}><span>الفترة</span><span>الاتجاه</span><span>الحد ({eCur})</span><span></span></div>
 {eRows.map((r: any, r_i: number) => (<Fragment key={r_i}><div className="lr">
  <select value={r.period} onChange={r.onPeriod} aria-label="الفترة"><option value="d">يومي</option><option value="w">أسبوعي</option><option value="m">شهري</option></select>
  <select value={r.kind} onChange={r.onKind} aria-label="الاتجاه"><option value="both">الدخول والخروج</option><option value="out">الخروج فقط</option></select>
  <input type="text" className="amt" style={{ textAlign: 'left' }} value={r.max} onChange={r.onMax} aria-label="الحد" placeholder="غير معرّف" />
  <button className="ib" type="button" aria-label="حذف السطر" onClick={r.del}>×</button>
 </div></Fragment>))}
 <button className="btn" type="button" onClick={addRow}>+ إضافة ليميت</button>
 <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '12px' }}>
  <label className="f"><label>نبّهني عند الوصول إلى</label><select value={eThr} onChange={onThr}><option value="70">70% من الحد</option><option value="80">80% من الحد</option><option value="90">90% من الحد</option></select></label>
  <label className="f"><label>طريقة الاحتساب</label><select value={eMode} onChange={onMode}><option value="cal">تقويمي (اليوم / الأسبوع / الشهر الحالي)</option><option value="roll">متحرك (آخر 24 ساعة / 7 أيام / 30 يوماً)</option></select></label>
  {eShowWs && (<><label className="f"><label>بداية الأسبوع</label><select value={eWs} onChange={onWs}><option value="sat">السبت</option><option value="sun">الأحد</option><option value="mon">الاثنين</option></select></label></>)}
 </div>
 <div className="note">{eModeNote}</div>
 </>)}
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={close}>إلغاء</button><button className="btn pri" type="button" onClick={save} disabled={vm.saving}>حفظ</button></div>
</div></div>
</>)}
</main>

    </div>
  );
}
