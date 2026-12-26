/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { LimitsCard } from '../account-pages/limitsCard';
import { CurrencyPicker, StatementSection } from '../account-pages/statement';
import { AuditSection, CurrenciesSection, DataEditButton, DataEditForm, DeleteSection, DocsSection, NotesSection, PropsCard, SavedNote } from '../account-pages/accountTab';

/** العرض منقول من لوحة CardsLinks.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function CardsView({ vm }: { vm: any }) {
  const { cancelEdit, copyAll, copyAllTxt, depFields, depHas, editName, editOpts, fields, isEdit, items, map, noCards, rcvCopy, rcvCopyTxt, rcvFields, rcvHas, rcvM, saveEdit, stPill, stTxt, xTabs, t, xt_cards, xt_acc } = vm;
  return (
    <div className="pg-cards" style={{ display: 'contents' }}>
<main className="main">
  {/* مسار الصفحة (طلب 09/12/2026): رجوع إلى «الحسابات والخزائن»، ثم الصفحة، ثم الحساب المفتوح */}
  <nav aria-label="مسار الصفحة" style={{ fontSize: 'var(--fs-body)' }} className="sub"><Link to="/accounts" style={{ textDecoration: 'none', fontWeight: '500' }}>الحسابات والخزائن</Link> <span aria-hidden="true">‹</span> البطاقات والربط{vm.crumb && (<> <span aria-hidden="true">‹</span> {vm.crumb}</>)}</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>البطاقات والربط</h1>
      <p className="cap" role="note" style={{ margin: '4px 0 0', fontSize: 'var(--fs-body)' }}>أرصدة تطبيقات البطاقات وحركاتها للمتابعة فقط، ولا تدخل في خزنة الدولار ولا خزنة USDT ولا أي خزنة أخرى.</p>
    </div>
  </header>
  {(vm.pageErr || vm.st.err) && (<div className="err" role="alert">{vm.pageErr || vm.st.err}</div>)}
  {vm.hasFlash && (<div className="flash" role="status">{vm.flash}</div>)}
  {vm.noAccounts && (<div className="card xa-empty" style={{ padding: '28px 22px' }}>لا توجد حسابات تطبيقات بطاقات بعد. تُضاف حسابات KAST و nsave من «إضافة حساب» في «الحسابات والخزائن».</div>)}
  {vm.ready && (<>

  <div className="xa-accs" role="tablist" aria-label="الحسابات">
    {vm.accGroups.map((g: any) => (<div className="xa-ag" key={g.name}><span className="xa-agl en">{g.name}</span><div className="xa-chips">{g.items.map((a: any, a_i: number) => (<button type="button" role="tab" key={a_i} className={a.cls} aria-selected={a.sel} onClick={a.go}>{a.label}{a.off && (<span className={a.offPill}>{a.offTxt}</span>)}</button>))}</div></div>))}
  </div>

  <div className="xa-tabrow">
    <div className="xa-tabs" role="tablist" aria-label="أقسام الحساب">{xTabs.map((t: any, t_i: number) => (<Fragment key={t_i}><button type="button" role="tab" className={t.cls} aria-selected={t.sel} onClick={t.go}>{t.label}</button></Fragment>))}</div>
    {vm.xt_st && (<CurrencyPicker s={vm.st} />)}
  </div>

{vm.xt_st && (<StatementSection s={vm.st} />)}

{xt_acc && (<>
<SavedNote t={t} />
{/* تبويب «الحساب» في عمودين مرتّبين (طلب 09/12/2026): البيانات والوثائق والملاحظات في عمود، والخصائص والحدود والبطاقات والعملات في عمود. ثم السجل والحذف بعرض الصفحة */}
<div className="acc2">
 <div className="acol">
 <div className="card sp" aria-label="بيانات الحساب">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h3>بيانات الحساب</h3><span className={stPill}>{stTxt}</span></div>{t.dView && (<div style={{ display: 'flex', gap: '2px' }}><button type="button" className="cl2" onClick={copyAll}>{copyAllTxt}</button><DataEditButton t={t} /></div>)}</div>
  {t.dEdit && (<DataEditForm t={t} />)}
  {t.dView && fields.map((f: any, f_i: number) => (<Fragment key={f_i}><div className="sr">
   <span className="cap" style={{ flex: 'none', width: '150px', fontSize: 'var(--fs-body)' }}>{f.label}</span>
   <b className={f.vcls}>{f.val}</b>
   {f.share && (<><button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button></>)}
  </div></Fragment>))}
  {/* تفاصيل استلام الدولار وعناوين الإيداع: تظهر فقط إذا فيها بيانات، كقسمين داخل الكارد نفسه */}
  {t.dView && rcvHas && (<>
   <div className="sp-sub"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h4>تفاصيل استلام الدولار</h4>{rcvM.map((m: any, m_i: number) => (<span className="pill info en" key={m_i}>{m}</span>))}</div><button type="button" className="cl2" onClick={rcvCopy}>{rcvCopyTxt}</button></div>
   {rcvFields.map((f: any, f_i: number) => (<div className="sr" key={f_i}>
    <span className="cap" style={{ flex: 'none', width: '150px', fontSize: 'var(--fs-body)' }}>{f.label}</span>
    <b className={f.vcls}>{f.val}</b>
    <button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button>
   </div>))}
  </>)}
  {t.dView && depHas && (<>
   <div className="sp-sub"><h4>عناوين الإيداع</h4></div>
   {depFields.map((f: any, f_i: number) => (<div className="sr" key={f_i}>
    <span className="cap" style={{ flex: 'none', width: '150px', fontSize: 'var(--fs-body)' }}>{f.label}</span>
    <b className={f.vcls}>{f.val}</b>
    <button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button>
   </div>))}
  </>)}
 </div>
  <DocsSection t={t} />
  <NotesSection t={t} />
 </div>
 <div className="acol">
  <PropsCard t={t} />
  <LimitsCard lc={vm.lc} supports={vm.supLim} />
  <CurrenciesSection t={t} />
 </div>
</div>
<AuditSection t={t} />
<DeleteSection t={t} />
</>)}

{xt_cards && (<>
  <section className="card" style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '12px' }} aria-label="البطاقات">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>البطاقات</h2><span className="cap" style={{ flex: '1' }}>آخر 4 أرقام فقط · لا يُحفظ رقم البطاقة الكامل ولا CVV</span><button type="button" className="btn pri mb" onClick={vm.addCard}>إضافة بطاقة</button></div>
    {noCards && (<><div className="xa-empty">لا توجد بطاقات لهذا الحساب</div></>)}
    {items.map((c: any, c_i: number) => (<Fragment key={c_i}><div className={c.cls}>
      <div className="cnum"><span className="cico">{c.brand}</span><span style={{ display: 'flex', flexDirection: 'column' }}><b style={{ fontSize: 'var(--fs-body)' }}>بطاقة <span className="amt">{c.title}</span></b><span className="cap">{c.meta}</span></span></div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span className="cap" style={{ fontWeight: '500' }}>مربوطة مع</span><div className="lks">{c.links.map((l: any, l_i: number) => (<Fragment key={l_i}><span className="lk2">{l.n}</span></Fragment>))}{c.none && (<><span className="cap">غير مربوطة بأي حساب</span></>)}</div></div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}><span className={c.pill}>{c.state}</span><button type="button" className="btn mb" onClick={c.edit}>تعديل الربط</button><button type="button" className="btn mb" onClick={c.editCard}>تعديل البطاقة</button></div>
    </div></Fragment>))}
  </section>
</>)}


  </>)}
  {vm.ready && xt_cards && map.length > 0 && (
  <section className="card" style={{ overflow: 'hidden' }} aria-label="الربط مع PayPal">
    <div style={{ padding: '18px 22px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>الربط مع PayPal</h2><span className="cap">بطاقات هذا الحساب وحساب استلامه · الربط مع حسابات PayPal فقط</span></div>
    <div style={{ overflowX: 'auto' }}><table className="mtab">
      <thead><tr><th>الحساب</th><th>البطاقة / حساب الاستلام</th><th>مربوطة مع</th><th>الحالة</th><th><span className="vh">إجراء</span></th></tr></thead>
      <tbody>{map.map((m: any, m_i: number) => (<Fragment key={m_i}><tr><td><b>{m.acc}</b></td><td><span className="amt">{m.item}</span><div className="cap">{m.kind}</div></td><td><div className="lks">{m.links.map((l: any, l_i: number) => (<Fragment key={l_i}><span className="lk2">{l.n}</span></Fragment>))}{m.none && (<><span className="cap">غير مربوط</span></>)}</div></td><td><span className={m.pill}>{m.state}</span></td><td style={{ textAlign: 'left' }}><button type="button" className="btn mb" onClick={m.edit}>تعديل الربط</button></td></tr></Fragment>))}</tbody>
    </table></div>
  </section>
  )}
</main>
{isEdit && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="تعديل الربط">
 <div className="md">
  <div><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>تعديل الربط</h2><span className="cap">{editName}</span><div className="cap">الربط مع حسابات PayPal فقط</div></div>
  {editOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><label className="chk"><input type="checkbox" checked={o.on} onChange={o.toggle} /><span>{o.n}</span></label></Fragment>))}
  {vm.noPaypal && (<div className="cap">لا توجد حسابات PayPal بعد. تُضاف من «إضافة حساب».</div>)}
  {vm.hasErr && (<div className="err" role="alert">{vm.err}</div>)}
  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={cancelEdit}>تراجع</button><button type="button" className="btn pri" onClick={saveEdit} disabled={vm.saving}>حفظ</button></div>
 </div>
</div>
</>)}
{vm.isCard && (
<div className="ov" role="dialog" aria-modal="true" aria-label={vm.cardTitle}>
 <div className="md" style={{ width: 'min(520px,92vw)' }}>
  <div><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>{vm.cardTitle}</h2><span className="cap">{vm.cardFor}</span><div className="cap">آخر 4 أرقام فقط · لا يُحفظ رقم البطاقة الكامل ولا CVV</div></div>
  <div className="g2">
   <label className="f">نوع البطاقة<select value={vm.m.kind} onChange={vm.mKind}><option value="افتراضية">افتراضية</option><option value="فعلية">فعلية</option></select></label>
   <label className="f">الشبكة<select value={vm.m.network} onChange={vm.mNet} className="en"><option value="Visa">Visa</option><option value="Mastercard">Mastercard</option></select></label>
   <label className="f" style={{ gridColumn: '1 / -1' }}>الاسم المكتوب على البطاقة<input type="text" className="en" style={{ textAlign: 'left' }} value={vm.m.holder} onChange={vm.mHolder} placeholder="ZAKI ALMADINA" /></label>
   <label className="f">آخر 4 أرقام<input type="text" inputMode="numeric" maxLength={4} className="amt" style={{ textAlign: 'left' }} value={vm.m.last4} onChange={vm.mLast} placeholder="0000" /></label>
   <label className="f">تاريخ الانتهاء<input type="text" className="amt" style={{ textAlign: 'left' }} value={vm.m.expiry} onChange={vm.mExp} placeholder="MM/YY" /></label>
   <label className="f">الحالة<select value={vm.m.state} onChange={vm.mState}><option value="فعّالة">فعّالة</option><option value="مجمّدة">مجمّدة</option><option value="ملغاة">ملغاة</option></select></label>
  </div>
  {!vm.cardNew && (<div className="cap">البطاقة لا تُحذف من النظام. إذا أُلغيت تُجعل حالتها «ملغاة» وتبقى في السجل.</div>)}
  {vm.hasErr && (<div className="err" role="alert">{vm.err}</div>)}
  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={vm.closeCard}>تراجع</button><button type="button" className="btn pri" onClick={vm.saveCard} disabled={vm.saving}>حفظ</button></div>
 </div>
</div>
)}
    </div>
  );
}
