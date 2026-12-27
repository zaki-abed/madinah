import { useState } from 'react';
import { api } from '../../api';
import { formatAmount } from '../../money';
import { errorMessage } from '../accounts/data';
import { CURRENCY_NAMES, fmtD, type Customer } from '../customers/shared';

// نافذتا «تسجيل دين قديم» و«إلغاء دين قديم» (القاعدة 48).
// الدين القديم: زبون مسجّل، مبلغ وعملة، متى تداين، وملاحظة اختيارية. لا يمس أي رصيد ولا رأس المال.

/** عملات الدين القديم (قرار 27/12/2026): الدولار والشيكل والدينار فقط. */
export const LEGACY_CURRENCIES = ['USD', 'ILS', 'JOD'] as const;

export function LegacyDebtDialog({ customers, today, onClose, onSaved }: {
  customers: Customer[];
  today: string;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const [q, setQ] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [currency, setCurrency] = useState<string>('USD');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const picked = customers.find((c) => c.id === customerId);
  const query = q.trim();
  const digits = query.replace(/\s/g, '');
  const matches = customers
    .filter((c) => !query || c.name.includes(query) || (digits !== '' && c.phone.replace(/\s/g, '').includes(digits)))
    .slice(0, 6);

  async function save() {
    if (busy) return;
    if (!picked) return setErr('اختر الزبون من قائمة الزبائن المسجّلين.');
    if (!amount.trim()) return setErr('أدخل مبلغ الدين.');
    if (!date) return setErr('أدخل تاريخ الدين.');
    setBusy(true);
    try {
      const saved = await api<{ number: string }>('POST', '/api/legacy-debts', { customerId: picked.id, currency, amount, date, note });
      onSaved(`سُجّل الدين القديم ${saved.number} على «${picked.name}»: ${formatAmount(amount.replace(/[,\s]/g, ''))} ${currency}.`);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ov" role="dialog" aria-modal="true" aria-label="تسجيل دين قديم"><div className="modal">
      <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>تسجيل دين قديم</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>دين على زبون من قبل النظام. لا يدخل في رأس المال ولا في رصيد أي حساب.</p></div><button className="x" type="button" aria-label="إغلاق" onClick={onClose}>×</button></div>

      <div className="f" style={{ position: 'relative' }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
        <label htmlFor="ld-q">الزبون</label>
        <input id="ld-q" type="text" value={q} autoFocus autoComplete="off" placeholder="ابحث بالاسم أو الجوال"
          // تفتح القائمة بالنقر أو الكتابة، لا بالتركيز التلقائي عند فتح النافذة
          onClick={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); else if (e.key === 'ArrowDown') setOpen(true); }}
          onChange={(e) => { setQ(e.target.value); setCustomerId(null); setOpen(true); setErr(''); }} />
        {open && (
          <div className="ldl" role="listbox" aria-label="الزبائن">
            {matches.map((c) => (
              <button key={c.id} type="button" role="option" aria-selected={c.id === customerId} onClick={() => { setCustomerId(c.id); setQ(c.name); setOpen(false); setErr(''); }}>
                <span>{c.name}</span><span className="cap en">{c.phone}</span>
              </button>
            ))}
            {!matches.length && (<div className="cap" style={{ padding: '10px 12px' }}>لا يوجد زبون بهذا الاسم. أضفه من صفحة «الزبائن» أولاً.</div>)}
          </div>
        )}
        <span className="hint">{picked ? `${picked.phone} · من قائمة الزبائن` : 'الدين القديم لزبون مسجّل فقط'}</span>
      </div>

      <div className="f"><label>العملة</label>
        <div className="xa-seg" role="group" aria-label="العملة" style={{ alignSelf: 'flex-start' }}>
          {LEGACY_CURRENCIES.map((k) => (<button key={k} type="button" className={currency === k ? 'on' : ''} aria-pressed={currency === k} onClick={() => { setCurrency(k); setErr(''); }}>{CURRENCY_NAMES[k]} <span className="en">{k}</span></button>))}
        </div>
      </div>
      <div className="two">
        <label className="f"><label>المبلغ</label><input type="text" className="amt" inputMode="decimal" style={{ textAlign: 'left' }} value={amount} onChange={(e) => { setAmount(e.target.value); setErr(''); }} placeholder="0.00" /></label>
        <label className="f"><label>تاريخ الدين</label><input type="date" className="amt" value={date} max={today} onChange={(e) => { setDate(e.target.value); setErr(''); }} /></label>
      </div>
      <label className="f"><label>ملاحظة <span className="hint" style={{ fontWeight: '400' }}>اختياري</span></label><textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="مثال: من دفتر المكتب القديم"></textarea></label>
      <p className="note" style={{ margin: '0' }}>لا يُعدَّل الدين القديم بعد الحفظ. التصحيح بإلغائه مع ذكر السبب ثم تسجيله من جديد.</p>

      {err && (<div className="err" role="alert">{err}</div>)}
      <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={onClose}>إلغاء</button><button className="btn pri" type="button" onClick={save} disabled={busy}>حفظ الدين</button></div>
    </div></div>
  );
}

export function CancelLegacyDialog({ debt, onClose, onDone }: {
  debt: { id: string; number: string; customer: string; currency: string; amount: string; date: string };
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    if (!reason.trim()) return setErr('اكتب سبب الإلغاء.');
    setBusy(true);
    try {
      await api('POST', `/api/legacy-debts/${debt.id}/cancel`, { reason: reason.trim() });
      onDone(`أُلغي الدين القديم ${debt.number} على «${debt.customer}».`);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ov" role="dialog" aria-modal="true" aria-label="إلغاء دين قديم"><div className="modal" style={{ maxWidth: '480px' }}>
      <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>إلغاء <span className="en">{debt.number}</span></h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>دين قديم على {debt.customer} · <span className="amt">{formatAmount(debt.amount)} {debt.currency}</span> · <span className="amt">{fmtD(debt.date)}</span></p></div><button className="x" type="button" aria-label="إغلاق" onClick={onClose}>×</button></div>
      <p style={{ margin: '0', fontSize: 'var(--fs-body)' }}>لا يُحذف الدين، بل يبقى في السجل بحالة «ملغى» ولا يدخل في المجموع. الدين الذي سُجّلت عليه دفعات لا يُلغى حتى تُلغى دفعاته.</p>
      <label className="f"><label>سبب الإلغاء (إلزامي)</label><textarea value={reason} autoFocus onChange={(e) => { setReason(e.target.value); setErr(''); }} placeholder="مثال: سُجّل مرتين بالخطأ"></textarea></label>
      {err && (<div className="err" role="alert">{err}</div>)}
      <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={onClose}>تراجع</button><button className="btn" type="button" style={{ background: 'var(--c-out)', borderColor: 'var(--c-out)', color: '#fff' }} onClick={save} disabled={busy}>تأكيد الإلغاء</button></div>
    </div></div>
  );
}
