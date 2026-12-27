/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { DateCell } from '../../components/DateCell';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Expenses.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function ExpensesView({ vm }: { vm: any }) {
  const { acc, accOpts, addCat, cDesc, cErr, cId, cReason, cancelEd, catBlocks, catChips, catErr, closeAdd, closeCancel, closeCats, countText, edVal, empty, f, fAccOpts, fBal, fCatChips, fCurLbl, fErr, fHasBal, fIsBonus, fPrevAcc, fPrevAfter, fPrevAmt, fPreview, fTypeOpts, isAdd, isCancel, isCats, month, monthOpts, newCat, onAcc, onAmt, onBen, onDate, onEd, onFAcc, onMonth, onNewCat, onNote, onQ, onReason, onType, openAdd, openCats, q, rows, saveAdd, saveCancel, saveEd, showCancelled, sumAll, sumCards, team, today, toggleCancelled } = vm;
  return (
    <div className="pg-exp" style={{ display: 'contents' }}>
<main className="main">
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>المصاريف</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>مصاريف المكتب: البيت، والمصاريف التشغيلية، والمكافآت. كل مصروف يُخصم من حساب، ويظهر في كشفه.</p>
    </div>
    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
      <button className="btn" type="button" onClick={openCats}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h6"/></svg>إدارة البنود</button>
      <button className="btn acc" type="button" onClick={openAdd}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>إضافة مصروف</button>
    </div>
  </header>
  {vm.pageErr && (<div className="err" role="alert">{vm.pageErr}</div>)}

  <section className="card sts" aria-label="ملخص مصاريف الفترة">
    {sumCards.map((s: any) => (<Fragment key={s.key}>
      <div className="st" style={s.style}><span className="cap"><i className="dot"></i>{s.name} · {s.period}</span>
        <div className="tot">{s.tot.map((x: any, x_i: number) => (<Fragment key={x_i}><b className="amt" style={{ color: 'var(--c-out)' }}><Cur>{`−${x}`}</Cur></b></Fragment>))}{s.none && (<><b className="amt nil">—</b></>)}</div>
        <span className="cap">{s.count}</span>
      </div>
    </Fragment>))}
  </section>

  <section className="card" style={{ overflow: 'hidden' }} aria-label="سجل المصاريف">
    <div className="tb">
      <label className="tb-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span className="vh">بحث</span><input type="search" value={q} onChange={onQ} placeholder="رقم المصروف، النوع، الملاحظة" /></label>
      <label className="tsel"><span>الشهر</span><select value={month} onChange={onMonth}>{monthOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.v}>{o.label}</option></Fragment>))}</select></label>
      <label className="tsel"><span>الحساب</span><select value={acc} onChange={onAcc}><option value="">الكل</option>{accOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.id}>{o.name}</option></Fragment>))}</select></label>
    </div>
    <div className="tb">
      <div className="xa-seg" role="group" aria-label="البند">{catChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}</button></Fragment>))}</div>
      <label className="tsel" style={{ cursor: 'pointer' }}><input type="checkbox" checked={showCancelled} onChange={toggleCancelled} style={{ width: '16px', height: '16px', accentColor: 'var(--c-brand)' }} />إظهار الملغاة</label>
      <button className="tb-b" type="button" disabled title="قريباً" style={{ marginInlineStart: 'auto' }}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>تصدير Excel</button>
    </div>
    <div style={{ overflow: 'auto', maxHeight: '600px' }}>
      <table className="tbl bd">
        <thead><tr><th>الرقم</th><th>التاريخ</th><th>البند · النوع</th><th>المستفيد</th><th>الحساب</th><th className="n">المبلغ</th><th>ملاحظة</th><th>المنفّذ</th><th><span className="vh">إجراءات</span></th></tr></thead>
        <tbody>
          {rows.map((r: any) => (<Fragment key={r.key}>
            <tr className={r.rowCls}>
              <td><span className="en" style={{ fontWeight: '500' }}>{r.id}</span>{r.cancelled && (<><div style={{ marginTop: '4px' }}><span className="tp cn">ملغى</span></div><div className="cxr">{r.reason}</div></>)}</td>
              <td><DateCell date={r.date} /></td>
              <td><span className={r.catCls}>{r.cat}</span><div style={{ marginTop: '4px', fontWeight: '500' }}>{r.type}</div></td>
              <td>{r.ben}</td>
              <td>{r.acc}</td>
              <td className="n"><span className="amt so">{r.amt}</span></td>
              <td style={{ whiteSpace: 'normal', maxWidth: '220px' }} className="sub">{r.note}</td>
              <td className="sub">{r.by}</td>
              <td><div className="acts">{r.active && (<><button className="ib" type="button" onClick={r.cancel} aria-label="إلغاء المصروف" title="إلغاء مع سبب"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/></svg></button></>)}</div></td>
            </tr>
          </Fragment>))}
        </tbody>
      </table>
      {empty && (<><div className="sub" style={{ padding: '28px', textAlign: 'center' }}>لا توجد مصاريف مطابقة للفلتر</div></>)}
    </div>
    <div className="tfoot">
      <span className="cap" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>{countText}</span>
      <div className="sumr"><span className="cap" style={{ fontWeight: '500' }}>المجموع</span>{sumAll.map((x: any, x_i: number) => (<Fragment key={x_i}><span className="amt so">−{x}</span></Fragment>))}</div>
    </div>
  </section>

