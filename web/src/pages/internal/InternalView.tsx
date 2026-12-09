/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/** العرض منقول من لوحة Internal.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function InternalView({ vm }: { vm: any }) {
  const { number, notes, onNotes, confirm, done, pageErr, amount, amountCls, blocked, cur, currencies, discCls, discText, discount, dstBal, dstId, dstList, dstName, errors, formula, hasErrors, inText, netText, onAmount, onDisc, onDst, onSrc, outText, srcBal, srcId, srcList, srcName } = vm;
  return (
    <div className="pg-internal" style={{ display: 'contents' }}>
<main className="main">
  <nav aria-label="مسار الصفحة" style={{ fontSize: '14px' }} className="sub"><Link to="/transfers" style={{ textDecoration: 'none', fontWeight: '600' }}>الحوالات</Link> <span aria-hidden="true">‹</span> نقل داخلي</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: '32px', lineHeight: '44px', fontWeight: '700' }}>نقل داخلي بين الحسابات</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>من حساب للمكتب إلى حساب آخر للمكتب، بنفس العملة. الاستثناء الوحيد: من PayPal إلى KAST أو nsave يُرسَل دولاراً ويصل USDT</p>
    </div>
    <span className="pill neutral en" style={{ height: '34px', fontSize: '14px', padding: '0 14px' }}>{number}</span>
  </header>

  {done && (<div className="card" role="status" style={{ padding: '14px 18px', background: '#E2F4EC', borderColor: '#BFE5D2', color: '#136A43', fontWeight: '600' }}>{done}</div>)}
  {pageErr && (<div className="card" role="alert" style={{ padding: '14px 18px', background: '#FBE7E5', borderColor: '#F3D3CF', color: '#A3291D', fontWeight: '600' }}>{pageErr}</div>)}
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
    <form className="card" style={{ flex: '999 1 560px', minWidth: '0', padding: '28px', display: 'flex', flexDirection: 'column', gap: '26px' }}>

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 360px' }}>
          <span className="lbl" id="cur-l">العملة</span>
          <div className="cur" role="group" aria-labelledby="cur-l">{currencies.map((c: any, c_i: number) => (<Fragment key={c_i}><button type="button" className={c.cls} onClick={c.pick}>{c.code}</button></Fragment>))}</div>
          <span className="cap" style={{ fontSize: '12px' }}>تظهر في القوائم حسابات هذه العملة فقط</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '0 1 260px' }}>
          <label className="lbl" htmlFor="when">تاريخ ووقت العملية</label>
          <input id="when" className="inp amt" type="datetime-local" value={vm.at} max={vm.atMax} onChange={vm.onAt} style={{ textAlign: 'right' }} />
          <span className="cap" style={{ fontSize: '12px' }}>يُسمح بتاريخ سابق، ولا يُسمح بالمستقبل</span>
        </div>
      </section>

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'stretch' }}>
        <div className="acct2">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><span className="sgn" style={{ background: '#FBE7E5', color: '#A3291D' }} aria-hidden="true">−</span><label className="lbl" htmlFor="src" style={{ fontSize: '17px', fontWeight: '700' }}>من حساب (المصدر)</label></div>
          <select id="src" className="inp" value={srcId} onChange={onSrc}>{srcList.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</select>
          <div className="bal"><span>الرصيد الحالي</span><b className="amt">{srcBal}</b></div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 32px', color: '#4A5A70' }} aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></div>
        <div className="acct2">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><span className="sgn" style={{ background: '#E2F4EC', color: '#136A43' }} aria-hidden="true">+</span><label className="lbl" htmlFor="dst" style={{ fontSize: '17px', fontWeight: '700' }}>إلى حساب (الوجهة)</label></div>
          <select id="dst" className="inp" value={dstId} onChange={onDst}>{dstList.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</select>
          <div className="bal"><span>الرصيد الحالي</span><b className="amt">{dstBal}</b></div>
        </div>
      </section>

      <section style={{ border: '1px solid #E1E6EE', borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', background: '#F8FAFC' }}>
        <h2 style={{ margin: '0', fontSize: '18px', fontWeight: '700' }}>المبلغ</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 200px', minWidth: '0' }}>
            <label className="lbl" htmlFor="amount">المبلغ قبل الخصم</label>
            <div className="money"><input id="amount" className={amountCls} inputMode="decimal" value={amount} onChange={onAmount} placeholder="0.00" /><span>{cur}</span></div>
          </div>
          <span aria-hidden="true" style={{ flex: '0 0 auto', height: '44px', display: 'flex', alignItems: 'center', font: "600 20px 'IBM Plex Mono',monospace", color: '#A3291D' }}>−</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 160px', minWidth: '0' }}>
            <label className="lbl" htmlFor="disc">الخصم</label>
            <div className="money"><input id="disc" className={discCls} inputMode="decimal" value={discount} onChange={onDisc} placeholder="0" /><span>{cur}</span></div>
          </div>
          <span aria-hidden="true" style={{ flex: '0 0 auto', height: '44px', display: 'flex', alignItems: 'center', font: "600 20px 'IBM Plex Mono',monospace", color: '#4A5A70' }}>=</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: '1 1 200px', minWidth: '0' }}>
            <span className="lbl">الواصل للوجهة</span>
            <div style={{ height: '44px', boxSizing: 'border-box', border: '1px solid #CBE9DA', background: '#E2F4EC', borderRadius: '10px', padding: '0 14px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}><b className="amt" style={{ fontSize: '18px', color: '#136A43' }}>{netText}</b></div>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px', fontSize: '12px' }}>
          <span className="cap">الخصم يُقتطع من المبلغ قبل إضافته للوجهة، ولا يُسجَّل كربح للمكتب.{vm.conv && (<> يُرسَل دولاراً ويصل USDT: الدولار الواحد = USDT واحد. لا يدخل في «صندوق USDT».</>)}</span>
          <span className="amt sub">{formula}</span>
        </div>
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label className="lbl" htmlFor="notes">ملاحظات العملية <span className="cap" style={{ fontWeight: '400' }}>(اختياري)</span></label>
        <textarea id="notes" className="inp" style={{ height: '84px', padding: '10px 14px', resize: 'vertical' }} placeholder="أي تفاصيل خاصة بعملية النقل" value={notes} onChange={onNotes}></textarea>
      </div>

      {vm.limitWarns.length > 0 && (<div role="status" style={{ background: '#FFFCF3', border: '1px solid #F2D9A6', color: '#7A5200', borderRadius: '12px', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '14px' }}>{vm.limitWarns.map((w: string, w_i: number) => (<span key={w_i}>{w}</span>))}</div>)}
      {hasErrors && (<>
        <div role="alert" style={{ background: '#FBE7E5', color: '#A3291D', borderRadius: '12px', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '14px' }}>
          <b style={{ fontWeight: '600' }}>لا يمكن تنفيذ النقل:</b>
          {errors.map((e: any, e_i: number) => (<Fragment key={e_i}><span>• {e.t}</span></Fragment>))}
        </div>
      </>)}
    </form>

    <aside className="card" style={{ flex: '1 1 320px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <h2 style={{ margin: '0 0 6px', fontSize: '22px', lineHeight: '32px', fontWeight: '700' }}>ملخص العملية</h2>
      <div className="srow"><span className="sub">العملة</span><b className="amt">{cur}{vm.conv && (<> ← {vm.dCur}</>)}</b></div>
      <div className="srow"><span className="sub">حساب المصدر</span><b>{srcName}</b></div>
      <div className="srow"><span className="sub">يُخصم من المصدر</span><b className="amt" style={{ color: '#A3291D' }}>{outText}</b></div>
      <div className="srow"><span className="sub">حساب الوجهة</span><b>{dstName}</b></div>
      <div className="srow"><span className="sub">قيمة الخصم</span><b className="amt" style={{ color: '#7A5200' }}>{discText}</b></div>
      <div className="srow"><span style={{ fontWeight: '600' }}>يصل فعلياً إلى الوجهة</span><b className="amt" style={{ color: '#136A43', fontSize: '18px' }}>{inText}</b></div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '14px' }}>
        <button className="btn pri" type="button" style={{ width: '100%', minHeight: '48px', fontSize: '15px' }} disabled={blocked} onClick={confirm}>تأكيد النقل</button>
        <Link className="btn" to="/transfers" style={{ width: '100%' }}>إلغاء</Link>
      </div>
    </aside>
  </div>
</main>

    </div>
  );
}
