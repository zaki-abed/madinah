/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { DateCell } from '../../components/DateCell';
import { Cur } from '../../components/Cur';
import { Avatar } from '../../components/Avatar';

/** العرض منقول من لوحة Office.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function OfficesView({ vm }: { vm: any }) {
  const { bsClose, bsCloseDate, bsCloseSide, bsCount, bsCr, bsCur, bsDr, bsEmpty, bsFrom, bsName, bsOnFrom, bsOnQ, bsOnTo, bsOpenBal, bsOpenDate, bsOpenSide, bsPresets, bsQ, bsRange, bsRows, bsSearching, bsSortLabel, bsTo, bsToggleSort, closeM, confirm, curs, err, flash, hasErr, hasFlash, isAdd, isEdit, isPct, m, mCur, mFrom, mName, mOpen, mOpenDate, mPct, mPhone, o, openAdd, openEdit, openPct, pageErr, saveAdd, saveEdit, savePct, saving, sideChips, tabs, today, togglePhone } = vm;
  return (
    <div className="pg-offices" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
 <div><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>المكاتب</h1><p className="sub" style={{ margin: '4px 0 0' }}>رصيد كل مكتب لدينا وكشف حسابه ونسبة عمولته</p></div>
 <button className="btn acc" type="button" onClick={openAdd}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>إضافة مكتب</button>
</header>

{hasFlash && (<><div className="flash" role="status">{flash}</div></>)}
{pageErr && (<div className="err" role="alert">{pageErr}</div>)}
{vm.noOffices && (<div className="card sub" style={{ padding: '28px', textAlign: 'center' }}>لا توجد مكاتب بعد. أضف أول مكتب من زر «إضافة مكتب».</div>)}
{o && (<>

<div className="xa-accs" role="tablist" aria-label="المكاتب">
 {tabs.map((t: any) => (<Fragment key={t.id}><button type="button" role="tab" className={t.cls} aria-selected={t.sel} onClick={t.go}>{t.name}{t.stopped && (<><span className="stp">موقوف</span></>)}</button></Fragment>))}
</div>

<section className="card" style={{ overflow: 'hidden' }} aria-label="المكتب">
 <div className="oh">
  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}>
   <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}><Avatar name={o.name} size={40} /><h2 className="h-xl" style={{ margin: '0' }}>{o.name}</h2><span className={o.statusPill}>{o.status}</span></div>
   <div className="cap" style={{ fontSize: 'var(--fs-body)', display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>جوال / واتساب: <b className="en" style={{ color: '#1e293b' }}>{o.phone}</b><button type="button" className="eye" onClick={togglePhone} aria-label={o.phoneAria} title={o.phoneAria}>{o.phoneHidden && (<><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></>)}{o.phoneShown && (<><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/></svg></>)}</button></span><span>عملة الحساب: <b className="en" style={{ color: '#1e293b' }}>{o.cur}</b></span></div>
  </div>
  <div style={{ display: 'flex', gap: '8px' }}><button type="button" className="btn mb" onClick={openEdit}>تعديل البيانات</button><button type="button" className="btn mb" onClick={vm.askStop}>{o.stopLabel}</button>{o.canDelete && (<button type="button" className="btn mb del" onClick={vm.askDelete}>حذف</button>)}</div>
 </div>
 <div className="sts">
  <div className="st" style={o.balCss}><span className="cap"><i className="dot"></i>رصيد المكتب لدينا</span><b className="amt"><Cur>{o.balAbs}</Cur></b><span className="cap">{o.balHint}</span></div>
  <div className="st" style={{ ['--c' as any]: '#16B8A6' }}><span className="cap"><i className="dot"></i>وصلنا من المكتب هذا الشهر</span><b className="amt"><Cur>{o.inM}</Cur></b><span className="cap">{o.inN} · بعد خصم العمولة</span></div>
  <div className="st" style={{ ['--c' as any]: '#6E86A8' }}><span className="cap"><i className="dot"></i>سلّمنا للمكتب هذا الشهر</span><b className="amt"><Cur>{o.outM}</Cur></b><span className="cap">{o.outN}</span></div>
  <div className="st" style={{ ['--c' as any]: '#C9D2DE' }}><span className="cap"><i className="dot"></i>نسبة العمولة</span><b className="amt"><Cur>{o.pct}</Cur></b><span className="cap">منذ {o.pctSince} · <button type="button" className="lk" onClick={openPct}>تعديل النسبة</button></span></div>
 </div>
 <div className="olink">
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#273c75" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>
  <div style={{ flex: '1', minWidth: '200px' }}><div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><b style={{ fontSize: 'var(--fs-body)' }}>صفحة المكتب الخارجية</b><span className={o.pgPill}>{o.pgState}</span></div><div className="cap">{o.pgInfo}</div></div>
  {o.pgOn && (<>
  <span className="en linkv" title={o.link}>{o.link}</span>
  <button type="button" className="btn mb" onClick={vm.copyLink}>{vm.copyLabel}</button>
  <a className="btn mb" href={o.linkHref} target="_blank" rel="noreferrer">معاينة</a>
  <button type="button" className="lk" style={{ color: '#52525b', fontWeight: '400' }} title="ينشئ رابطاً جديداً ويوقف الرابط الحالي" onClick={vm.newLink}>رابط جديد</button>
  </>)}
  <span aria-hidden="true" style={{ width: '1px', alignSelf: 'stretch', background: '#E2E8F0', margin: '4px 2px' }}></span>
  <button type="button" className="sw" role="switch" aria-checked={o.pgAria} onClick={vm.askPg}><span className="sw-t"><span className="sw-k"></span></span>{o.pgBtn}</button>
 </div>
</section>

<section className="card" style={{ overflow: 'hidden' }} aria-label="كشف الحساب">
 <div className="tb">
  <div><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>كشف حساب <span className="en" style={{ fontSize: 'var(--fs-help)', fontWeight: '500', color: '#52525b' }}>Account Statement</span></h2><div className="cap">{bsName} · العملة <b className="en">{bsCur}</b> · الفترة <span style={{ unicodeBidi: 'plaintext' }}>{bsRange}</span></div></div>
  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}><button type="button" className="tb-b" disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تحميل Excel</button><button type="button" className="tb-b" disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تحميل PDF</button></div>
 </div>
 <div className="tb" style={{ justifyContent: 'flex-start', gap: '10px' }}>
  <div className="xa-seg" role="group" aria-label="فترات جاهزة">{bsPresets.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.go} aria-pressed={c.pressed}>{c.label}</button></Fragment>))}</div>
  <label className="bsf"><span>من</span><input type="date" value={bsFrom} onChange={bsOnFrom} /></label>
  <label className="bsf"><span>إلى</span><input type="date" value={bsTo} onChange={bsOnTo} /></label>
  <label className="bss"><span className="vh">بحث</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" value={bsQ} onChange={bsOnQ} placeholder="بحث برقم العملية أو الحساب" /></label>
  <button type="button" className="tb-b" style={{ marginInlineStart: 'auto' }} onClick={bsToggleSort}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/></svg>{bsSortLabel}</button>
 </div>
 {bsSearching && (<><div className="bsnote">تُعرض نتائج البحث فقط · الرصيد الجاري لكل صف محسوب على كل الحركات، والرصيد الختامي لكامل الفترة</div></>)}
 <div style={{ overflow: 'auto', maxHeight: '560px' }}><table className="bst" dir="rtl">
  <thead><tr><th style={{ width: '96px' }}>التاريخ<small>Date</small></th><th className="ar">البيان<small>Description</small></th><th className="n" style={{ width: '120px' }}>مدين<small>Debit · خارج</small></th><th className="n" style={{ width: '120px' }}>دائن<small>Credit · داخل</small></th><th className="n" style={{ width: '150px' }}>الرصيد الجاري<small>Current Balance</small></th></tr></thead>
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
</>)}

{isAdd && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="إضافة مكتب"><div className="modal" style={{ maxWidth: '640px' }}>
 <div className="mh"><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>إضافة مكتب</h2><button className="x" type="button" aria-label="إغلاق" onClick={closeM}>×</button></div>
 <div className="g2">
  <div className="f"><label htmlFor="on">اسم المكتب (إلزامي)</label><input id="on" value={m.name} onChange={mName} placeholder="مثال: مكتب النور" /></div>
  <div className="f"><label htmlFor="ph">جوال / واتساب</label><input id="ph" className="en" value={m.phone} onChange={mPhone} style={{ textAlign: 'left' }} /></div>
  <div className="f"><label htmlFor="ocur">عملة الحساب</label><input id="ocur" className="en ro" value="USD" readOnly style={{ fontWeight: '500' }} /></div>
  <div className="f"><label htmlFor="op">نسبة العمولة %</label><input id="op" className="amt" inputMode="decimal" value={m.pct} onChange={mPct} style={{ textAlign: 'left' }} /></div>
  <div className="f"><label htmlFor="ob">الرصيد الافتتاحي</label><input id="ob" className="amt" inputMode="decimal" value={m.open} onChange={mOpen} placeholder="0.00" style={{ textAlign: 'left' }} /></div>
  <div className="f"><label htmlFor="od">تاريخ الرصيد الافتتاحي</label><input id="od" type="date" value={m.openDate} max={today} onChange={mOpenDate} /></div>
 </div>
 <div className="f"><span className="lb" id="osl">الرصيد الافتتاحي لصالح</span><div style={{ display: 'flex', gap: '8px' }} role="group" aria-labelledby="osl">{sideChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.go} aria-pressed={c.pressed}>{c.label}</button></Fragment>))}</div></div>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeM}>إلغاء</button><button className="btn pri" type="button" onClick={saveAdd} disabled={saving}>إضافة المكتب</button></div>
</div></div>
</>)}

{isPct && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="تعديل نسبة العمولة"><div className="modal" style={{ maxWidth: '460px' }}>
 <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>تعديل نسبة العمولة</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>{o.name} · النسبة الحالية {o.pct}</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeM}>×</button></div>
 <div className="g2">
  <div className="f"><label htmlFor="np">النسبة الجديدة %</label><input id="np" className="amt" inputMode="decimal" value={m.pct} onChange={mPct} style={{ textAlign: 'left' }} /></div>
  <div className="f"><label htmlFor="nd">تسري من تاريخ</label><input id="nd" type="date" value={m.from} min={today} onChange={mFrom} /></div>
 </div>
 <div className="note">الحوالات القديمة تبقى بنسبتها، والنسبة الجديدة تُطبَّق على الحوالات من هذا التاريخ.</div>
 <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}><span className="lb" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>سجل النسبة</span>{o.pctHist.map((h: any, h_i: number) => (<Fragment key={h_i}><div className="row" style={{ borderTop: '1px solid #f2f2f3', paddingTop: '8px' }}><span>{h.range}</span><span className={h.pill}>{h.pct}</span></div></Fragment>))}</div>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeM}>إلغاء</button><button className="btn pri" type="button" onClick={savePct} disabled={saving}>حفظ النسبة</button></div>
</div></div>
</>)}

{confirm && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label={confirm.title}><div className="modal" style={{ maxWidth: '460px' }}>
 <div className="mh"><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>{confirm.title}</h2><button className="x" type="button" aria-label="إغلاق" onClick={closeM}>×</button></div>
 <p style={{ margin: '0', fontSize: 'var(--fs-body)' }}>{confirm.text}</p>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeM}>تراجع</button><button className={confirm.cls} type="button" onClick={confirm.run} disabled={saving}>{confirm.label}</button></div>
</div></div>
</>)}
{isEdit && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="تعديل بيانات المكتب"><div className="modal" style={{ maxWidth: '560px' }}>
 <div className="mh"><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>تعديل بيانات المكتب</h2><button className="x" type="button" aria-label="إغلاق" onClick={closeM}>×</button></div>
 <div className="g2">
  <div className="f"><label htmlFor="en1">اسم المكتب (إلزامي)</label><input id="en1" value={m.name} onChange={mName} /></div>
  <div className="f"><label htmlFor="ep1">جوال / واتساب</label><input id="ep1" className="en" value={m.phone} onChange={mPhone} style={{ textAlign: 'left' }} /></div>
 </div>
 {m.openLocked ? (
  <div className="note">الرصيد الافتتاحي مقفل بعد أول حركة على المكتب. التصحيح يكون بحركة تسوية مع سبب.</div>
 ) : (<>
  <div className="g2">
   <div className="f"><label htmlFor="eob">الرصيد الافتتاحي</label><input id="eob" className="amt" inputMode="decimal" value={m.open} onChange={mOpen} placeholder="0.00" style={{ textAlign: 'left' }} /></div>
   <div className="f"><label htmlFor="eod">تاريخ الرصيد الافتتاحي</label><input id="eod" type="date" value={m.openDate} max={today} onChange={mOpenDate} /></div>
  </div>
  <div className="f"><span className="lb" id="eosl">الرصيد الافتتاحي لصالح</span><div style={{ display: 'flex', gap: '8px' }} role="group" aria-labelledby="eosl">{sideChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.go} aria-pressed={c.pressed}>{c.label}</button></Fragment>))}</div><span className="cap">يُعدَّل حتى أول حركة على المكتب، ثم يُقفل.</span></div>
 </>)}
 <div className="note">عملة الحساب ({o.cur}) لا تتغير بعد إنشاء المكتب، لأن كشف الحساب مسجّل بها. نسبة العمولة تُعدَّل من «تعديل النسبة».</div>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeM}>إلغاء</button><button className="btn pri" type="button" onClick={saveEdit} disabled={saving}>حفظ</button></div>
</div></div>
</>)}
</main>

    </div>
  );
}
