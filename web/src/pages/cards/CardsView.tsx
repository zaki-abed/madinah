/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { LimitsCard } from '../account-pages/limitsCard';
import { StatementSection } from '../account-pages/statement';
import { AuditSection, CurrenciesSection, DataEditButton, DataEditForm, DeleteSection, DocsSection, NotesSection, PropsCard, SavedNote } from '../account-pages/accountTab';

/** العرض منقول من لوحة CardsLinks.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function CardsView({ vm }: { vm: any }) {
  const { accts, cancelEdit, copyAll, copyAllTxt, depFields, depHas, depNone, editName, editOpts, fields, isEdit, items, map, noCards, rcvCopy, rcvCopyTxt, rcvFields, rcvHas, rcvM, rcvNone, saveEdit, stPill, stTxt, xTabs, t, xt_cards, xt_acc } = vm;
  return (
    <div className="pg-cards" style={{ display: 'contents' }}>
<main className="main">
  {/* مسار الصفحة (طلب 09/12/2026): رجوع إلى «الحسابات والخزائن»، ثم الصفحة، ثم الحساب المفتوح */}
  <nav aria-label="مسار الصفحة" style={{ fontSize: '14px' }} className="sub"><Link to="/accounts" style={{ textDecoration: 'none', fontWeight: '600' }}>الحسابات والخزائن</Link> <span aria-hidden="true">‹</span> البطاقات والربط{vm.crumb && (<> <span aria-hidden="true">‹</span> {vm.crumb}</>)}</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: '32px', lineHeight: '44px', fontWeight: '700' }}>البطاقات والربط</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>KAST وnsave · بيانات كل حساب وبطاقاته وتفاصيل استلام الدولار، وربطها مع حسابات PayPal</p>
    </div>
  </header>
  <div className="bsnote trk" role="note">أرصدة تطبيقات البطاقات وحركاتها للمتابعة فقط، ولا تدخل في خزنة الدولار ولا خزنة USDT ولا أي خزنة أخرى.</div>
  {(vm.pageErr || vm.st.err) && (<div className="err" role="alert">{vm.pageErr || vm.st.err}</div>)}
  {vm.hasFlash && (<div className="flash" role="status">{vm.flash}</div>)}
  {vm.noAccounts && (<div className="card xa-empty" style={{ padding: '28px 22px' }}>لا توجد حسابات تطبيقات بطاقات بعد. تُضاف حسابات KAST و nsave من «إضافة حساب» في «الحسابات والخزائن».</div>)}
  {vm.ready && (<>

  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }} role="tablist" aria-label="الحسابات">
    {accts.map((a: any, a_i: number) => (<Fragment key={a_i}><button type="button" role="tab" className={a.cls} aria-selected={a.sel} onClick={a.go}><span style={a.iniStyle}>{a.ini}</span><span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}><b style={{ fontSize: '14px', lineHeight: '20px' }}>{a.name}</b><span className="cap">{a.meta}</span></span></button></Fragment>))}
  </div>

  <div className="xa-tabs" role="tablist" aria-label="أقسام الحساب">{xTabs.map((t: any, t_i: number) => (<Fragment key={t_i}><button type="button" role="tab" className={t.cls} aria-selected={t.sel} onClick={t.go}>{t.label}</button></Fragment>))}</div>

{vm.xt_st && (<StatementSection s={vm.st} />)}

