/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { DateCell } from '../../components/DateCell';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة TransfersList.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function TransfersListView({ vm }: { vm: any }) {
  const { view, canExport, exportTitle, tProfitMore, saving, cDesc, cId, cReason, closeCancel, countText, cur, curOpts, dateChips, empty, err, from, hasErr, hasMore, isCancel, isCustom, more, moreText, officeOpts, onCur, onFrom, onParty, onPlat, onQ, onReason, onTo, party, plat, platOpts, q, rows, saveCancel, showAll, showCancelled, sumIn, sumOut, tCount, tCountNote, tProfit, tProfitN, tSplit, to, toggleCancelled, types } = vm;
  return (
    <div className="pg-translist" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>الحوالات</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>كل حركات الأموال: الحوالات والنقل الداخلي بين حسابات المكتب</p>
    </div>
    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
      <Link className="btn" to="/internal-transfer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3l3 3-3 3M20 6H9a5 5 0 0 0-5 5M7 21l-3-3 3-3M4 18h11a5 5 0 0 0 5-5"/></svg>نقل داخلي</Link>
      <Link className="btn acc" to="/transfers/new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>حوالة جديدة</Link>
    </div>
  </header>

  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}

  <section className="hero" aria-label="ملخص اليوم">
    <div className="hs"><span className="hl">حركات اليوم</span><b className="amt"><Cur>{tCount}</Cur></b><span className="hn">{tSplit} · {tCountNote}</span></div>
    <div className="hs"><span className="hl">الربح الصافي اليوم · <span className="en">USDT</span></span><b className={tProfit === '—' ? 'amt nil' : 'amt hp'}><Cur>{tProfit}</Cur></b><span className="hn">{tProfitN}{tProfitMore && (<> · <span className="amt">{tProfitMore}</span></>)}</span></div>
    <span className="hero-x" aria-hidden="true"></span>
  </section>

  <section className="card" style={{ overflow: 'hidden' }} aria-label="سجل الحركات">
    <div className="tb">
      <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={onQ} placeholder="رقم الحوالة، اسم الزبون أو المكتب، الحساب" /></label>
      <label className="tsel"><span>الطرف</span><select value={party} onChange={onParty}><option value="">الكل</option><option value="@office">كل المكاتب</option><option value="@customer">الزبائن المسجّلون</option><option value="@walk">الزبائن العابرون</option>{officeOpts.map((o: any) => (<option key={o.id} value={`o:${o.id}`}>{o.name}</option>))}</select></label>
      <label className="tsel"><span>الحساب / المنصة</span><select value={plat} onChange={onPlat}><option value="">الكل</option>{platOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o}>{o}</option></Fragment>))}</select></label>
      <label className="tsel"><span>العملة</span><select value={cur} onChange={onCur}><option value="">الكل</option>{curOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o}>{o}</option></Fragment>))}</select></label>
    </div>
    <div className="tb">
      <div className="xa-seg" role="group" aria-label="التاريخ">{dateChips.map((d: any, d_i: number) => (<Fragment key={d_i}><button type="button" className={d.cls} aria-pressed={d.pressed} onClick={d.go}>{d.label}</button></Fragment>))}</div>
      {isCustom && (<><label className="tsel"><span>من</span><input type="date" value={from} max={to || vm.todayIso} onChange={onFrom} className="amt" /></label><label className="tsel"><span>إلى</span><input type="date" value={to} min={from} max={vm.todayIso} onChange={onTo} className="amt" /></label></>)}
      <div className="xa-seg" role="group" aria-label="النوع">{types.map((ty: any, ty_i: number) => (<Fragment key={ty_i}><button type="button" className={ty.cls} aria-pressed={ty.pressed} onClick={ty.pick}>{ty.label}</button></Fragment>))}</div>
      <label className="tsel" style={{ cursor: 'pointer' }}><input type="checkbox" checked={showCancelled} onChange={toggleCancelled} style={{ width: '16px', height: '16px', accentColor: 'var(--c-brand)' }} />إظهار الملغاة</label>
      <button className="tb-b" type="button" style={{ marginInlineStart: 'auto' }} disabled={!canExport} title={exportTitle}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير Excel</button>
    </div>
    <div style={{ overflow: 'auto', maxHeight: '640px' }}>
      <table className="tbl bd sticky">
        <thead><tr><th>الرقم</th><th>التاريخ</th><th>النوع</th><th>استلمنا من</th><th>سلّمنا إلى</th><th>ربح صافي / خصم</th><th>المنفّذ</th><th><span className="vh">إجراءات</span></th></tr></thead>
        <tbody>
          {rows.map((t: any, t_i: number) => (<Fragment key={t_i}>
            <tr className={t.rowCls}>
              <td><span className="en" style={{ fontWeight: '500' }}>{t.id}</span>{t.cancelled && (<><div style={{ marginTop: '4px' }}><span className="tp cn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg>ملغاة</span></div><div className="cxr">{t.reason}</div></>)}</td>
              <td><DateCell date={t.date} time={t.time} /></td>
              <td><span className={t.tcls}>{t.type}</span></td>
              <td><div className="pty">{t.fLink && (<><Link className="plink" to={t.fHref}>{t.fName}</Link></>)}{t.fNoLink && (<><b>{t.fName}</b></>)}<span className="cap">· {t.fKind}</span></div><span className="amt" style={t.inStyle}>{t.inAmt}</span><div className="cap">{t.inAcc}</div></td>
              <td><div className="pty">{t.tLink && (<><Link className="plink" to={t.tHref}>{t.tName}</Link></>)}{t.tNoLink && (<><b>{t.tName}</b></>)}<span className="cap">· {t.tKind}</span></div><span className="amt" style={t.outStyle}>{t.outAmt}</span><div className="cap">{t.outAcc}</div>{t.hasDebt && (<><div style={{ marginTop: '2px' }}><span className="tp dbt">{t.debt}</span></div></>)}</td>
              <td><span className="amt" style={t.pStyle}>{t.pAmt}</span><div className="cap">{t.pNote}</div></td>
              <td className="sub">{t.by}</td>
              <td><div className="acts"><button className="tb-b" type="button" onClick={t.show}>عرض</button>{t.active && (<><button className="ib" type="button" onClick={t.cancel} aria-label="إلغاء الحركة" title="إلغاء مع سبب"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg></button></>)}</div></td>
            </tr>
          </Fragment>))}
        </tbody>
      </table>
      {empty && (<><div className="sub" style={{ padding: '28px', textAlign: 'center' }}>لا توجد حركات مطابقة للفلتر</div></>)}
    </div>
    <div className="tfoot">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '0' }}>
        <span className="cap" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>{countText}</span>
        <div className="sumr"><span className="cap" style={{ fontWeight: '500' }}>مجموع الدخل</span>{sumIn.map((x: any, x_i: number) => (<Fragment key={x_i}><span className="amt si">+{x}</span></Fragment>))}</div>
        <div className="sumr"><span className="cap" style={{ fontWeight: '500' }}>مجموع الخرج</span>{sumOut.map((x: any, x_i: number) => (<Fragment key={x_i}><span className="amt so">−{x}</span></Fragment>))}</div>
      </div>
      {hasMore && (<><div style={{ display: 'flex', gap: '6px' }}><button className="tb-b" type="button" onClick={more}>{moreText}</button><button className="tb-b" type="button" onClick={showAll}>عرض الكل</button></div></>)}
    </div>
  </section>

