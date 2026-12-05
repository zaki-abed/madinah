/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/** العرض منقول من لوحة Main.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function DashboardView({ vm }: { vm: any }) {
  const { capital, limAccs, limEmpty, limMore, limMoreText, platChips, toggleLims, usdt, vaults } = vm;
  return (
    <div className="pg-dash" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: '32px', lineHeight: '44px', fontWeight: '700' }}>{vm.greeting}</h1>
      <p className="sub" style={{ margin: '4px 0 0', fontSize: '15px' }}>{vm.dateText}</p>
    </div>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
      <Link className="btn" to="/internal-transfer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3l3 3-3 3M20 6H9a5 5 0 0 0-5 5M7 21l-3-3 3-3M4 18h11a5 5 0 0 0 5-5"></path></svg>نقل داخلي</Link>
      <Link className="btn acc" to="/transfers/new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>حوالة جديدة</Link>
    </div>
  </header>
  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}



  <div className="secthead" style={{ marginBottom: '-8px' }}>
    <span className="ic" style={{ background: '#EEF1F5', color: '#142B4A' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2M6 6V4h12v2"/></svg></span>
    <div style={{ flex: '1' }}><h2 className="h2">الخزائن</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: '13px' }}>الأرصدة الموجودة في الحسابات الآن: مجموع أرصدة حسابات كل عملة كما هي في البنوك والمحافظ والمنصات · لا تشمل الديون ولا الأمانات</p></div>
  </div>
  <section aria-label="الخزائن" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: '16px' }}>
    <Link className="card vault" to="/vaults/USDT">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}><span style={{ fontWeight: '600', fontSize: '16px' }}>خزنة USDT</span><span className="code">USDT</span></div>
      <div><div className="amt vt">{usdt.total}</div></div>
      {usdt.hasBal && (<><div className="sbar" role="list" aria-label="توزيع الرصيد على الحسابات">{usdt.parts.map((p: any, p_i: number) => (<Fragment key={p_i}><span className="seg" role="listitem" tabIndex={0} style={p.style} aria-label={p.aria}><span className="tip"><b>{p.name}</b><span className="amt">{p.bal}</span><span>{p.pct} من الخزنة</span></span></span></Fragment>))}</div></>)}
        {usdt.noBal && (<><div className="sbar empty" aria-hidden="true"></div><span className="cap">لا يوجد رصيد في حسابات هذه الخزنة</span></>)}
      <div className="vf"><div className="cl"><span>الحسابات</span><span style={{ color: '#142B4A' }}>{usdt.providers}</span></div><div className="cl"><span>العدد</span><span style={{ color: '#142B4A' }}>{usdt.countTxt}</span></div></div>
    </Link>
    {vaults.map((v: any) => (<Fragment key={v.key}>
      <Link className="card vault" to={v.href}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}><span style={{ fontWeight: '600', fontSize: '16px' }}>{v.name}</span><span className="code">{v.code}</span></div>
        <div><div className="amt vt">{v.total}</div><div className="cap" style={{ marginTop: '4px', fontSize: '12px' }}>{v.sub}</div></div>
        {v.hasBal && (<><div className="sbar" role="list" aria-label="توزيع الرصيد على الحسابات">{v.parts.map((p: any, p_i: number) => (<Fragment key={p_i}><span className="seg" role="listitem" tabIndex={0} style={p.style} aria-label={p.aria}><span className="tip"><b>{p.name}</b><span className="amt">{p.bal}</span><span>{p.pct} من الخزنة</span></span></span></Fragment>))}</div></>)}
        {v.noBal && (<><div className="sbar empty" aria-hidden="true"></div><span className="cap">لا يوجد رصيد في حسابات هذه الخزنة</span></>)}
        <div className="vf"><div className="cl"><span>دخل الشهر</span><b style={v.inC}>{v.in}</b></div><div className="cl"><span>خرج الشهر</span><b style={v.outC}>{v.out}</b></div></div>
      </Link>
    </Fragment>))}
  </section>

  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'stretch' }}>
    <aside className="card" style={{ flex: '1 1 100%', padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }} aria-label="حدود الحسابات">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
        <div><h2 className="h2">حدود الحسابات</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: '13px' }}>المتبقي في كل حساب قبل الوصول للحد · الأقرب للحد أولاً</p></div>
        <Link to="/limits" className="btn" style={{ minHeight: '36px', padding: '0 12px', fontSize: '13px' }}>كل الحدود ←</Link>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }} role="group" aria-label="تصفية حسب الجهة">{platChips.map((p: any, p_i: number) => (<Fragment key={p_i}><button type="button" onClick={p.go} style={p.style}>{p.label}</button></Fragment>))}</div>
      {limEmpty && (<><div className="note" style={{ textAlign: 'center' }}>لا توجد حسابات بليميت ضمن هذا الاختيار</div></>)}
      <div className="lt" role="table" aria-label="حدود الحسابات">
        <div className="lt-r lt-h" role="row"><span role="columnheader">الحساب</span><span role="columnheader">يومي</span><span role="columnheader">أسبوعي</span><span role="columnheader">شهري</span><span role="columnheader">الحالة</span></div>
        {limAccs.map((a: any, a_i: number) => (<Fragment key={a_i}>
          <div className="lt-r" role="row">
            <div role="cell" style={{ display: 'flex', flexDirection: 'column', minWidth: '0' }}><b style={{ fontSize: '14px', lineHeight: '22px' }}>{a.name}</b><span className="cap">{a.sub}</span></div>
            {a.cols.map((c: any, c_i: number) => (<Fragment key={c_i}>
              <div role="cell" className="lt-c">
                {c.has && (<><div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }}><b className="amt" style={c.leftStyle}>{c.left}</b><span className="cap">من <span className="amt">{c.max}</span></span></div><div className="lt-bar"><div style={c.bar}></div></div></>)}
                {c.none && (<><span className="cap">{c.noneTxt}</span></>)}
              </div>
            </Fragment>))}
            <div role="cell"><span className={a.pill}>{a.state}</span></div>
          </div>
        </Fragment>))}
      </div>
      {limMore && (<><button type="button" onClick={toggleLims} className="btn" style={{ minHeight: '38px', fontSize: '13px', alignSelf: 'flex-start' }}>{limMoreText}</button></>)}
    </aside>
  </div>

  <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '22px' }} aria-label="صافي رأس المال">
    <div className="secthead">
      <span className="ic" style={{ background: '#EEF1F5', color: '#142B4A' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6"/></svg></span>
      <div style={{ flex: '1' }}><h2 className="h2">صافي رأس المال</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: '13px' }}>ما يملكه المكتب فعلياً: أرصدة الحسابات + ما لنا عند الزبائن والمكاتب − ما علينا للمكاتب</p></div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: '14px' }}>
      <div className="cap-card" style={{ borderTop: '3px solid #16B8A6' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: '15px' }}>أرباح الشهر</b><span className="cap">تُسجَّل يدوياً</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}><span className="cap">ربح USDT</span><span className="amt" style={{ fontSize: '20px', lineHeight: '28px', fontWeight: '600', color: '#136A43', textAlign: 'end' }}>{vm.profitUsdt}</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', borderTop: '1px solid #EDF1F5', paddingTop: '8px' }}><span className="cap">الأرباح العادية</span><span className="amt" style={{ fontSize: '20px', lineHeight: '28px', fontWeight: '600', color: '#136A43', textAlign: 'end' }}>{vm.profitUsd}</span></div>
        <span className="cap">من خانة الربح في الحوالات · للمعلومة</span>
      </div>
      {capital.map((c: any) => (<Fragment key={c.cur}>
        <div className="cap-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: '15px' }}>{c.name}</b><span className="code">{c.cur}</span></div>
          <span className="amt" style={{ fontSize: '22px', lineHeight: '30px', textAlign: 'end', fontWeight: '600' }}>{c.net}</span>
          <div style={{ borderTop: '1px solid #EDF1F5', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="cl"><span>أرصدة الحسابات</span><b>{c.acc}</b></div>
            <div className="cl"><span>+ لنا (زبائن ومكاتب)</span><b style={c.plusC}>{c.plus}</b></div>
            <div className="cl"><span>− علينا (للمكاتب)</span><b style={c.minusC}>{c.minus}</b></div>
          </div>
        </div>
      </Fragment>))}
      {vm.pp.show && (
        <div className="cap-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: '15px' }}>PayPal</b><span className="code">USD</span></div>
          {vm.pp.converted && (<span className="amt" style={{ fontSize: '22px', lineHeight: '30px', textAlign: 'end', fontWeight: '600' }}>{vm.pp.net}</span>)}
          {!vm.pp.converted && (<span className="cap" style={{ textAlign: 'end' }}>لا توجد أسعار تحويل: الأرصدة بعملاتها</span>)}
          <div style={{ borderTop: '1px solid #EDF1F5', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {vm.pp.parts.map((p: any) => (<div className="cl" key={p.cur}><span>{p.label}</span><b>{p.total}</b></div>))}
          </div>
          <span className="cap">{vm.pp.note}</span>
        </div>
      )}
    </div>
  </section>
</main>

    </div>
  );
}
