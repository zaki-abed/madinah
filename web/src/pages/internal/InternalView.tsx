/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Internal.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function InternalView({ vm }: { vm: any }) {
  const { number, notes, onNotes, confirm, done, pageErr, amount, amountCls, blocked, cur, currencies, discCls, discText, discount, dstBal, dstId, dstList, dstName, errors, formula, hasErrors, inText, netText, onAmount, onDisc, onDst, onSrc, outText, srcBal, srcId, srcList, srcName } = vm;
  return (
    <div className="pg-internal" style={{ display: 'contents' }}>
<main className="main">
  <nav aria-label="مسار الصفحة" style={{ fontSize: 'var(--fs-body)' }} className="sub"><Link to="/transfers" style={{ textDecoration: 'none', fontWeight: '500' }}>الحوالات</Link> <span aria-hidden="true">‹</span> نقل داخلي</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>نقل داخلي بين الحسابات</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>من حساب للمكتب إلى حساب آخر للمكتب، بنفس العملة. الاستثناء الوحيد: من PayPal إلى KAST أو nsave يُرسَل دولاراً ويصل USDT</p>
    </div>
    <span className="pill neutral en" style={{ height: '34px', fontSize: 'var(--fs-body)', padding: '0 14px' }}>{number}</span>
  </header>

  {done && (<div className="card" role="status" style={{ padding: '14px 18px', background: 'var(--c-badge-ok-bg)', borderColor: '#BFE5D2', color: 'var(--c-in)', fontWeight: '500' }}>{done}</div>)}
  {pageErr && (<div className="card" role="alert" style={{ padding: '14px 18px', background: 'var(--c-badge-bad-bg)', borderColor: '#F3D3CF', color: 'var(--c-out)', fontWeight: '500' }}>{pageErr}</div>)}
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
    <form className="card" style={{ flex: '999 1 560px', minWidth: '0', padding: '28px', display: 'flex', flexDirection: 'column', gap: '26px' }}>

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 360px' }}>
          <span className="lbl" id="cur-l">العملة</span>
          <div className="cur" role="group" aria-labelledby="cur-l">{currencies.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.pick}>{c.code}</button></Fragment>))}</div>
          <span className="cap" style={{ fontSize: 'var(--fs-help)' }}>تظهر في القوائم حسابات هذه العملة فقط</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '0 1 260px' }}>
          <label className="lbl" htmlFor="when">تاريخ ووقت العملية</label>
          <input id="when" className="inp amt" type="datetime-local" value={vm.at} max={vm.atMax} onChange={vm.onAt} style={{ textAlign: 'right' }} />
          <span className="cap" style={{ fontSize: 'var(--fs-help)' }}>يُسمح بتاريخ سابق، ولا يُسمح بالمستقبل</span>
        </div>
      </section>

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'stretch' }}>
        <div className="acct2">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><span className="sgn" style={{ background: 'var(--c-badge-bad-bg)', color: 'var(--c-out)' }} aria-hidden="true">−</span><label className="lbl" htmlFor="src" style={{ fontSize: 'var(--fs-section)', fontWeight: '600' }}>من حساب (المصدر)</label></div>
          <select id="src" className="inp" value={srcId} onChange={onSrc}>{srcList.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</select>
          <div className="bal"><span>الرصيد الحالي</span><b className="amt"><Cur>{srcBal}</Cur></b></div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 32px', color: 'var(--c-text-2-gray)' }} aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></div>
        <div className="acct2">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><span className="sgn" style={{ background: 'var(--c-badge-ok-bg)', color: 'var(--c-in)' }} aria-hidden="true">+</span><label className="lbl" htmlFor="dst" style={{ fontSize: 'var(--fs-section)', fontWeight: '600' }}>إلى حساب (الوجهة)</label></div>
          <select id="dst" className="inp" value={dstId} onChange={onDst}>{dstList.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</select>
          <div className="bal"><span>الرصيد الحالي</span><b className="amt"><Cur>{dstBal}</Cur></b></div>
        </div>
      </section>

      <section style={{ border: '1px solid var(--c-line)', borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', background: 'var(--c-page)' }}>
        <h2 style={{ margin: '0', fontSize: 'var(--fs-section)', fontWeight: '600' }}>المبلغ</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 200px', minWidth: '0' }}>
            <label className="lbl" htmlFor="amount">المبلغ قبل الخصم</label>
            <div className="money"><input id="amount" className={amountCls} inputMode="decimal" value={amount} onChange={onAmount} placeholder="0.00" /><span>{cur}</span></div>
          </div>
          <span aria-hidden="true" style={{ flex: '0 0 auto', height: '44px', display: 'flex', alignItems: 'center', font: "500 20px var(--ds-f-num)", color: 'var(--c-out)' }}>−</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 160px', minWidth: '0' }}>
            <label className="lbl" htmlFor="disc">الخصم</label>
            <div className="money"><input id="disc" className={discCls} inputMode="decimal" value={discount} onChange={onDisc} placeholder="0" /><span>{cur}</span></div>
          </div>
          <span aria-hidden="true" style={{ flex: '0 0 auto', height: '44px', display: 'flex', alignItems: 'center', font: "500 20px var(--ds-f-num)", color: 'var(--c-text-2-gray)' }}>=</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 200px', minWidth: '0' }}>
            <span className="lbl">الواصل للوجهة</span>
            <div style={{ height: '44px', boxSizing: 'border-box', border: '1px solid #CBE9DA', background: 'var(--c-badge-ok-bg)', borderRadius: '10px', padding: '0 14px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}><b className="amt" style={{ fontSize: 'var(--fs-section)', color: 'var(--c-in)' }}><Cur>{netText}</Cur></b></div>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px', fontSize: 'var(--fs-help)' }}>
          <span className="cap">الخصم يُقتطع من المبلغ قبل إضافته للوجهة، ولا يُسجَّل كربح للمكتب.{vm.conv && (<> يُرسَل دولاراً ويصل USDT: الدولار الواحد = USDT واحد. لا يدخل في «صندوق USDT».</>)}</span>
          <span className="amt sub">{formula}</span>
        </div>
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label className="lbl" htmlFor="notes">ملاحظات العملية <span className="cap" style={{ fontWeight: '400' }}>(اختياري)</span></label>
        <textarea id="notes" className="inp" style={{ height: '84px', padding: '10px 14px', resize: 'vertical' }} placeholder="أي تفاصيل خاصة بعملية النقل" value={notes} onChange={onNotes}></textarea>
      </div>

      {vm.limitWarns.length > 0 && (<div role="status" style={{ background: '#FFFCF3', border: '1px solid #F2D9A6', color: 'var(--c-warn)', borderRadius: '12px', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: 'var(--fs-body)' }}>{vm.limitWarns.map((w: string, w_i: number) => (<span key={w_i}>{w}</span>))}</div>)}
      {hasErrors && (<>
        <div role="alert" style={{ background: 'var(--c-badge-bad-bg)', color: 'var(--c-out)', borderRadius: '12px', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: 'var(--fs-body)' }}>
          <b style={{ fontWeight: '500' }}>لا يمكن تنفيذ النقل:</b>
          {errors.map((e: any, e_i: number) => (<Fragment key={e_i}><span>• {e.t}</span></Fragment>))}
        </div>
      </>)}
    </form>

    <aside className="card" style={{ flex: '1 1 320px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <h2 style={{ margin: '0 0 6px', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>ملخص العملية</h2>
      <div className="srow"><span className="sub">العملة</span><b className="amt">{cur}{vm.conv && (<> ← {vm.dCur}</>)}</b></div>
      <div className="srow"><span className="sub">حساب المصدر</span><b>{srcName}</b></div>
      <div className="srow"><span className="sub">يُخصم من المصدر</span><b className="amt" style={{ color: 'var(--c-out)' }}><Cur>{outText}</Cur></b></div>
      <div className="srow"><span className="sub">حساب الوجهة</span><b>{dstName}</b></div>
      <div className="srow"><span className="sub">قيمة الخصم</span><b className="amt" style={{ color: 'var(--c-warn)' }}><Cur>{discText}</Cur></b></div>
      <div className="srow"><span style={{ fontWeight: '500' }}>يصل فعلياً إلى الوجهة</span><b className="amt" style={{ color: 'var(--c-in)', fontSize: 'var(--fs-section)' }}><Cur>{inText}</Cur></b></div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px' }}>
        <button className="btn pri" type="button" style={{ width: '100%', minHeight: '48px', fontSize: 'var(--fs-body)' }} disabled={blocked} onClick={confirm}>تأكيد النقل</button>
        <Link className="btn" to="/transfers" style={{ width: '100%' }}>إلغاء</Link>
      </div>
    </aside>
  </div>
</main>

    </div>
  );
}