{xt_acc && (<>
<SavedNote t={t} />
<section className="sg">
 <div className="card sp" aria-label="بيانات الحساب">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h3>بيانات الحساب</h3><span className={stPill}>{stTxt}</span></div>{t.dView && (<div style={{ display: 'flex', gap: '2px' }}><button type="button" className="cl2" onClick={copyAll}>{copyAllTxt}</button><DataEditButton t={t} /></div>)}</div>
  {t.dEdit && (<DataEditForm t={t} />)}
  {t.dView && fields.map((f: any, f_i: number) => (<Fragment key={f_i}><div className="sr">
   <span className="cap" style={{ flex: 'none', width: '150px', fontSize: '13px' }}>{f.label}</span>
   <b className={f.vcls}>{f.val}</b>
   {f.share && (<><button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button></>)}
  </div></Fragment>))}
 </div>
 <div className="card sp" aria-label="تفاصيل استلام الدولار">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h3>تفاصيل استلام الدولار</h3>{rcvM.map((m: any, m_i: number) => (<Fragment key={m_i}><span className="pill info en">{m}</span></Fragment>))}</div>{rcvHas && (<><button type="button" className="cl2" onClick={rcvCopy}>{rcvCopyTxt}</button></>)}</div>
  {rcvNone && (<><div className="cap" style={{ padding: '12px 0', borderTop: '1px solid #EDF1F5' }}>لا توجد تفاصيل استلام دولار لهذا الحساب</div></>)}
  {rcvHas && (<>{rcvFields.map((f: any, f_i: number) => (<Fragment key={f_i}><div className="sr">
   <span className="cap" style={{ flex: 'none', width: '150px', fontSize: '13px' }}>{f.label}</span>
   <b className={f.vcls}>{f.val}</b>
   <button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button>
  </div></Fragment>))}</>)}
 </div>
 <div className="card sp" aria-label="عناوين الإيداع">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}><h3>عناوين الإيداع</h3></div></div>
  {depNone && (<><div className="cap" style={{ padding: '12px 0', borderTop: '1px solid #EDF1F5' }}>لا توجد عناوين إيداع لهذا الحساب</div></>)}
  {depHas && (<>{depFields.map((f: any, f_i: number) => (<Fragment key={f_i}><div className="sr">
   <span className="cap" style={{ flex: 'none', width: '150px', fontSize: '13px' }}>{f.label}</span>
   <b className={f.vcls}>{f.val}</b>
   <button type="button" className="cl2" onClick={f.copy} aria-label={f.aria}>{f.btn}</button>
  </div></Fragment>))}</>)}
 </div>
</section>
</>)}

{xt_cards && (<>
  <section className="card" style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '12px' }} aria-label="البطاقات">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}><h2 style={{ margin: '0', fontSize: '18px', lineHeight: '28px', fontWeight: '700' }}>البطاقات</h2><span className="cap" style={{ flex: '1' }}>آخر 4 أرقام فقط · لا يُحفظ رقم البطاقة الكامل ولا CVV</span><button type="button" className="btn pri mb" onClick={vm.addCard}>إضافة بطاقة</button></div>
    {noCards && (<><div className="xa-empty">لا توجد بطاقات لهذا الحساب</div></>)}
    {items.map((c: any, c_i: number) => (<Fragment key={c_i}><div className={c.cls}>
      <div className="cnum"><span className="cico">{c.brand}</span><span style={{ display: 'flex', flexDirection: 'column' }}><b className="amt" style={{ fontSize: '15px' }}>{c.title}</b><span className="cap">{c.meta}</span></span></div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span className="cap" style={{ fontWeight: '600' }}>مربوطة مع</span><div className="lks">{c.links.map((l: any, l_i: number) => (<Fragment key={l_i}><span className="lk2">{l.n}</span></Fragment>))}{c.none && (<><span className="cap">غير مربوطة بأي حساب</span></>)}</div></div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}><span className={c.pill}>{c.state}</span><button type="button" className="btn mb" onClick={c.edit}>تعديل الربط</button><button type="button" className="btn mb" onClick={c.editCard}>تعديل البطاقة</button></div>
    </div></Fragment>))}
  </section>
</>)}

{xt_acc && (<>
  <div className="sg"><PropsCard t={t} /><LimitsCard lc={vm.lc} supports={vm.supLim} /></div>
  <div className="xa-row">
    <DocsSection t={t} />
    <NotesSection t={t} />
  </div>
  <CurrenciesSection t={t} />
  <AuditSection t={t} />
  <DeleteSection t={t} />
</>)}

  </>)}
  {vm.ready && (
  <section className="card" style={{ overflow: 'hidden' }} aria-label="الربط مع PayPal">
    <div style={{ padding: '18px 22px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}><h2 style={{ margin: '0', fontSize: '18px', lineHeight: '28px', fontWeight: '700' }}>الربط مع PayPal</h2><span className="cap">كل بطاقة وكل حساب استلام دولار في KAST وnsave يظهر هنا تلقائياً · الربط مع حسابات PayPal فقط</span></div>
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
  <div><h2 style={{ margin: '0', fontSize: '20px', lineHeight: '30px', fontWeight: '700' }}>تعديل الربط</h2><span className="cap">{editName}</span><div className="cap">الربط مع حسابات PayPal فقط</div></div>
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
  <div><h2 style={{ margin: '0', fontSize: '20px', lineHeight: '30px', fontWeight: '700' }}>{vm.cardTitle}</h2><span className="cap">{vm.cardFor}</span><div className="cap">آخر 4 أرقام فقط · لا يُحفظ رقم البطاقة الكامل ولا CVV</div></div>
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