{isCancel && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label={`إلغاء ${cId}`}><div className="modal">
 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>إلغاء {cId}</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>{cDesc}</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeCancel}>×</button></div>
 <div className="note">لا تُحذف الحركة، بل تبقى في السجل بحالة «ملغاة» ويُعكس أثرها على أرصدة الحسابات.</div>
 <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text)' }}>سبب الإلغاء (إلزامي)<textarea value={cReason} onChange={onReason} placeholder="مثال: سُجّلت مرتين بالخطأ"></textarea></label>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeCancel}>تراجع</button><button className="btn" type="button" style={{ background: 'var(--c-out)', borderColor: 'var(--c-out)', color: '#fff' }} onClick={saveCancel} disabled={saving}>تأكيد الإلغاء</button></div>
</div></div>
</>)}
{view && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="تفاصيل الحركة"><div className="modal" style={{ maxWidth: '640px' }}>
 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
  <div><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }} className="en">{view.id}</h2><span className={view.tcls}>{view.type}</span><span className={view.stCls}>{view.st}</span></div>
  <p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>{view.when} · المنفّذ: {view.by}</p></div>
  <button className="x" type="button" aria-label="إغلاق" onClick={view.close}>×</button>
 </div>
 <div className="vw">
  <div className="vw-c"><span className="cap">استلمنا من</span><div className="pty">{view.fLink && (<Link className="plink" to={view.fHref}>{view.fName}</Link>)}{view.fNoLink && (<b>{view.fName}</b>)}<span className="cap">· {view.fKind}</span></div><b className="amt vw-a" style={view.inStyle}><Cur>{view.inAmt}</Cur></b><span className="cap">{view.inAcc}</span></div>
  <span className="vw-x" aria-hidden="true">←</span>
  <div className="vw-c"><span className="cap">سلّمنا إلى</span><div className="pty">{view.tLink && (<Link className="plink" to={view.tHref}>{view.tName}</Link>)}{view.tNoLink && (<b>{view.tName}</b>)}<span className="cap">· {view.tKind}</span></div><b className="amt vw-a" style={view.outStyle}><Cur>{view.outAmt}</Cur></b><span className="cap">{view.outAcc}</span></div>
 </div>
 <dl className="vw-l">
  <div><dt>ربح صافي / خصم</dt><dd><span className="amt" style={view.pStyle}>{view.pAmt}</span> <span className="cap">{view.pNote}</span></dd></div>
  {view.hasDebt && (<div><dt>الدين</dt><dd><span className="tp dbt">{view.debt}</span></dd></div>)}
  {view.office.map((line: string, line_i: number) => (<div key={line_i}><dt>رصيد المكتب</dt><dd>{line}</dd></div>))}
  {view.notes && (<div><dt>ملاحظات</dt><dd>{view.notes}</dd></div>)}
  {view.cancelled && (<div><dt>سبب الإلغاء</dt><dd style={{ color: 'var(--c-out)' }}>{view.reasonTxt}</dd></div>)}
 </dl>
 <div className="note">الحوالة لا تُعدَّل بعد حفظها. للتصحيح: إلغاء بسبب، ثم إدخال حوالة جديدة.</div>
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
  {view.active && (<button className="btn" type="button" style={{ color: 'var(--c-out)', borderColor: '#F0C9C4' }} onClick={view.cancelFromView}>إلغاء الحركة</button>)}
  <button className="btn pri" type="button" onClick={view.close}>إغلاق</button>
 </div>
</div></div>
</>)}
</main>

    </div>
  );
}
