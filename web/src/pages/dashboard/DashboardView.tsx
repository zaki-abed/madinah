/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { mvColor } from '../../components/Move';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Main.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function DashboardView({ vm }: { vm: any }) {
  const { capital, limAccs, limEmpty, limMore, limMoreText, platChips, toggleLims, vaults } = vm;
  return (
    <div className="pg-dash" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>{vm.greeting}</h1>
      <p className="sub" style={{ margin: '4px 0 0', fontSize: 'var(--fs-body)' }}>{vm.dateText}</p>
    </div>
  </header>
  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}



  <div className="secthead" style={{ marginBottom: '-8px' }}>
    <span className="ic" style={{ background: 'var(--c-head-bg)', color: 'var(--c-text)' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2M6 6V4h12v2"/></svg></span>
    <div style={{ flex: '1' }}><h2 className="h2">الخزائن</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>الأرصدة الموجودة في الحسابات الآن: مجموع أرصدة حسابات كل عملة كما هي في البنوك والمحافظ والمنصات · لا تشمل الديون ولا الأمانات</p></div>
  </div>
  <section aria-label="الخزائن" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: '16px' }}>
    {vaults.map((v: any) => (<Fragment key={v.key}>
      <Link className="card vault" to={v.href} style={v.kStyle}>
        <div className="vhd"><span className="vic" style={v.icStyle}>{v.sym}</span><div className="vn"><span className="vnm">{v.name}</span></div></div>
        <div className="amt vt"><Cur>{v.total}</Cur></div>
        <div className="vio"><span className="cap vml">الشهر</span><span className={v.inCls}>↑ <b className="amt"><Cur>{v.inAbs}</Cur></b></span><span className={v.outCls}>↓ <b className="amt"><Cur>{v.outAbs}</Cur></b></span></div>
        {v.hasBal && (<><div className="sbar" role="list" aria-label="توزيع الرصيد على الحسابات">{v.parts.map((p: any, p_i: number) => (<Fragment key={p_i}><span className="seg" role="listitem" tabIndex={0} style={p.style} aria-label={p.aria}><span className="tip"><b>{p.name}</b><span className="amt">{p.bal}</span><span>{p.pct} من الخزنة</span></span></span></Fragment>))}</div>
          <div className="vlist">{v.top.map((p: any, p_i: number) => (<div className="vr" key={p_i}><i style={p.dot}></i><span>{p.name}</span><b className="amt"><Cur>{p.amt}</Cur></b></div>))}{v.hasMore && (<span className="cap vmore">{v.more}</span>)}</div></>)}
        {v.noBal && (<><div className="sbar empty" aria-hidden="true"></div><span className="cap">لا يوجد رصيد في حسابات هذه الخزنة</span></>)}
      </Link>
    </Fragment>))}
  </section>

  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'stretch' }}>
    <aside className="card" style={{ flex: '1 1 100%', padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }} aria-label="حدود الحسابات">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
        <div><h2 className="h2">حدود الحسابات</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>المتبقي في كل حساب قبل الوصول للحد · الأقرب للحد أولاً</p></div>
        <Link to="/limits" className="btn" style={{ minHeight: '36px', padding: '0 12px', fontSize: 'var(--fs-body)' }}>كل الحدود ←</Link>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }} role="group" aria-label="تصفية حسب الجهة">{platChips.map((p: any, p_i: number) => (<Fragment key={p_i}><button type="button" onClick={p.go} style={p.style}>{p.label}</button></Fragment>))}</div>
      {limEmpty && (<><div className="note" style={{ textAlign: 'center' }}>لا توجد حسابات بليميت ضمن هذا الاختيار</div></>)}
      <div className="lt" role="table" aria-label="حدود الحسابات">
        <div className="lt-r lt-h" role="row"><span role="columnheader">الحساب</span><span role="columnheader">يومي</span><span role="columnheader">أسبوعي</span><span role="columnheader">شهري</span><span role="columnheader">الحالة</span></div>
        {limAccs.map((a: any, a_i: number) => (<Fragment key={a_i}>
          <div className="lt-r" role="row">
            <div role="cell" style={{ display: 'flex', flexDirection: 'column', minWidth: '0' }}><b style={{ fontSize: 'var(--fs-body)', lineHeight: '22px' }}>{a.name}</b><span className="cap">{a.sub}</span></div>
            {a.cols.map((c: any, c_i: number) => (<Fragment key={c_i}>
              <div role="cell" className="lt-c">
                {c.has && (<><div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }}><b className="amt" style={c.leftStyle}><Cur>{c.left}</Cur></b><span className="cap">من <span className="amt">{c.max}</span></span></div><div className="lt-bar"><div style={c.bar}></div></div></>)}
                {c.none && (<><span className="cap">{c.noneTxt}</span></>)}
              </div>
            </Fragment>))}
            <div role="cell"><span className={a.pill}>{a.state}</span></div>
          </div>
        </Fragment>))}
      </div>
      {limMore && (<><button type="button" onClick={toggleLims} className="btn" style={{ minHeight: '38px', fontSize: 'var(--fs-body)', alignSelf: 'flex-start' }}>{limMoreText}</button></>)}
    </aside>

    <aside className="card" style={{ flex: '1 1 100%', padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }} aria-label="ديون مؤقتة للمطالبة">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
        <div><h2 className="h2">ديون مؤقتة للمطالبة</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>كل الديون المؤقتة المفتوحة من الحوالات · الأقدم أولاً</p></div>
        <Link to="/debts" className="btn" style={{ minHeight: '36px', padding: '0 12px', fontSize: 'var(--fs-body)' }}>كل الديون ←</Link>
      </div>
      {!vm.debts.length && (<div className="note" style={{ textAlign: 'center' }}>لا توجد ديون مؤقتة مفتوحة</div>)}
      {vm.debts.length > 0 && (
        <div className="dl" role="table" aria-label="ديون مؤقتة للمطالبة">
          <div className="dl-r dl-h" role="row"><span role="columnheader">الزبون</span><span role="columnheader">الحوالة</span><span role="columnheader">المتبقي</span><span role="columnheader">عمر الدين</span></div>
          {vm.debts.map((d: any) => (
            <div className="dl-r" role="row" key={d.id}>
              <span role="cell"><Link to={d.to} className="dl-n">{d.name}</Link></span>
              <span role="cell" className="cap en">{d.ref}</span>
              <span role="cell"><b className="amt"><Cur>{d.amt}</Cur></b></span>
              <span role="cell"><span className={d.cls}>{d.age}</span></span>
            </div>
          ))}
        </div>
      )}
    </aside>
  </div>

  <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '22px' }} aria-label="صافي رأس المال">
    <div className="secthead">
      <span className="ic" style={{ background: 'var(--c-head-bg)', color: 'var(--c-text)' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6"/></svg></span>
      <div style={{ flex: '1' }}><h2 className="h2">صافي رأس المال</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>ما يملكه المكتب فعلياً: أرصدة الحسابات + أرصدة تطبيقات البطاقات + ما لنا عند الزبائن (الديون المؤقتة) والمكاتب − ما علينا للمكاتب · الديون القديمة لا تدخل</p></div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: '14px' }}>
      <div className="cap-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: 'var(--fs-body)' }}>أرباح الشهر</b><span className="cap">تُسجَّل يدوياً</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}><span className="cap">ربح USDT</span><span className="amt" style={{ fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '500', color: mvColor(vm.profitUsdt, 'in'), textAlign: 'end' }}>{vm.profitUsdt}</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', borderTop: '1px solid var(--c-head-bg)', paddingTop: '8px' }}><span className="cap">الأرباح العادية</span><span className="amt" style={{ fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '500', color: mvColor(vm.profitUsd, 'in'), textAlign: 'end' }}>{vm.profitUsd}</span></div>
        <span className="cap">من خانة الربح في الحوالات · للمعلومة</span>
      </div>
      {capital.map((c: any) => (<Fragment key={c.cur}>
        <div className="cap-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: 'var(--fs-body)' }}>{c.name}</b><span className="code">{c.cur}</span></div>
          <span className="amt" style={{ fontSize: 'var(--fs-stat)', lineHeight: 'normal', textAlign: 'end', fontWeight: '600' }}>{c.net}</span>
          <div style={{ borderTop: '1px solid var(--c-head-bg)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div className="cl"><span>أرصدة الحسابات</span><b>{c.acc}</b></div>
            {c.hasCa && (<div className="cl"><span>+ أرصدة تطبيقات البطاقات</span><b style={c.caC}>{c.ca}</b></div>)}
            <div className="cl"><span>+ لنا (ديون مؤقتة ومكاتب)</span><b style={c.plusC}>{c.plus}</b></div>
            <div className="cl"><span>− علينا (للمكاتب)</span><b style={c.minusC}>{c.minus}</b></div>
          </div>
        </div>
      </Fragment>))}
      {vm.pp.show && (
        <div className="cap-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><b style={{ fontSize: 'var(--fs-body)' }}>PayPal</b><span className="code">USD</span></div>
          {vm.pp.converted && (<span className="amt" style={{ fontSize: 'var(--fs-stat)', lineHeight: 'normal', textAlign: 'end', fontWeight: '500' }}>{vm.pp.net}</span>)}
          {!vm.pp.converted && (<span className="cap" style={{ textAlign: 'end' }}>لا توجد أسعار تحويل: الأرصدة بعملاتها</span>)}
          <div style={{ borderTop: '1px solid var(--c-head-bg)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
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