{isAdd && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="إضافة مصروف"><div className="modal" style={{ maxWidth: '600px' }}>
  <div className="mh"><div><h2 style={{ margin: '0' }}>إضافة مصروف</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>يُخصم المبلغ من الحساب المختار، ولا يُعدَّل بعد الحفظ.</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeAdd}>×</button></div>
  <div className="f"><label>البند</label><div className="xa-seg" role="group" aria-label="البند" style={{ alignSelf: 'flex-start' }}>{fCatChips.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} aria-pressed={c.pressed} onClick={c.go}>{c.label}</button></Fragment>))}</div></div>
  <div className="g2">
    <div className="f"><label htmlFor="ex-type">النوع</label><select id="ex-type" value={f.type} onChange={onType}><option value="">اختر النوع</option>{fTypeOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.id}>{o.name}</option></Fragment>))}</select></div>
    <div className="f"><label htmlFor="ex-date">التاريخ</label><input id="ex-date" type="date" className="amt" value={f.date} max={today} onChange={onDate} /></div>
  </div>
  {fIsBonus && (<>
    <div className="f"><label htmlFor="ex-ben">المستفيد</label><select id="ex-ben" value={f.ben} onChange={onBen}><option value="">اختر من فريق العمل</option>{team.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.id}>{o.name}</option></Fragment>))}</select><span className="hint">من «فريق العمل». يظهر هذا الحقل لبند «المكافآت» فقط.</span></div>
  </>)}
  <div className="g2">
    <div className="f"><label htmlFor="ex-acc">الحساب</label><select id="ex-acc" value={f.acc} onChange={onFAcc}><option value="">اختر الحساب والعملة</option>{fAccOpts.map((o: any, o_i: number) => (<Fragment key={o_i}><option value={o.id}>{o.label}</option></Fragment>))}</select>{fHasBal && (<><span className="hint">الرصيد المتاح: <b className="amt"><Cur>{fBal}</Cur></b></span></>)}</div>
    <div className="f"><label htmlFor="ex-amt">المبلغ {fCurLbl}</label><input id="ex-amt" className="amt" inputMode="decimal" value={f.amount} onChange={onAmt} placeholder="0.00" style={{ textAlign: 'left' }} /></div>
  </div>
  <div className="f"><label htmlFor="ex-note">ملاحظة (اختياري)</label><textarea id="ex-note" value={f.note} onChange={onNote} placeholder="مثال: فاتورة كهرباء شهر 11"></textarea></div>
  {fPreview && (<><div className="note">سيُخصم <b className="amt"><Cur>{fPrevAmt}</Cur></b> من <b>{fPrevAcc}</b>، ويصبح الرصيد <b className="amt"><Cur>{fPrevAfter}</Cur></b>.</div></>)}
  {fErr && (<><div className="err" role="alert">{fErr}</div></>)}
  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeAdd}>تراجع</button><button className="btn acc" type="button" onClick={saveAdd} disabled={vm.saving}>حفظ المصروف</button></div>
