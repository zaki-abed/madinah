/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Customers.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function DebtsView({ vm }: { vm: any }) {
  const { ageChips, countText, curChips, debtors, lateCls, lateText, noRows, onQ, pageErr, q, rows, showPaid, togglePaid, totals } = vm;
  return (
    <div className="pg-debts" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
 <div><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>الديون</h1><p className="sub" style={{ margin: '4px 0 0' }}>الزبائن الذين عليهم ديون للمكتب، ورصيد كل زبون بكل عملة</p></div>
 
</header>

{pageErr && (<div className="err" role="alert">{pageErr}</div>)}

<section className="card sts" aria-label="مجموع الديون لنا">
 <div className="st" style={{ ['--c' as any]: 'var(--c-brand)' }}><span className="cap"><i className="dot"></i>الزبائن المدينون</span><b className="amt"><Cur>{debtors}</Cur></b><span className={lateCls}>{lateText}</span></div>
 {totals.map((t: any, t_i: number) => (<Fragment key={t_i}><div className="st" style={{ ['--c' as any]: 'var(--c-out)' }}><span className="cap"><i className="dot"></i>لنا عند الزبائن · <span className="en">{t.cur}</span></span><b className="amt"><Cur>{t.amt}</Cur></b><span className="cap">{t.name} · {t.people}</span></div></Fragment>))}
</section>
<p className="cap" style={{ margin: '-12px 0 0', fontSize: 'var(--fs-body)' }}>تسديد دفعات الديون يتم من صفحة <Link to="/transfers" style={{ fontWeight: '500', textDecoration: 'none' }}>الحوالات</Link>، باختيار «سداد دين» في نموذج الحوالة، وإضافة زبون جديد تتم من صفحة <Link to="/clients" style={{ fontWeight: '500', textDecoration: 'none' }}>الزبائن</Link>.</p>

<section className="card" style={{ overflow: 'hidden' }} aria-label="قائمة الزبائن">
 <div className="tb">
  <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={onQ} placeholder="الاسم أو الجوال" /></label>
  <div className="tb-g"><span className="cap" style={{ fontWeight: '500' }}>العملة</span><div className="xa-seg" role="group" aria-label="العملة">{curChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}</button></Fragment>))}</div></div>
  <div className="tb-g"><span className="cap" style={{ fontWeight: '500' }}>عمر الدين</span><div className="xa-seg" role="group" aria-label="عمر الدين">{ageChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}</button></Fragment>))}</div></div>
  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)', cursor: 'pointer', marginInlineStart: 'auto' }}><input type="checkbox" checked={showPaid} onChange={togglePaid} style={{ width: '16px', height: '16px', accentColor: 'var(--c-brand)' }} />إظهار المسدَّدين</label>
  <button className="tb-b" type="button" disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير Excel</button>
 </div>
 <div style={{ overflowX: 'auto' }}><table className="tbl bd">
  <thead><tr><th>الزبون</th><th>الجوال / واتساب</th><th>مجال العمل</th><th>الرصيد بكل عملة</th><th>أقدم دين</th><th>آخر حركة</th><th><span className="vh">إجراءات</span></th></tr></thead>
  <tbody>{rows.map((r: any) => (<Fragment key={r.id}><tr>
   <td><Link to={r.to} className="nm">{r.name}</Link>{r.stopped && (<> <span className="pill neutral">موقوف</span></>)}<div className="cap">{r.addr}</div></td>
   <td><span className="en">{r.phone}</span></td>
   <td>{r.work}</td>
   <td><div className="bals">{r.bals.map((b: any, b_i: number) => (<Fragment key={b_i}><span className="bal"><b className="amt"><Cur>{b.amt}</Cur></b><span className="en">{b.cur}</span></span></Fragment>))}{r.paid && (<><span className="tp ok">مسدَّد بالكامل</span></>)}</div></td>
   <td><span className={r.ageCls}><i className="dot"></i>{r.age}</span></td>
   <td><span className="amt">{r.last}</span><div className="cap">{r.lastWhat}</div></td>
   <td><Link to={r.to} className="open">فتح الملف ←</Link></td>
  </tr></Fragment>))}</tbody></table></div>
 {noRows && (<><div className="sub" style={{ padding: '20px', textAlign: 'center' }}>لا يوجد زبائن مطابقون</div></>)}
 <div className="cap" style={{ padding: '12px 20px', fontSize: 'var(--fs-body)' }}>{countText}</div>
</section>

</main>

    </div>
  );
}
