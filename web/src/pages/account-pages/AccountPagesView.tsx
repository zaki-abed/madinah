/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { LimitsCard } from './limitsCard';
import { CurrencyPicker, StatementSection } from './statement';
import { AuditSection, CardsSection, CurrenciesSection, DataEditButton, DataEditForm, DeleteSection, DocsSection, NotesSection, PropsCard, SavedNote } from './accountTab';

/** العرض منقول من لوحة BankAccounts.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function AccountPagesView({ vm }: { vm: any }) {
  const { title, tabsLabel, pageErr, isEmpty, emptyText, hasAccounts, accGroups, copyAll, copyAllTxt, fields, lc, stPill, stTxt, xTabs, xt_acc, xt_st, supLim, t, st } = vm;
  return (
    <div className="pg-accpages" style={{ display: 'contents' }}>
<main className="main">
  {/* مسار الصفحة (طلب 09/12/2026): رجوع إلى «الحسابات والخزائن»، ثم الصفحة، ثم الحساب المفتوح */}
  <nav aria-label="مسار الصفحة" style={{ fontSize: 'var(--fs-body)' }} className="sub"><Link to="/accounts" style={{ textDecoration: 'none', fontWeight: '500' }}>الحسابات والخزائن</Link> <span aria-hidden="true">‹</span> {title}{vm.crumb && (<> <span aria-hidden="true">‹</span> {vm.crumb}</>)}</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>{title}</h1>
    </div>
  </header>

  {pageErr && (<div className="flash" role="alert" style={{ background: 'var(--c-badge-bad-bg)', color: 'var(--c-out)' }}>{pageErr}</div>)}

  {isEmpty && (
  <div className="card" style={{ padding: '28px', textAlign: 'center' }}>
    <p className="sub" style={{ margin: '0 0 12px' }}>{emptyText}</p>
    <Link className="btn pri" to="/accounts/new" style={{ textDecoration: 'none' }}>إضافة حساب</Link>
  </div>
  )}

  {hasAccounts && (<>
  <div className="xa-accs" role="tablist" aria-label={tabsLabel}>
    {accGroups.map((g: any, g_i: number) => (<Fragment key={g_i}><div className="xa-ag"><span className="xa-agl">{g.name}</span><div className="xa-chips">{g.items.map((a: any, a_i: number) => (<Fragment key={a_i}><button type="button" role="tab" className={a.cls} aria-selected={a.sel} onClick={a.go}>{a.label}{a.off && (<><span className={a.offPill}>{a.offTxt}</span></>)}</button></Fragment>))}</div></div></Fragment>))}
  </div>

  <div className="xa-tabrow">
    <div className="xa-tabs" role="tablist" aria-label="أقسام الحساب">{xTabs.map((t: any, t_i: number) => (<Fragment key={t_i}><button type="button" role="tab" className={t.cls} aria-selected={t.sel} onMouseDown={(e) => e.preventDefault()} onClick={t.go}>{t.label}</button></Fragment>))}</div>
    {xt_st && (<CurrencyPicker s={st} />)}
  </div>

{xt_st && (<StatementSection s={st} />)}

{xt_acc && (<>
<SavedNote t={t} />
{/* تبويب «الحساب» في عمودين مرتّبين (طلب 09/12/2026): البيانات والوثائق والملاحظات في عمود، والخصائص والحدود والبطاقات والعملات في عمود. ثم السجل والحذف بعرض الصفحة */}
<div className="acc2">
 <div className="acol">
 <div className="card sp" aria-label="بيانات الحساب">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h3>بيانات الحساب</h3><span className={stPill}>{stTxt}</span></div>
   {t.dView && (<div style={{ display: 'flex', gap: '2px' }}><button type="button" className="cl2" onClick={copyAll}>{copyAllTxt}</button><DataEditButton t={t} /></div>)}</div>
  {t.dView && fields.map((f: any, f_i: number) => (<Fragment key={f_i}><div className="sr">
   <span className="cap" style={{ flex: 'none', width: '150px', fontSize: 'var(--fs-body)' }}>{f.label}</span>
   <b className="sv">{f.val}</b>
   {f.share && (<><button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button></>)}
  </div></Fragment>))}
  {t.dEdit && (<DataEditForm t={t} />)}
 </div>
  <DocsSection t={t} />
  <NotesSection t={t} />
 </div>
 <div className="acol">
  <PropsCard t={t} />
  <LimitsCard lc={lc} supports={supLim} />
  <CardsSection t={t} />
  <CurrenciesSection t={t} />
 </div>
</div>
<AuditSection t={t} />
<DeleteSection t={t} />
</>)}

  </>)}
</main>

    </div>
  );
}
