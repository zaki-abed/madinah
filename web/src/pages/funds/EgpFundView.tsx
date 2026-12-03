/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/** العرض منقول من لوحة Egp.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function EgpFundView({ vm }: { vm: any }) {
  const { addDraft, avg, clearError, cxClose, cxDesc, cxErr, cxOnReason, cxOpen, cxReason, cxSave, draftCount, error, fMonth, hasDrafts, matchPill, matchTxt, monthOpts, onMonth, perEgp, pnl, pnlColor, pnlLabel, rows, savedCount, showCancelled, stock, stockUsd, toggleCancelled, typeChips, walRows } = vm;
  return (
    <div className="pg-fund pg-fund-egp" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
      <span style={{ width: '52px', height: '52px', borderRadius: '14px', background: '#142B4A', color: '#16B8A6', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="9" r="6"/><path d="M15.4 10.2A6 6 0 1 1 10.2 15.4"/></svg></span>
      <div>
        <h1 style={{ margin: '0', fontSize: '32px', lineHeight: '44px', fontWeight: '700' }}>صندوق الجنيه</h1>
        <p className="sub" style={{ margin: '2px 0 0' }}>إدارة مخزون الجنيه المصري وحساب متوسط التكلفة والأرباح</p>
      </div>
    </div>
  </header>
  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}

  <section className="stats" aria-label="ملخص الصندوق">
    <div className="st"><span className="sub" style={{ fontSize: '14px', fontWeight: '600' }}>المخزون المتبقي</span><span className="v">{stock}</span><span className="cap" style={{ textAlign: 'end' }}>جنيه مصري (EGP) · التكلفة <b className="amt" style={{ color: '#142B4A' }}>{stockUsd}</b></span></div>
    <div className="st"><span style={{ fontSize: '14px', fontWeight: '600', color: '#0E7C70' }}>متوسط التكلفة</span><span className="v" style={{ color: '#0E7C70' }}>{avg}</span><span className="cap" style={{ textAlign: 'end' }}>جنيه لكل دولار · <b className="amt" style={{ color: '#0E7C70' }}>{perEgp}</b> لكل جنيه</span></div>
    <div className="st"><span style={{ fontSize: '14px', fontWeight: '600', ...pnlColor }}>{pnlLabel}</span><span className="v" style={pnlColor}>{pnl}</span><span className="cap" style={{ textAlign: 'end' }}>USD · الربح المحقق من البيع فقط</span></div>
  </section>

  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px', padding: '12px 16px', borderRadius: '14px', background: '#fff', border: '1px solid #E1E6EE', fontSize: '13px' }} aria-label="توزيع المخزون على المحافظ">
    <b>موزّع على المحافظ:</b>
    {walRows.map((w: any, w_i: number) => (<Fragment key={w_i}><span className="sub">{w.name} <b className="amt" style={{ color: '#142B4A' }}>{w.bal}</b></span></Fragment>))}
    <span className={matchPill}>{matchTxt}</span>
    <Link to="/egyptian-wallets" style={{ marginInlineStart: 'auto', fontWeight: '600', textDecoration: 'none' }}>المحافظ المصرية ←</Link>
  </div>

  <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}><h2 style={{ margin: '0', fontSize: '22px', lineHeight: '32px', fontWeight: '700' }}>سجل العمليات</h2><span className="pill info amt">{savedCount}</span>{hasDrafts && (<><span className="pill warn">{draftCount} مسودة جديدة</span></>)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <button className="btn sm" type="button" disabled title="قريباً">Excel</button>
        <button className="btn sm" type="button" disabled title="قريباً">PDF</button>
        <button className="btn acc sm" type="button" onClick={addDraft}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>إضافة صفقة</button>
      </div>
    </div>
    <div className="fbar" role="toolbar" aria-label="فلاتر سجل العمليات">
      <div className="fseg" role="group" aria-label="نوع العملية">{typeChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.on} onClick={c.go}>{c.label}</button></Fragment>))}</div>
      <select className="fsel" aria-label="الشهر" value={fMonth} onChange={onMonth}>{monthOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.v}>{o.label}</option></Fragment>))}</select>
      <span className="fsep" aria-hidden="true"></span>
      <label className="fchk"><input type="checkbox" checked={showCancelled} onChange={toggleCancelled} style={{ width: '17px', height: '17px', accentColor: '#16B8A6' }} />إظهار الملغاة</label>
    </div>

    {cxOpen && (<>
    <div className="cxov" role="dialog" aria-modal="true" aria-label="إلغاء صفقة"><div className="cxm">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}><div><h2>إلغاء الصفقة</h2><p style={{ margin: '2px 0 0', fontSize: '13px', color: '#4A5A70' }}>{cxDesc}</p></div><button className="cxx" type="button" aria-label="إغلاق" onClick={cxClose}>×</button></div>
      <div className="cxn">لا تُحذف الصفقة، بل تبقى في السجل بحالة «ملغاة» ولا تدخل في الحساب.</div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', fontWeight: '600', color: '#142B4A' }}>سبب الإلغاء (إلزامي)<textarea value={cxReason} onChange={cxOnReason} placeholder="مثال: سُجّلت مرتين بالخطأ"></textarea></label>
      {cxErr && (<><div className="cxe" role="alert">{cxErr}</div></>)}
      <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={cxClose}>تراجع</button><button className="btn" type="button" style={{ background: '#A3291D', borderColor: '#A3291D', color: '#fff' }} onClick={cxSave} disabled={vm.saving}>تأكيد الإلغاء</button></div>
    </div></div>
    </>)}

    {error && (<>
      <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', background: '#FBE7E5', color: '#A3291D', borderRadius: '12px', padding: '12px 16px', fontSize: '14px', fontWeight: '600' }}><span>{error}</span><button type="button" className="ib" style={{ width: '32px', height: '32px', border: '0', background: 'transparent', color: '#A3291D' }} aria-label="إغلاق التنبيه" onClick={clearError}>✕</button></div>
    </>)}

    {rows.map((r: any) => (<Fragment key={r.key}>
      <article className={r.cls}>
        {r.editable && (<>
          <div className="fields">
            <label className="fl"><span>التاريخ</span><input className="inp num" type="date" value={r.f.date} max={vm.today} onChange={r.onDate} /></label>
            <div className="fl"><span>النوع</span><div className="seg" role="group" aria-label="نوع الصفقة"><button type="button" className={r.buyCls} onClick={r.setBuy}>شراء</button><button type="button" className={r.sellCls} onClick={r.setSell}>بيع</button></div></div>
            <label className="fl"><span>المرسل / المستقبل</span><input className="inp" type="text" value={r.f.party} onChange={r.onParty} placeholder="الاسم" /></label>
            <label className="fl"><span>{r.qtyLabel}</span><span className="unit"><input className="inp num" inputMode="decimal" value={r.f.amount} onChange={r.onAmount} placeholder="0" /><i>ج.م</i></span></label>
            <label className="fl"><span>سعر الصرف</span><span className="unit"><input className="inp num" inputMode="decimal" value={r.f.rate} onChange={r.onRate} placeholder="0.00" /><i>ج.م/$</i></span></label>
            <div className="fl"><span>المبلغ بالدولار (USD)</span><span className="calc"><span style={{ color: '#0E7C70' }}>$</span><span className="amt">{r.liveUsd}</span></span></div>
            <div className="acts"></div>
          </div>
          <div className="foot" style={{ borderTopStyle: 'solid' }}>
            <span className={r.modePill}>{r.modeLabel}</span>
            <div style={{ display: 'flex', gap: '8px' }}><button className="btn sm" type="button" onClick={r.discard}>إلغاء</button><button className="btn pri sm" type="button" onClick={r.confirm} disabled={vm.saving}>{r.confirmLabel}</button></div>
          </div>
        </>)}
        {r.readOnly && (<>
          <div className="fields">
            <div className="fl"><span>التاريخ</span><span className="val" style={{ flexWrap: 'wrap', gap: '6px' }}><span className="amt" style={r.dateStyle}>{r.date}</span>{r.isCancelled && (<><span className="tp cn"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg>ملغاة</span></>)}</span></div>
            <div className="fl"><span>النوع</span><span className="val"><span className={r.typePill}>{r.typeLabel}</span></span></div>
            <div className="fl"><span>المرسل / المستقبل</span><span className="val" style={{ fontWeight: '600' }}>{r.party}</span></div>
            <div className="fl"><span>{r.qtyLabel}</span><span className="val amt" style={{ justifyContent: 'flex-end', ...r.amtStyle }}>{r.amount}</span></div>
            <div className="fl"><span>سعر الصرف</span><span className="val amt" style={{ justifyContent: 'flex-end', ...r.strike }}>{r.rate}</span></div>
            <div className="fl"><span>المبلغ بالدولار (USD)</span><span className="val amt" style={{ justifyContent: 'flex-end', fontWeight: '600', ...r.strike }}>{r.usd}</span></div>
            <div className="acts">
              {r.active && (<>
                <button className="ib" type="button" aria-label="إلغاء الصفقة" onClick={r.cancel}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg></button>
              </>)}
            </div>
          </div>
          <div className="foot">
            <div className="dt sub">{r.details.map((d: any, d_i: number) => (<Fragment key={d_i}><span>{d.k}: <b>{d.v}</b></span></Fragment>))}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}><span className="sub">{r.partyRole}: <b style={{ color: '#142B4A' }}>{r.party}</b></span>{r.hasPnl && (<><span className="gain amt" style={r.pnlStyle}>{r.pnl}</span></>)}</div>
          </div>
        </>)}
      </article>
    </Fragment>))}

    <button className="add" type="button" onClick={addDraft}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" width="20" height="20"><path d="M12 5v14M5 12h14"/></svg>إضافة عملية جديدة</button>
  </section>
</main>

    </div>
  );
}
