/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Cur } from '../../components/Cur';

/** العرض منقول من لوحة Transfer.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function TransferView({ vm }: { vm: any }) {
  const { fBlur, tBlur, number, at, atMax, onAt, notes, onNotes, save, busy, done, errors, commFmt, convFmt, curList, curMismatch, cust, custDebtCells, debtAfter, debtBefore, debtError, debtFinal, debtFinalCur, debtIsEgp, debtRate, diffFmt, fHint, fHintStyle, fIsWalk, fMatches, fNoMatch, fOffBal, fOffBalStyle, fOffCur, fOffLine, fOffPct, fOffPctNote, fOffSideText, fOnPhone, fOnQ, fOpen, fPhone, fQ, fShow, fTag, fTagCls, fUseWalk, fWalkText, fromAcc, fromAmt, fromAmtFmt, fromAmtHint, fromAmtLbl, fromCur, fromCustomer, fromIsCustomer, fromIsParty, fromOff, fromParty, fromWalk, grossFmt, groups, hasComm, hasDebt, hasDiff, hasRate, isNone, isPart, isRepay, kNormal, kRepay, moves, needRate, netFmt, noComm, noDeliver, noDeliverText, noRate, offAfter, offAfterPill, offAfterSide, offAfterStyle, offBefore, offBoxName, offCurX, offErr, offLines, offNames, offRate, offRateFmt, omBal, omIn, onDebtRate, onFromAcc, onFromAmt, onFromOff, onOffRate, onProfit, onToAcc, onToAmt, onToOff, onTotal, onTotalCur, ouAll, ouBal, ouPart, profit, profitDest, profitError, profitUnit, profitWhy, rFull, rNone, rPart, rateLbl, remainFmt, repAfter, repBefore, repError, setFromCustomer, setFromParty, setFull, setKNormal, setKRepay, setNone, setOmBal, setOmIn, setOuAll, setOuBal, setOuPart, setPart, setToCustomer, setToParty, showDeliver, showFromBal, showKind, showNone, showOffBox, showOffIn, showProfit, showRecv, showRecvQ, showToStrip, showTotal, sumRows, tHint, tHintStyle, tIsWalk, tMatches, tNoMatch, tOffBal, tOffBalStyle, tOffLine, tOffSideText, tOnPhone, tOnQ, tOpen, tPhone, tQ, tShow, tTag, tTagCls, tUseWalk, tWalkText, toAcc, toAmtEd, toAmtFmt, toAmtHint, toAmtRo, toAmtShown, toCur, toCustomer, toIsCustomer, toIsParty, toOff, toParty, total, totalCur, totalFmt } = vm;
  return (
    <div className="pg-transfer" style={{ display: 'contents' }}>
<main className="main">
  <nav aria-label="مسار الصفحة" style={{ fontSize: 'var(--fs-body)' }} className="sub"><Link to="/transfers" style={{ textDecoration: 'none', fontWeight: '500' }}>الحوالات</Link> <span aria-hidden="true">‹</span> حوالة جديدة</nav>
  <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px', justifyContent: 'space-between' }}>
    <div>
      <h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>حوالة جديدة</h1>
      <p className="sub" style={{ margin: '4px 0 0' }}>كل حوالة حركتان مربوطتان برقم واحد: دخول إلى حساب، وخروج من حساب.</p>
    </div>
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="cap">رقم الحوالة</span><span className="en" style={{ fontSize: 'var(--fs-body)', fontWeight: '500', padding: '5px 12px', borderRadius: '8px', background: 'var(--c-head-bg)', color: 'var(--c-text)' }}>{number}</span>
    </div>
  </header>

  <div>
    <form className="card" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end' }}>
        <label className="f" style={{ flex: '0 1 220px' }}>تاريخ ووقت العملية<input type="datetime-local" value={at} max={atMax} onChange={onAt} className="amt" style={{ textAlign: 'right' }} /></label>
      </div>

      <div className="pair">
      <fieldset className="fs in">
        <legend style={{ padding: '0 8px', display: 'flex', alignItems: 'center', gap: '10px' }}><span className="dot" style={{ background: 'var(--c-badge-ok-bg)', color: 'var(--c-in)' }} aria-hidden="true">+</span><span style={{ fontSize: 'var(--fs-section)', fontWeight: '600', color: 'var(--c-in)' }}>استلمنا من</span><span className="hint">أموال دخلت حسابات المكتب</span></legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>الطرف</span><div className="seg" role="group" aria-label="نوع الطرف المستلَم منه"><button type="button" className={fromParty} onClick={setFromParty}>مكتب</button><button type="button" className={fromCustomer} onClick={setFromCustomer}>زبون</button></div></div>
          {fromIsCustomer && (<>
            <div className="f" style={{ flex: '1 1 170px', minWidth: '0', position: 'relative' }} onBlur={fBlur}><span style={{ display: 'flex', alignItems: 'center', gap: '6px', height: '20px' }}>الزبون<span className={fTagCls} style={{ height: '20px', fontSize: 'var(--fs-tiny)', padding: '0 8px' }}>{fTag}</span>{showKind && (<><Link className="olnk" to={vm.custHref} target="_blank" style={{ marginInlineStart: 'auto' }}>ملف الزبون ←</Link></>)}</span>
              <div style={{ position: 'relative' }}><input type="search" value={fQ} onChange={fOnQ} onClick={fOpen} placeholder="الاسم أو رقم الجوال" autoComplete="off" /></div>
              {fShow && (<>
                <div role="listbox" onMouseDown={(e) => e.preventDefault()} style={{ position: 'absolute', top: '100%', insetInline: '0', marginTop: '4px', background: '#fff', border: '1px solid var(--c-field)', borderRadius: '12px', boxShadow: '0 12px 28px rgba(11,22,38,.14)', zIndex: '20', overflow: 'hidden' }}>
                  {fMatches.map((m: any, m_i: number) => (<Fragment key={m_i}><button type="button" role="option" onClick={m.pick} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '10px', padding: '10px 14px', border: '0', borderBottom: '1px solid var(--c-head-bg)', background: '#fff', font: 'inherit', fontSize: 'var(--fs-body)', color: 'var(--c-text)', cursor: 'pointer', textAlign: 'start' }}><b style={{ flex: '1' }}>{m.name}</b><span className="cap en">{m.phone}</span><span className="cap">{m.debt}</span></button></Fragment>))}
                  {fNoMatch && (<><div className="cap" style={{ padding: '10px 14px' }}>لا يوجد زبون مسجّل بهذا الاسم</div></>)}
                  <button type="button" onClick={fUseWalk} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '8px', padding: '10px 14px', border: '0', background: 'var(--c-page)', font: 'inherit', fontSize: 'var(--fs-body)', color: 'var(--c-text-label)', cursor: 'pointer', textAlign: 'start' }}>{fWalkText}</button>
                  <Link to="/clients?add=1" target="_blank" style={{ display: 'block', padding: '10px 14px', fontSize: 'var(--fs-body)', fontWeight: '500', borderTop: '1px solid var(--c-head-bg)' }}>+ إضافة زبون جديد</Link>
                </div>
              </>)}
              <span className="hint" style={fHintStyle}>{fHint}</span>
            </div>
            {fIsWalk && (<><label className="f" style={{ flex: '0 1 150px', minWidth: '0' }}>جوال الزبون العابر<input type="text" className="en" style={{ textAlign: 'left' }} value={fPhone} onChange={fOnPhone} placeholder="اختياري" /><span className="hint">يفيد إذا تكرر التعامل معه</span></label></>)}
          </>)}
          {fromIsParty && (<>
            <label className="f" style={{ flex: '1 1 240px' }}><span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', height: '20px' }}>المكتب<Link className="olnk" to={vm.fromOffHref} target="_blank">كشف المكتب ←</Link></span><select value={fromOff} onChange={onFromOff}>{vm.noOffices && <option value="">لا توجد مكاتب نشطة</option>}{offNames.map((o: any) => (<option key={o.id} value={o.id}>{o.name}</option>))}</select></label>
          </>)}
        </div>

        {fromIsParty && (<>
          <div className="ost"><div className="oc" style={fOffLine}><span className="cap"><i className="dot"></i>رصيده لدينا الآن</span><b className="amt" style={fOffBalStyle}><Cur>{fOffBal}</Cur></b><span className="cap">{fOffSideText}</span></div>{showOffIn && (<><div className="oc" style={{ ['--c' as any]: '#C9D2DE' }}><span className="cap"><i className="dot"></i>العمولة على التحويل</span><b className="amt"><Cur>{fOffPct}</Cur></b><span className="cap">{fOffPctNote}</span></div></>)}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>من أين المبلغ؟</span><div className="seg" role="group" aria-label="مصدر المبلغ"><button type="button" className={omIn} onClick={setOmIn}>حوّل لنا مبلغاً</button><button type="button" className={omBal} onClick={setOmBal}>خصم من رصيده لدينا</button></div></div>
        </>)}

        {fromWalk && (<><div className="hint" style={{ background: 'var(--c-page)', borderRadius: '10px', padding: '10px 12px' }}>الزبون العابر يدفع كامل المبلغ. لتسجيل دين على شخص، أضفه كزبون أولاً.</div></>)}

        {showKind && (<>
          <div className="ost">{custDebtCells.map((d: any, d_i: number) => (<Fragment key={d_i}><div className="oc dc" style={{ ['--c' as any]: 'var(--c-warn)' }}><span className="cap">{d.label} · <span className="en">{d.cur}</span></span><b className="amt"><Cur>{d.amt}</Cur></b></div></Fragment>))}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>نوع العملية</span><div className="seg" role="group" aria-label="نوع العملية"><button type="button" className={kNormal} onClick={setKNormal}>حوالة</button><button type="button" className={kRepay} onClick={setKRepay}>سداد دين</button></div></div>
          {vm.showClass && (<><div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>أي دين يُسدَّد؟</span><div className="seg" role="group" aria-label="أي دين يُسدَّد"><button type="button" className={vm.cTemp} onClick={vm.setCTemp}>الدين المؤقت</button><button type="button" className={vm.cLegacy} onClick={vm.setCLegacy}>الدين القديم</button></div><span className="hint">الدين القديم والمؤقت لا يُجمعان: الدفعة تُخصم من الدين المختار فقط.</span></div></>)}
        </>)}

        {showRecvQ && (<>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>هل استلمنا المبلغ؟</span><div className="seg" role="group" aria-label="حالة الاستلام"><button type="button" className={rFull} onClick={setFull}>استلمنا كامل المبلغ</button><button type="button" className={rPart} onClick={setPart}>استلمنا جزءاً</button><button type="button" className={rNone} onClick={setNone}>لم نستلم شيئاً</button></div></div>
        </>)}

        {showTotal && (<>
          <div className="grid3">
            <label className="f">المبلغ الكلي للحوالة<input type="text" value={total} onChange={onTotal} className="amt" style={{ textAlign: 'left' }} placeholder="0.00" /><span className="hint">ما يجب أن يدفعه الزبون مقابل الحوالة</span></label>
            <div className="f">العملة<input type="text" value={totalCur} readOnly className="en ro" style={{ fontWeight: '500' }} /><span className="hint">عملة ما سلّمناه · تتحدد من حساب التسليم</span></div>
          </div>
        </>)}

        {showNone && (<><div className="note" style={{ background: '#FFFCF3', border: '1px solid #F2D9A6', color: 'var(--c-warn)' }}>لم يدخل أي مبلغ. المبلغ الكلي كله يُسجَّل ديناً على <b>{cust}</b>.</div></>)}
        {showFromBal && (<><div className="note" style={{ background: '#EEF3FA', border: '1px solid #CFDCEC', color: 'var(--c-info)' }}>لا يدخل أي مبلغ لحساباتنا. ما نسلّمه في الأسفل يُخصم من رصيد <b>{vm.fromOffName}</b> لدينا.</div></>)}

        {showRecv && (<>
        <div className="grid3">
          <label className="f">الحساب الذي دخلت عليه<select value={fromAcc} onChange={onFromAcc}><option value="">اختر الحساب</option>{vm.fromGroups.map((g: any, g_i: number) => (<Fragment key={g_i}><optgroup label={g.label}>{g.accs.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</optgroup></Fragment>))}</select><span className="hint">{vm.fromAccHint}</span></label>
          <label className="f">{fromAmtLbl}<input type="text" value={fromAmt} onChange={onFromAmt} className="amt" style={{ textAlign: 'left' }} /><span className="hint">{fromAmtHint}</span></label>
          <label className="f">العملة<input type="text" value={fromCur} readOnly className="en ro" style={{ fontWeight: '500' }} /><span className="hint">تتحدد تلقائياً من الحساب</span></label>
        </div>
        </>)}

        {isPart && (<><div className="calc"><span>المبلغ الكلي <b className="amt"><Cur>{totalFmt}</Cur></b></span><span className="sub">−</span><span>دفع الزبون <b className="amt"><Cur>{fromAmtFmt}</Cur></b></span><span className="sub">=</span><span>الباقي ديناً <b className="amt" style={{ color: 'var(--c-out)' }}>{remainFmt} {totalCur}</b></span></div></>)}

        {showOffIn && (<>
          {hasComm && (<><div className="calc"><span>المحوَّل <b className="amt"><Cur>{grossFmt}</Cur></b></span><span className="sub">−</span><span>العمولة {fOffPct} <b className="amt"><Cur>{commFmt}</Cur></b></span><span className="sub">=</span><span>الصافي للمكتب <b className="amt" style={{ color: 'var(--c-in)' }}>{netFmt} {fromCur}</b></span></div></>)}
          {noComm && (<><div className="calc"><span>المحوَّل <b className="amt"><Cur>{grossFmt}</Cur></b></span><span className="sub">=</span><span>الصافي للمكتب <b className="amt" style={{ color: 'var(--c-in)' }}>{netFmt} {fromCur}</b></span><span className="cap">بدون عمولة · العمولة على التحويل عبر PayPal فقط</span></div></>)}
          {curMismatch && (<>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end' }}>
              <label className="f" style={{ flex: '0 1 260px' }}><span>{vm.inRateLbl}</span><input type="text" value={vm.offInRate} onChange={vm.onOffInRate} className="amt" style={{ textAlign: 'left' }} placeholder="0.00" /><span className="hint">عملة الحساب المستلِم تختلف عن عملة حساب المكتب</span></label>
              {vm.hasInRate ? (<div className="calc" style={{ flex: '1 1 280px' }}><span><b className="amt">{netFmt} {fromCur}</b> ÷ <b className="amt"><Cur>{vm.inRateFmt}</Cur></b></span><span className="sub">=</span><span>يُضاف لرصيد المكتب <b className="amt" style={{ color: 'var(--c-in)' }}>{vm.netOffFmt} {fOffCur}</b></span></div>) : (<div className="calc" style={{ flex: '1 1 280px', color: 'var(--c-text-2-gray)' }}>اكتب سعر الصرف ليُحسب الصافي بعملة المكتب تلقائياً</div>)}
            </div>
          </>)}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>ماذا يريد المكتب بالصافي؟</span><div className="seg" role="group" aria-label="التصرف بالصافي"><button type="button" className={ouAll} onClick={setOuAll}>نسلّمه كاملاً</button><button type="button" className={ouPart} onClick={setOuPart}>نسلّم جزءاً والباقي لرصيده</button><button type="button" className={ouBal} onClick={setOuBal}>كله يُضاف لرصيده</button></div></div>
        </>)}
      </fieldset>



      <div className="pcol">
      <fieldset className="fs out">
        <legend style={{ padding: '0 8px', display: 'flex', alignItems: 'center', gap: '10px' }}><span className="dot" style={{ background: 'var(--c-badge-bad-bg)', color: 'var(--c-out)' }} aria-hidden="true">−</span><span style={{ fontSize: 'var(--fs-section)', fontWeight: '600', color: 'var(--c-out)' }}>سلّمنا إلى</span><span className="hint">أموال خرجت من حسابات المكتب</span></legend>
        {noDeliver && (<><div className="note" style={{ background: 'var(--c-page)', border: '1px dashed var(--c-field)', color: 'var(--c-text-2-gray)' }}>{noDeliverText}</div></>)}
        {showDeliver && (<>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>الطرف</span><div className="seg" role="group" aria-label="نوع الطرف المسلَّم إليه"><button type="button" className={toParty} onClick={setToParty}>مكتب</button><button type="button" className={toCustomer} onClick={setToCustomer}>زبون</button></div></div>
          {toIsCustomer && (<>
            <div className="f" style={{ flex: '1 1 170px', minWidth: '0', position: 'relative' }} onBlur={tBlur}><span style={{ display: 'flex', alignItems: 'center', gap: '6px', height: '20px' }}>الزبون<span className={tTagCls} style={{ height: '20px', fontSize: 'var(--fs-tiny)', padding: '0 8px' }}>{tTag}</span></span>
              <div style={{ position: 'relative' }}><input type="search" value={tQ} onChange={tOnQ} onClick={tOpen} placeholder="الاسم أو رقم الجوال" autoComplete="off" /></div>
              {tShow && (<>
                <div role="listbox" onMouseDown={(e) => e.preventDefault()} style={{ position: 'absolute', top: '100%', insetInline: '0', marginTop: '4px', background: '#fff', border: '1px solid var(--c-field)', borderRadius: '12px', boxShadow: '0 12px 28px rgba(11,22,38,.14)', zIndex: '20', overflow: 'hidden' }}>
                  {tMatches.map((m: any, m_i: number) => (<Fragment key={m_i}><button type="button" role="option" onClick={m.pick} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '10px', padding: '10px 14px', border: '0', borderBottom: '1px solid var(--c-head-bg)', background: '#fff', font: 'inherit', fontSize: 'var(--fs-body)', color: 'var(--c-text)', cursor: 'pointer', textAlign: 'start' }}><b style={{ flex: '1' }}>{m.name}</b><span className="cap en">{m.phone}</span><span className="cap">{m.debt}</span></button></Fragment>))}
                  {tNoMatch && (<><div className="cap" style={{ padding: '10px 14px' }}>لا يوجد زبون مسجّل بهذا الاسم</div></>)}
                  <button type="button" onClick={tUseWalk} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '8px', padding: '10px 14px', border: '0', background: 'var(--c-page)', font: 'inherit', fontSize: 'var(--fs-body)', color: 'var(--c-text-label)', cursor: 'pointer', textAlign: 'start' }}>{tWalkText}</button>
                  <Link to="/clients?add=1" target="_blank" style={{ display: 'block', padding: '10px 14px', fontSize: 'var(--fs-body)', fontWeight: '500', borderTop: '1px solid var(--c-head-bg)' }}>+ إضافة زبون جديد</Link>
                </div>
              </>)}
              <span className="hint" style={tHintStyle}>{tHint}</span>
            </div>
            {tIsWalk && (<><label className="f" style={{ flex: '0 1 150px', minWidth: '0' }}>جوال الزبون العابر<input type="text" className="en" style={{ textAlign: 'left' }} value={tPhone} onChange={tOnPhone} placeholder="اختياري" /><span className="hint">يفيد إذا تكرر التعامل معه</span></label></>)}
          </>)}
          {toIsParty && (<>
            <label className="f" style={{ flex: '1 1 240px' }}><span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', height: '20px' }}>المكتب<Link className="olnk" to={vm.toOffHref} target="_blank">كشف المكتب ←</Link></span><select value={toOff} onChange={onToOff}>{vm.noOffices && <option value="">لا توجد مكاتب نشطة</option>}{offNames.map((o: any) => (<option key={o.id} value={o.id}>{o.name}</option>))}</select></label>
          </>)}
        </div>
        {showToStrip && (<><div className="ost"><div className="oc" style={tOffLine}><span className="cap"><i className="dot"></i>رصيده لدينا الآن</span><b className="amt" style={tOffBalStyle}><Cur>{tOffBal}</Cur></b><span className="cap">{tOffSideText}</span></div><div className="oc" style={{ ['--c' as any]: '#C9D2DE' }}><span className="cap"><i className="dot"></i>العمولة</span><b style={{ fontSize: 'var(--fs-body)', lineHeight: '30px' }}>بدون عمولة</b><span className="cap">ما نسلّمه يُنقص رصيده لدينا</span></div></div></>)}
        <div className="grid3">
          <label className="f">الحساب الذي خرجت منه<select value={toAcc} onChange={onToAcc}><option value="">اختر الحساب</option>{groups.map((g: any, g_i: number) => (<Fragment key={g_i}><optgroup label={g.label}>{g.accs.map((a: any, a_i: number) => (<Fragment key={a_i}><option value={a.id}>{a.name}</option></Fragment>))}</optgroup></Fragment>))}</select><span className="hint">كل الحسابات، مجمّعة حسب العملة</span></label>
          {toAmtRo && (<><div className="f">المبلغ المسلَّم<input type="text" value={toAmtShown} readOnly className="amt ro" style={{ textAlign: 'left' }} /><span className="hint">{toAmtHint}</span></div></>)}
          {toAmtEd && (<><label className="f">المبلغ المسلَّم<input type="text" value={toAmtShown} onChange={onToAmt} className="amt" style={{ textAlign: 'left' }} /><span className="hint">{toAmtHint}</span></label></>)}
          <label className="f">العملة<input type="text" value={toCur} readOnly className="en ro" style={{ fontWeight: '500' }} /><span className="hint">تتحدد تلقائياً من الحساب</span></label>
        </div>
        {needRate && (<>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end' }}>
            <label className="f" style={{ flex: '0 1 260px' }}><span>{rateLbl}</span><input type="text" value={offRate} onChange={onOffRate} className="amt" style={{ textAlign: 'left' }} placeholder="0.00" /></label>
            {hasRate && (<><div className="calc" style={{ flex: '1 1 280px' }}><span><b className="amt">{toAmtFmt} {toCur}</b> ÷ <b className="amt"><Cur>{offRateFmt}</Cur></b></span><span className="sub">=</span><span>يُحسب على المكتب <b className="amt" style={{ color: 'var(--c-out)' }}>{convFmt} {offCurX}</b></span></div></>)}{noRate && (<><div className="calc" style={{ flex: '1 1 280px', color: 'var(--c-text-2-gray)' }}>اكتب سعر الصرف ليُحسب المبلغ بعملة المكتب تلقائياً</div></>)}
          </div>
        </>)}
        </>)}
      </fieldset>
      <div className="sbs"><div className="rb" style={{ ['--c' as any]: '#C9D2DE' }}>
        <h2 className="rbh">ملخص الحوالة</h2>
        {sumRows.map((r: any, r_i: number) => (<Fragment key={r_i}><div className="row srow"><span className="sub">{r.k}</span><span className="sv"><b className="amt" style={r.s}><Cur>{r.v}</Cur></b>{r.hasSide && (<><span className={r.sidePill}>{r.side}</span></>)}</span></div></Fragment>))}
      </div>
      <div className="rb" style={{ ['--c' as any]: '#C9D2DE' }}>
        <h2 className="rbh">الحركات التي ستُنشأ</h2>
        {moves.map((m: any, m_i: number) => (<Fragment key={m_i}><div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}><span className="dot" style={m.dot} aria-hidden="true">{m.sym}</span><div style={{ flex: '1', fontSize: 'var(--fs-body)' }}><b style={{ fontWeight: '500' }}>{m.t}</b> · {m.where}<div className="amt cap" style={{ fontSize: 'var(--fs-body)', textAlign: 'end' }}>{m.amt}</div></div></div></Fragment>))}
      </div></div>
      </div>
      </div>

      <div className="res">
      {showOffBox && (<>
      <section className="rb" style={{ ['--c' as any]: '#6E86A8' }} aria-labelledby="off-t">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <h2 id="off-t" className="rbh">رصيد {offBoxName}</h2>
          <Link to={vm.offBoxHref} target="_blank" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>كشف المكتب ←</Link>
        </div>
        {offLines.map((l: any, l_i: number) => (<Fragment key={l_i}><div className="row" style={{ padding: '4px 0', fontSize: 'var(--fs-body)' }}><span className="sub">{l.k}</span><b className="amt" style={l.s}><Cur>{l.v}</Cur></b></div></Fragment>))}
        <div className="row" style={{ borderTop: '1px solid var(--c-head-bg)', paddingTop: '10px' }}><span style={{ fontWeight: '500' }}>رصيده بعد الحوالة</span><span><b className="amt"><Cur>{offBefore}</Cur></b> ← <b className="amt" style={offAfterStyle}><Cur>{offAfter}</Cur></b> <span className={offAfterPill}>{offAfterSide}</span></span></div>
        {offErr && (<><div className="err" role="alert">{offErr}</div></>)}
        <span className="hint">تظهر الحوالة تلقائياً في كشف المكتب بنفس الرقم {number}.</span>
      </section>
      </>)}

      {hasDebt && (<>
      <section className="rb" style={{ ['--c' as any]: '#E0A12B' }} aria-labelledby="debt-t">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <h2 id="debt-t" className="rbh">دين على الزبون</h2>
          <Link to={vm.custHref} target="_blank" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>ملف {cust} ←</Link>
        </div>
        {debtIsEgp && (<>
          <label className="f" style={{ maxWidth: '320px' }}>سعر الصرف (جنيه لكل 1 دولار)<input type="text" value={debtRate} onChange={onDebtRate} className="amt" style={{ textAlign: 'left' }} /><span className="hint">الدين بالجنيه يُسجَّل بالدولار</span></label>
        </>)}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', fontSize: 'var(--fs-body)' }}><span>يُسجَّل على <b>{cust}</b> دين</span><b className="amt" style={{ fontSize: 'var(--fs-section)', color: 'var(--c-out)' }}><Cur>{debtFinal}</Cur></b></div>
        <div className="row" style={{ fontSize: 'var(--fs-body)' }}><span className="sub">دينه الحالي بـ {debtFinalCur}</span><span><b className="amt"><Cur>{debtBefore}</Cur></b> ← <b className="amt"><Cur>{debtAfter}</Cur></b></span></div>
        {debtError && (<><div className="err" role="alert">{debtError}</div></>)}
        <span className="hint">بعد الحفظ تظهر الحوالة في ملف الزبون كحركة «أخذ» بنفس رقم الحوالة {number}.</span>
      </section>
      </>)}

      {isRepay && (<>
      <section className="rb" style={{ ['--c' as any]: '#16B8A6' }} aria-labelledby="rep-t">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <h2 id="rep-t" className="rbh">سداد {vm.clsName}</h2>
          <Link to={vm.custHref} target="_blank" style={{ fontSize: 'var(--fs-body)', fontWeight: '500' }}>ملف {cust} ←</Link>
        </div>
        <div className="row" style={{ fontSize: 'var(--fs-body)' }}><span>{vm.clsName} على {cust} بـ {fromCur}</span><span><b className="amt"><Cur>{repBefore}</Cur></b> ← <b className="amt"><Cur>{repAfter}</Cur></b></span></div>
        {repError && (<><div className="err" role="alert">{repError}</div></>)}
        <span className="hint">التسديد بنفس عملة الدين. تظهر الدفعة في ملف الزبون وفي سجل الحوالات بشارة «سداد دين».</span>
      </section>
      </>)}

      {showProfit && (<>
      <section className="rb" style={{ ['--c' as any]: '#16B8A6' }} aria-labelledby="pr-t">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <h2 id="pr-t" className="rbh">الربح <span className="hint" style={{ fontWeight: '500' }}>اختياري</span></h2>
          <span className="cap">للمعلومة · خارج رأس المال والخزائن</span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end' }}>
          <label className="f" style={{ flex: '0 1 240px' }}>قيمة الربح<span style={{ position: 'relative' }}><input type="text" value={profit} onChange={onProfit} className="amt" style={{ textAlign: 'left', paddingRight: '64px' }} placeholder="0.00" /><span style={{ position: 'absolute', right: '14px', top: '50%', transform: 'translateY(-50%)', fontFamily: 'var(--ds-f-num)', fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text-2-gray)' }}>{profitUnit}</span></span></label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '6px' }}><span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-text)' }}>يُسجَّل في: {profitDest}</span><span className="hint">{profitWhy}</span></div>
        </div>
        {hasDiff && (<><span className="hint">للمساعدة: الفرق بين المستلم والمسلَّم <b className="amt">{diffFmt} USDT</b></span></>)}
        {profitError && (<><div className="err" role="alert">{profitError}</div></>)}
      </section>
      </>)}

      
      </div>

      {done && (<div className="note" role="status" style={{ background: 'var(--c-badge-ok-bg)', border: '1px solid #BFE5D2', color: 'var(--c-in)', fontWeight: '500' }}>{done}</div>)}
      {vm.limitWarns.length > 0 && (<div className="note" role="status" style={{ background: '#FFFCF3', border: '1px solid #F2D9A6', color: 'var(--c-warn)' }}>{vm.limitWarns.map((w: string, w_i: number) => (<div key={w_i}>{w}</div>))}</div>)}
      {errors.length > 0 && (<div className="err" role="alert">{errors.map((e: string, e_i: number) => (<div key={e_i}>{e}</div>))}</div>)}
      <label className="f">ملاحظات<textarea placeholder="أي ملاحظة عن الحوالة" value={notes} onChange={onNotes}></textarea></label>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'flex-end', borderTop: '1px solid var(--c-head-bg)', paddingTop: '20px' }}>
        <Link className="btn" to="/transfers">إلغاء</Link>
        <button type="button" className="btn pri" onClick={save} disabled={busy}>حفظ الحوالة</button>
      </div>
    </form>


  </div>
</main>

    </div>
  );
}