</div></div>
</>)}

{isCats && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="إدارة البنود والأنواع"><div className="modal" style={{ maxWidth: '680px' }}>
  <div className="mh"><div><h2 style={{ margin: '0' }}>إدارة البنود والأنواع</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>تعديل الاسم يظهر في كل المصاريف السابقة. ما عليه مصاريف لا يُحذف بل يُوقَف (يختفي من «إضافة مصروف» ويبقى في السجل)، وما لا مصاريف عليه يُحذف.</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeCats}>×</button></div>
  {catBlocks.map((b: any) => (<Fragment key={b.key}>
    <div className="cb">
      <div className="cb-h">
        {b.editing && (<><div className="ed"><input value={edVal} onChange={onEd} aria-label="اسم البند" /><button className="btn sm pri" type="button" onClick={saveEd}>حفظ</button><button className="btn sm" type="button" onClick={cancelEd}>تراجع</button></div></>)}
        {b.notEditing && (<><b style={{ fontSize: 'var(--fs-body)' }}>{b.name}</b><span className={b.pill}>{b.state}</span><span className="cap">{b.uses}</span>
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: '2px' }}><button className="tb-b" type="button" onClick={b.edit}>تعديل الاسم</button><button className={b.toggleCls} type="button" onClick={b.toggle}>{b.toggleLbl}</button></div></>)}
      </div>
      <div className="cb-t">
        {b.types.map((t: any) => (<Fragment key={t.key}>{t.editing && (<><span className="ed"><input value={edVal} onChange={onEd} aria-label="اسم النوع" /><button className="btn sm pri" type="button" onClick={saveEd}>حفظ</button><button className="btn sm" type="button" onClick={cancelEd}>تراجع</button></span></>)}{t.notEditing && (<><span className={t.cls}>{t.name}<span className="cap amt">{t.n}</span><button type="button" className="tx" onClick={t.edit} aria-label="تعديل اسم النوع" title="تعديل الاسم">✎</button><button type="button" className={t.actCls} onClick={t.act} aria-label={t.actLbl} title={t.actLbl}>{t.actIcon}</button></span></>)}</Fragment>))}
      </div>
      <div className="cb-add"><input value={b.draft} onChange={b.onDraft} placeholder="نوع جديد" /><button className="btn sm" type="button" onClick={b.add}>+ إضافة نوع</button></div>
    </div>
  </Fragment>))}
  <div className="cb-add" style={{ paddingTop: '4px' }}><input value={newCat} onChange={onNewCat} placeholder="اسم بند جديد" /><button className="btn sm" type="button" onClick={addCat}>+ إضافة بند</button></div>
  {catErr && (<><div className="err" role="alert">{catErr}</div></>)}
  <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn pri" type="button" onClick={closeCats}>تم</button></div>
</div></div>
</>)}

{isCancel && (<>
<div className="ov" role="dialog" aria-modal="true" aria-label="إلغاء مصروف"><div className="modal">
  <div className="mh"><div><h2 style={{ margin: '0' }}>إلغاء {cId}</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>{cDesc}</p></div><button className="x" type="button" aria-label="إغلاق" onClick={closeCancel}>×</button></div>
  <div className="note">لا يُحذف المصروف، بل يبقى في السجل بحالة «ملغى»، ويعود المبلغ إلى رصيد الحساب.</div>
  <div className="f"><label htmlFor="ex-cr">سبب الإلغاء (إلزامي)</label><textarea id="ex-cr" value={cReason} onChange={onReason} placeholder="مثال: سُجّل مرتين بالخطأ"></textarea></div>
  {cErr && (<><div className="err" role="alert">{cErr}</div></>)}
  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={closeCancel}>تراجع</button><button className="btn" type="button" style={{ background: 'var(--c-out)', borderColor: 'var(--c-out)', color: '#fff' }} onClick={saveCancel} disabled={vm.saving}>تأكيد الإلغاء</button></div>
</div></div>
</>)}
</main>

    </div>
  );
}
