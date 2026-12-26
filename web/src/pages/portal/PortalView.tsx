/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { DateCell } from '../../components/DateCell';

/** العرض منقول من لوحة OfficePortal.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function PortalView({ vm }: { vm: any }) {
  const { bsClose, bsCloseDate, bsCloseSide, bsCount, bsCr, bsCur, bsDr, bsEmpty, bsExcel, bsFrom, bsName, bsOnFrom, bsOnQ, bsOnTo, bsOpenBal, bsOpenDate, bsOpenSide, bsPdf, bsPresets, bsQ, bsRange, bsRows, bsSearching, bsSortLabel, bsTo, bsToggleSort, flash, hasFlash } = vm;
  return (
    <div className="pg-portal" style={{ display: 'contents' }}>
<div className="pg">
 <header className="top">
  <div className="wrap" style={{ display: 'flex', alignItems: 'center', gap: '12px', paddingTop: '18px', paddingBottom: '18px' }}>
   <svg viewBox="0 0 64 64" width="40" height="40" aria-hidden="true" style={{ background: '#273c75', borderRadius: '12px', padding: '5px', boxSizing: 'border-box', flex: 'none' }}><path d="M14 54 V30 A18 18 0 0 1 50 30 V54" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round"/><path d="M24 54 V35 A8 8 0 0 1 40 35 V54" fill="none" stroke="#16B8A6" strokeWidth="7" strokeLinecap="round"/><circle cx="32" cy="12" r="4.5" fill="#F2B84B"/></svg>
   <div style={{ display: 'flex', flexDirection: 'column', flex: '1', minWidth: '0' }}><b style={{ fontSize: 'var(--fs-section)', lineHeight: 'normal' }}>مكتب المدينة للخدمات المالية</b><span className="en" style={{ fontSize: 'var(--fs-tiny)', color: '#71717a', textAlign: 'right' }}>Al-Madina Financial Services</span></div>
   <span style={{ fontSize: 'var(--fs-help)', color: '#3f3f46', background: '#f2f2f3', borderRadius: '999px', padding: '3px 12px' }}>للعرض فقط</span>
  </div>
  {vm.ready && (<div className="wrap" style={{ paddingBottom: '28px', display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
   <div><span style={{ fontSize: 'var(--fs-body)', color: '#52525b' }}>كشف حساب</span><h1 style={{ margin: '2px 0 0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>{vm.name}</h1><span style={{ fontSize: 'var(--fs-help)', color: '#71717a' }}>آخر تحديث <span className="amt">{vm.updated}</span></span></div>
   <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}><span style={{ fontSize: 'var(--fs-body)', color: '#52525b' }}>{vm.balLabel}</span><span className="amt" style={{ fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600', color: '#1e293b' }}>{vm.bal}</span></div>
  </div>)}
 </header>
{!vm.ready && (<main className="wrap" style={{ paddingTop: '40px', paddingBottom: '40px' }}><div className="card" role={vm.closed ? 'alert' : 'status'} style={{ padding: '32px 24px', textAlign: 'center', fontSize: 'var(--fs-section)', fontWeight: '500' }}>{vm.message}</div></main>)}
{vm.ready && (<>
<main className="wrap" style={{ paddingTop: '24px', paddingBottom: '40px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
  <section className="card rc" aria-label="ملخص الفترة">
   <div className="rcH">
    <span className="cap" style={{ fontWeight: '500' }}>رصيدكم آخر الفترة</span>
    <span className="amt" style={{ fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600', color: '#1e293b' }}>{vm.sumClose}</span>{vm.sumCloseSide && <span className="cap" style={{ fontFamily: "inherit", marginInlineStart: "6px" }}>{vm.sumCloseSide}</span>}
    <span className="cap">من <span className="amt">{bsOpenDate}</span> إلى <span className="amt">{bsCloseDate}</span></span>
   </div>
   <div className="rcL">
    <div className="rcR"><span>رصيد أول الفترة</span><span><span className="amt">{vm.sumOpenAmt}</span>{vm.sumOpenSide && <span className="cap" style={{ marginInlineStart: "6px" }}>{vm.sumOpenSide}</span>}</span></div>
    <div className="rcR"><span><b className="rcS" style={{ color: '#0c6d37' }}>+</b>أُضيف لرصيدكم <span className="cap">· حوالات وصلتنا منكم</span></span><span className="amt" style={{ color: '#0c6d37' }}>{vm.sumCr}</span></div>
    <div className="rcR"><span><b className="rcS" style={{ color: '#b91e46' }}>−</b>سلّمناكم <span className="cap">· حوالات سلّمناها لكم</span></span><span className="amt" style={{ color: '#b91e46' }}>{vm.sumDr}</span></div>
    <div className="rcR rcT"><span><b className="rcS">=</b>رصيدكم آخر الفترة</span><span><span className="amt">{vm.sumClose}</span>{vm.sumCloseSide && <span className="cap" style={{ fontFamily: "inherit", marginInlineStart: "6px" }}>{vm.sumCloseSide}</span>}</span></div>
   </div>
  </section>

<section className="card" style={{ overflow: 'hidden' }} aria-label="كشف الحساب">
 <div className="bshead">
  <div><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>كشف حساب <span className="en" style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: '#52525b' }}>Account Statement</span></h2><div className="cap" style={{ fontSize: 'var(--fs-body)' }}>{bsName} · العملة <b className="en">{bsCur}</b> · الفترة <span className="amt">{bsRange}</span></div></div>
  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}><button type="button" className="btn mb" onClick={bsExcel} disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تحميل Excel</button><button type="button" className="btn mb" onClick={bsPdf} disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تحميل PDF</button></div>
 </div>
 {hasFlash && (<><div className="bsnote" style={{ background: '#cbf2dc', color: '#0c6d37', borderColor: '#BFE3CF' }}>{flash}</div></>)}
 <div className="bstool">
  <label className="bsf"><span>من</span><input type="date" value={bsFrom} onChange={bsOnFrom} /></label>
  <label className="bsf"><span>إلى</span><input type="date" value={bsTo} onChange={bsOnTo} /></label>
  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }} role="group" aria-label="فترات جاهزة">{bsPresets.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} style={{ height: '34px', fontSize: 'var(--fs-help)' }} onClick={c.go} aria-pressed={c.pressed}>{c.label}</button></Fragment>))}</div>
  <label className="bss"><span className="vh">بحث</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" value={bsQ} onChange={bsOnQ} placeholder="بحث برقم العملية أو الحساب" /></label>
  <button type="button" className="btn mb" onClick={bsToggleSort}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/></svg>{bsSortLabel}</button>
 </div>
 {bsSearching && (<><div className="bsnote">تُعرض نتائج البحث فقط · الرصيد الجاري لكل صف محسوب على كل الحركات، والرصيد الختامي لكامل الفترة</div></>)}
 <div style={{ overflow: 'auto', maxHeight: '560px' }}><table className="bst" dir="rtl">
  
  <thead><tr><th style={{ width: '84px' }}>التاريخ<small>Date</small></th><th className="ar">البيان<small>Description</small></th><th className="n" style={{ width: '120px' }}>مدين<small>Debit · خارج</small></th><th className="n" style={{ width: '120px' }}>دائن<small>Credit · داخل</small></th><th className="n" style={{ width: '150px' }}>الرصيد الجاري<small>Current Balance</small></th></tr></thead>
  <tbody>
   <tr className="ob"><td className="dt"><DateCell date={bsOpenDate} /></td><td className="ar"><b>رصيد افتتاحي</b> <span className="en" style={{ color: '#52525b', fontSize: 'var(--fs-help)' }}>Opening Balance</span></td><td className="n"></td><td className="n"></td><td className="n"><b>{bsOpenBal}</b><span className="bsd">{bsOpenSide}</span></td></tr>
   {bsRows.map((r: any, r_i: number) => (<Fragment key={r_i}><tr>
    <td className="dt"><DateCell date={r.d} /></td>
    <td className="ar"><b className="l1">{r.l1}</b><span className="l2">{r.l2}</span>{r.hasL3 && (<><span className="l3">{r.l3}</span></>)}</td>
    <td className="n dr">{r.dr}</td><td className="n cr">{r.cr}</td>
    <td className="n"><b>{r.bal}</b><span className="bsd">{r.side}</span></td>
   </tr></Fragment>))}
   {bsEmpty && (<><tr><td colSpan={5} className="ar" style={{ textAlign: 'center', color: '#52525b', padding: '20px' }}>لا توجد حركات في هذه الفترة</td></tr></>)}
  </tbody>
  <tfoot>
   <tr><td colSpan={2} className="ar">الإجمالي <span className="en" style={{ fontSize: 'var(--fs-help)', opacity: '.8' }}>Totals</span> · {bsCount}</td><td className="n">{bsDr}</td><td className="n">{bsCr}</td><td className="n"></td></tr>
   <tr className="cl"><td colSpan={4} className="ar">الرصيد الختامي <span className="en" style={{ fontSize: 'var(--fs-help)', opacity: '.8' }}>Closing Balance</span> · <span className="amt">{bsCloseDate}</span></td><td className="n">{bsClose}<span className="bsd" style={{ color: '#52525b' }}>{bsCloseSide}</span></td></tr>
  </tfoot>
 </table></div>
</section>

  <p className="cap" style={{ margin: '0', textAlign: 'center' }}>هذه الصفحة للعرض فقط · للاستفسار تواصلوا مع مكتب المدينة</p>
 </main>
</>)}
</div>

    </div>
  );
}
