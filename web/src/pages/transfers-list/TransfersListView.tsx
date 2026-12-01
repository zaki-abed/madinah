/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/** العرض منقول من لوحة TransfersList.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function TransfersListView({ vm }: { vm: any }) {
  const { view, canExport, exportTitle, tProfitMore, saving, cDesc, cId, cReason, closeCancel, countText, cur, curOpts, dateChips, empty, err, from, hasErr, hasMore, isCancel, isCustom, more, moreText, officeOpts, onCur, onFrom, onParty, onPlat, onQ, onReason, onTo, party, plat, platOpts, q, rows, saveCancel, showAll, showCancelled, sumIn, sumOut, tCount, tCountNote, tProfit, tProfitN, tSplit, to, toggleCancelled, types } = vm;
  return (
    <div className="pg-translist" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: '32px', lineHeight: '44px', fontWeight: '700' }}>الحوالات</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>كل حركات الأموال: الحوالات والنقل الداخلي بين حسابات المكتب</p>
    </div>
    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
      <Link className="btn" to="/internal-transfer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3l3 3-3 3M20 6H9a5 5 0 0 0-5 5M7 21l-3-3 3-3M4 18h11a5 5 0 0 0 5-5"/></svg>نقل داخلي</Link>
      <Link className="btn acc" to="/transfers/new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>حوالة جديدة</Link>
    </div>
  </header>

  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}

  <section className="card sts" aria-label="ملخص اليوم">
    <div className="st" style={{ ['--c' as any]: '#142B4A' }}><span className="cap"><i className="dot"></i>حركات اليوم</span><b className="amt">{tCount}</b><span className="cap">{tSplit} · {tCountNote}</span></div>
    <div className="st" style={{ ['--c' as any]: '#16B8A6' }}><span className="cap"><i className="dot"></i>الربح الصافي اليوم · <span className="en">USDT</span></span><b className="amt" style={{ color: '#136A43' }}>{tProfit}</b><span className="cap">{tProfitN}{tProfitMore && (<> · <span className="amt">{tProfitMore}</span></>)}</span></div>
  </section>

  <section className="card" style={{ overflow: 'hidden' }} aria-label="سجل الحركات">
    <div className="tb">
      <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={onQ} placeholder="رقم الحوالة، اسم الزبون أو المكتب، الحساب" /></label>
      <label className="tsel"><span>الطرف</span><select value={party} onChange={onParty}><option value="">الكل</option><option value="@office" disabled>كل المكاتب · قريباً</option><option value="@customer" disabled>الزبائن المسجّلون · قريباً</option><option value="@walk">الزبائن العابرون</option>{officeOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o}>{o}</option></Fragment>))}</select></label>
      <label className="tsel"><span>الحساب / المنصة</span><select value={plat} onChange={onPlat}><option value="">الكل</option>{platOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o}>{o}</option></Fragment>))}</select></label>
      <label className="tsel"><span>العملة</span><select value={cur} onChange={onCur}><option value="">الكل</option>{curOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o}>{o}</option></Fragment>))}</select></label>
    </div>
    <div className="tb">
      <div className="xa-seg" role="group" aria-label="التاريخ">{dateChips.map((d: any, d_i: number) => (<Fragment key={d_i}><button type="button" className={d.cls} aria-pressed={d.pressed} onClick={d.go}>{d.label}</button></Fragment>))}</div>
      {isCustom && (<><label className="tsel"><span>من</span><input type="date" value={from} max={to || vm.todayIso} onChange={onFrom} className="amt" /></label><label className="tsel"><span>إلى</span><input type="date" value={to} min={from} max={vm.todayIso} onChange={onTo} className="amt" /></label></>)}
      <div className="xa-seg" role="group" aria-label="النوع">{types.map((ty: any, ty_i: number) => (<Fragment key={ty_i}><button type="button" className={ty.cls} aria-pressed={ty.pressed} onClick={ty.pick}>{ty.label}</button></Fragment>))}</div>
      <label className="tsel" style={{ cursor: 'pointer' }}><input type="checkbox" checked={showCancelled} onChange={toggleCancelled} style={{ width: '16px', height: '16px', accentColor: '#16B8A6' }} />إظهار الملغاة</label>
      <button className="tb-b" type="button" style={{ marginInlineStart: 'auto' }} disabled={!canExport} title={exportTitle}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير Excel</button>
    </div>
    <div style={{ overflow: 'auto', maxHeight: '640px' }}>
      <table className="tbl bd sticky">
        <thead><tr><th>الرقم</th><th>التاريخ</th><th>النوع</th><th>استلمنا من</th><th>سلّمنا إلى</th><th>ربح صافي / خصم</th><th>المنفّذ</th><th><span className="vh">إجراءات</span></th></tr></thead>
        <tbody>
          {rows.map((t: any, t_i: number) => (<Fragment key={t_i}>
            <tr className={t.rowCls}>
              <td><span className="en" style={{ fontWeight: '600' }}>{t.id}</span>{t.cancelled && (<><div style={{ marginTop: '4px' }}><span className="tp cn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg>ملغاة</span></div><div className="cxr">{t.reason}</div></>)}</td>
              <td><span className="amt">{t.date}</span><div className="cap amt">{t.time}</div></td>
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
        <span className="cap" style={{ fontSize: '13px', fontWeight: '600' }}>{countText}</span>
        <div className="sumr"><span className="cap" style={{ fontWeight: '600' }}>مجموع الدخل</span>{sumIn.map((x: any, x_i: number) => (<Fragment key={x_i}><span className="amt si">+{x}</span></Fragment>))}</div>
        <div className="sumr"><span className="cap" style={{ fontWeight: '600' }}>مجموع الخرج</span>{sumOut.map((x: any, x_i: number) => (<Fragment key={x_i}><span className="amt so">−{x}</span></Fragment>))}</div>
      </div>
      {hasMore && (<><div style={{ display: 'flex', gap: '6px' }}><button className="tb-b" type="button" onClick={more}>{moreText}</button><button className="tb-b" type="button" onClick={showAll}>عرض الكل</button></div></>)}
    </div>
  </section>

{isCancel && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label={`إلغاء ${cId}`}><div className="modal">
 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}><div><h2 style={{ margin: '0', fontSize: '22px', lineHeight: '32px', fontWeight: '700' }}>إلغاء {cId}</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: '13px' }}>{cDesc}</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeCancel}>×</button></div>
 <div className="note">لا تُحذف الحركة، بل تبقى في السجل بحالة «ملغاة» ويُعكس أثرها على أرصدة الحسابات.</div>
 <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: '600', color: '#142B4A' }}>سبب الإلغاء (إلزامي)<textarea value={cReason} onChange={onReason} placeholder="مثال: سُجّلت مرتين بالخطأ"></textarea></label>
 {hasErr && (<><div className="err" role="alert">{err}</div></>)}
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeCancel}>تراجع</button><button className="btn" type="button" style={{ background: '#A3291D', borderColor: '#A3291D', color: '#fff' }} onClick={saveCancel} disabled={saving}>تأكيد الإلغاء</button></div>
</div></div>
</>)}
{view && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label={`تفاصيل ${view.id}`}><div className="modal">
 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}><div><h2 style={{ margin: '0', fontSize: '22px', lineHeight: '32px', fontWeight: '700' }}><span className="en">{view.id}</span></h2><p className="cap" style={{ margin: '2px 0 0', fontSize: '13px' }}>{view.type} · <span className="amt">{view.when}</span></p></div><button className="x" type="button" aria-label="إغلاق" onClick={view.close}>×</button></div>
 {view.cancelled && (<><div className="err" role="status">ملغاة · {view.cancelInfo}<div style={{ fontWeight: '500', marginTop: '2px' }}>{view.reason}</div></div></>)}
 <div>
  {view.lines.map((line: any, line_i: number) => (<Fragment key={line_i}>
   <div className="srow"><span className="sub">{line.k}</span><span style={{ textAlign: 'end', minWidth: '0' }}>{line.amt ? <b className="amt">{line.amt}</b> : <b>{line.v}</b>}{line.sub && (<><div className="cap">{line.sub}</div></>)}</span></div>
  </Fragment>))}
 </div>
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={view.close}>إغلاق</button></div>
</div></div>
</>)}
</main>

    </div>
  );
}
