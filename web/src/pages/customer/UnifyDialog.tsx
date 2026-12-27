import { useState } from 'react';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import { errorMessage } from '../accounts/data';
import { CURRENCY_NAMES, type Customer } from '../customers/shared';
import { Cur } from '../../components/Cur';

// نافذة «توحيد الديون بالدولار» (لوحة Customer.dc.html): رصيد كل عملة مختارة يتحول كله إلى الدولار بسعره،
// ودين الدولار يصير «المجموع المتفق عليه». الحساب هنا للمعاينة، والتسجيل والتحقق في الخادم والقاعدة.

const UNIFY_CURRENCIES = ['ILS', 'JOD', 'EUR'];
const AMOUNT = /^\d{1,14}(\.\d{1,4})?$/;
const m2 = (value: string) => formatAmount(value);
const clean = (raw: string) => raw.replace(/[,\s]/g, '');
const num = (raw: string) => (AMOUNT.test(clean(raw)) ? Number(clean(raw)) : 0);

export function UnifyDialog({ customer, onClose, onSaved }: { customer: Customer; onClose: () => void; onSaved: (number: string, agreed: string) => Promise<void> }) {
  const debt = (currency: string) => customer.debts.find((d) => d.currency === currency)?.amount ?? '0';
  const curs = UNIFY_CURRENCIES.filter((c) => /[1-9]/.test(debt(c)));
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [rates, setRates] = useState<Record<string, string>>({});
  const [agreedText, setAgreedText] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const usdNow = debt('USD');
  const parts = curs.filter((c) => on[c] !== false);
  // معاينة فقط: التحويل بالسعر المكتوب، بتقريب سنتين
  const usdOf = (c: string) => (num(rates[c] ?? '') > 0 ? (Number(debt(c)) / num(rates[c] ?? '')).toFixed(2) : '0');
  const calcTotal = sumAmounts([usdNow, ...parts.map(usdOf)]);
  const allRated = parts.length > 0 && parts.every((c) => num(rates[c] ?? '') > 0);
  // يبدأ بالمبلغ المحسوب بالضبط بلا تقريب، ويُعدَّل إلى الرقم المتفق عليه. يبقى فارغاً حتى تُكتب الأسعار.
  const suggested = allRated ? m2(calcTotal) : '';
  const agreed = agreedText ?? suggested;
  const agreedNum = num(agreed);
  const diff = agreedNum - Number(calcTotal);
  const showDiff = allRated && agreedNum > 0;
  const uResult = parts.length
    ? `رصيد ${parts.join(' و ')} يصبح صفراً، ودين الدولار يصبح ${agreedNum > 0 ? m2(agreedNum.toFixed(2)) : '—'} USD`
    : 'اختر عملة واحدة على الأقل';

  async function save() {
    if (saving) return;
    if (!parts.length) return setErr('اختر عملة واحدة على الأقل.');
    if (!allRated) return setErr('أدخل سعر صرف صحيح لكل عملة مختارة.');
    if (!AMOUNT.test(clean(agreed))) return setErr('أدخل المجموع المتفق عليه مع الزبون.');
    if (agreedNum <= Number(usdNow)) return setErr('المجموع المتفق عليه يجب أن يكون أكبر من دين الدولار الحالي.');
    setSaving(true);
    try {
      const result = await api<{ number: string; agreed: string }>('POST', `/api/customers/${customer.id}/unify`, {
        currencies: parts.map((c) => ({ currency: c, rate: clean(rates[c] ?? '') })),
        agreed: clean(agreed),
      });
      await onSaved(result.number, result.agreed);
    } catch (caught) {
      setErr(errorMessage(caught));
      setSaving(false);
    }
  }

  return (
<div className="ov" role="dialog" aria-modal="true" aria-label="توحيد الديون بالدولار"><div className="modal" style={{ maxWidth: '640px' }}>
 <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>توحيد الديون بالدولار</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>تحويل ديون العملات الأخرى إلى دين واحد بالدولار</p></div><button className="x" type="button" aria-label="إغلاق" onClick={onClose}>×</button></div>
 <div className="row note"><span>دين الدولار الحالي</span><b className="amt">{m2(usdNow)} USD</b></div>
 <div>
  <div className="urow cap" style={{ fontWeight: '500', paddingTop: '0' }}><span></span><span>العملة والرصيد</span><span>1 USD =</span><span style={{ textAlign: 'end' }}>بالدولار</span></div>
  {curs.map((c) => {
    const included = on[c] !== false;
    return (
  <div className="urow" key={c}>
   <input type="checkbox" checked={included} onChange={() => { setOn({ ...on, [c]: !included }); setAgreedText(null); setErr(''); }} aria-label={`تضمين ${CURRENCY_NAMES[c]}`} style={{ width: '20px', height: '20px', accentColor: 'var(--c-brand)' }} />
   <span><b className="amt">{m2(debt(c))} {c}</b> <span className="cap">{CURRENCY_NAMES[c]}</span></span>
   <input type="text" inputMode="decimal" value={rates[c] ?? ''} onChange={(e) => { setRates({ ...rates, [c]: e.target.value }); setAgreedText(null); setErr(''); }} aria-label={`سعر الصرف: ${c} لكل 1 دولار`} placeholder="0.00" disabled={!included} />
   <b className="amt" style={{ textAlign: 'end' }}><Cur>{included && num(rates[c] ?? '') > 0 ? m2(usdOf(c)) : '—'}</Cur></b>
  </div>
    );
  })}
 </div>
 <div className="row"><span>المجموع المحسوب</span><b className="amt">{allRated ? m2(calcTotal) : '—'} USD</b></div>
 <label className="f"><label>المجموع المتفق عليه مع الزبون (USD)</label><input type="text" inputMode="decimal" className="amt" style={{ textAlign: 'left', fontSize: 'var(--fs-section)', fontWeight: '500' }} value={agreed} onChange={(e) => { setAgreedText(e.target.value); setErr(''); }} placeholder="0.00" /><span className="hint">يمكن تقريبه حسب الاتفاق</span></label>
 <div className="row note" style={{ fontSize: 'var(--fs-body)' }}><span style={{ fontWeight: '500' }}>فرق التوحيد</span><b className="amt" style={{ fontSize: 'var(--fs-section)', ...(!showDiff || Math.abs(diff) < 0.005 ? {} : { color: diff > 0 ? 'var(--c-in)' : 'var(--c-out)' }) }}>{showDiff ? `${diff > -0.005 ? '+' : '−'}${m2(Math.abs(diff).toFixed(2))}` : '—'} USD</b></div>
 {showDiff && Math.abs(diff) >= 0.005 && (<span className="hint" style={{ marginTop: '-8px' }}>{diff > 0 ? 'المتفق عليه أكبر من المحسوب: الفرق لصالح المكتب.' : 'المتفق عليه أقل من المحسوب: الفرق على المكتب.'}</span>)}
 {err && (<div className="err" role="alert">{err}</div>)}
 <div style={{ background: '#F2FBFA', border: '1px solid #BFE3D2', color: 'var(--c-text)', borderRadius: '14px', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
  <span style={{ fontSize: 'var(--fs-body)', fontWeight: '500', color: 'var(--c-teal)' }}>بعد التوحيد</span>
  <span>{uResult}</span>
 </div>
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={onClose}>إلغاء</button><button className="btn pri" type="button" onClick={save} disabled={saving}>تأكيد التوحيد</button></div>
</div></div>
  );
}
