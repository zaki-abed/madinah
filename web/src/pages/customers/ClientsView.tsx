/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';
import { Avatar } from '../../components/Avatar';

/** العرض منقول من لوحة Clients.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function ClientsView({ vm }: { vm: any }) {
  const { countText, dialog, flash, noRows, onQ, openAdd, pageErr, q, rows, stats, views } = vm;
  return (
    <div className="pg-clients" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
 <div><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>الزبائن</h1><p className="sub" style={{ margin: '4px 0 0' }}>كل زبائن المكتب وبياناتهم، ومنها يُفتح ملف كل زبون</p></div>
 <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}><button className="btn acc" type="button" onClick={openAdd}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>إضافة زبون</button></div>
</header>
{flash && (<div className="flash" role="status">{flash}</div>)}
{pageErr && (<div className="err" role="alert">{pageErr}</div>)}

<section className="card sts" aria-label="ملخص الزبائن">
 {stats.map((t: any, t_i: number) => (<Fragment key={t_i}><button type="button" className="st" style={t.css} onClick={t.go}><span className="cap"><i className="dot"></i>{t.label}</span><b className="amt"><Cur>{t.n}</Cur></b><span className="cap">{t.sub}</span></button></Fragment>))}
</section>

<section className="card" style={{ overflow: 'hidden' }} aria-label="قائمة الزبائن">
 <div className="tb">
  <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={onQ} placeholder="ابحث بالاسم أو رقم الجوال أو السكن" /></label>
  <div className="xa-seg" role="group" aria-label="حالة الدين">{views.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}<span className="tb-n">{c.n}</span></button></Fragment>))}</div>
  <span style={{ marginInlineStart: 'auto' }}></span><button className="tb-b" type="button" disabled title="قريباً"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير Excel</button>
 </div>
 <div style={{ overflowX: 'auto' }}><table className="tbl bd">
  <thead><tr><th>الزبون</th><th>الجوال / واتساب</th><th>السكن</th><th>مجال العمل</th><th>الدين</th><th>آخر حركة</th><th><span className="vh">إجراءات</span></th></tr></thead>
  <tbody>{rows.map((r: any, r_i: number) => (<Fragment key={r.id}><tr>
   <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}><Avatar name={r.name} /><Link to={r.to} className="nm">{r.name}</Link></span>{r.stopped && (<> <span className="pill neutral">موقوف</span></>)}</td>
   <td><span className="en">{r.phone}</span></td>
   <td>{r.addr}</td>
   <td>{r.work}</td>
   <td><span className={r.debtCls}><i className="dot"></i>{r.debt}</span>{r.hasCurs && (<> <span className="en cur">{r.curs}</span></>)}</td>
   <td><span className="amt">{r.last}</span><div className="cap">{r.lastWhat}</div></td>
   <td><Link to={r.to} className="open">فتح الملف ←</Link></td>
  </tr></Fragment>))}</tbody></table></div>
 {noRows && (<><div className="sub" style={{ padding: '20px', textAlign: 'center' }}>لا يوجد زبائن مطابقون</div></>)}
 <div className="cap" style={{ padding: '12px 20px', fontSize: 'var(--fs-body)' }}>{countText} · الأرصدة والتفاصيل في صفحة <Link to="/debts" style={{ fontWeight: '500', textDecoration: 'none' }}>الديون</Link></div>
</section>

{dialog}
</main>

    </div>
  );
}
