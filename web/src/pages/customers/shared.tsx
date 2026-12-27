import { useState } from 'react';
import { api } from '../../api';
import { formatAmount } from '../../money';
import { errorMessage } from '../accounts/data';

// المشترك بين «الزبائن» و«ملف الزبون»: البيانات، نص عمر الدين، ونافذة الإضافة والتعديل.

/** عملات دين الزبون بترتيب اللوحات. دين الجنيه يُسجَّل بالدولار. */
export const DEBT_CURRENCIES = ['USD', 'ILS', 'JOD', 'EUR'];
export const CURRENCY_NAMES: Record<string, string> = { USD: 'الدولار', ILS: 'الشيكل', JOD: 'الدينار', EUR: 'اليورو' };

export interface CustomerDebt {
  currency: string;
  amount: string;
  /** تاريخ أقدم دين مفتوح بهذه العملة (YYYY-MM-DD). */
  oldest: string;
}
export interface Customer {
  id: string;
  name: string;
  phone: string;
  work: string | null;
  address: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  hasMovements: boolean;
  /** الدين المؤقت (من الحوالات) بكل عملة. */
  debts: CustomerDebt[];
  /** الدين القديم (ما قبل النظام) بكل عملة: مستقل، لا يُجمع مع المؤقت (القاعدة 48). */
  legacy: CustomerDebt[];
  /** عليه دين قديم ساري (ولو مسدَّداً). */
  hasLegacy: boolean;
  lastDate: string | null;
  lastNumber: string | null;
  /** آخر حركة دين أو سداد سارية. */
  lastDebt: { date: string; kind: 'debt' | 'pay' | 'unify'; amount: string; currency: string; sourceAmount: string | null; debtClass: 'temp' | 'legacy' } | null;
}

export const fmtD = (date: string) => date.split('-').reverse().join('/');

/** السطر الثاني في «آخر حركة»: ما حدث («أخذ 800.00 USD»، «سدّد 100.00 USD»…)، كما في لوحتي الزبائن والديون. */
export function lastWhatOf(c: Customer): string {
  const m2 = (value: string) => formatAmount(value);
  const last = c.lastDebt;
  if (!last) return c.hasLegacy ? 'دين قديم' : c.lastNumber ? `حوالة ${c.lastNumber}` : 'زبون جديد';
  if (last.kind === 'unify') return 'توحيد بالدولار';
  if (last.kind === 'pay') return `سدّد ${m2(last.amount)} ${last.currency}${last.debtClass === 'legacy' ? ' من الدين القديم' : ''}`;
  return last.sourceAmount ? `أخذ ${m2(last.sourceAmount)} ج.م (${m2(last.amount)} ${last.currency})` : `أخذ ${m2(last.amount)} ${last.currency}`;
}
export const sortedDebts = (customer: Customer) =>
  DEBT_CURRENCIES.flatMap((currency) => customer.debts.filter((d) => d.currency === currency));

const utc = (date: string) => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return { y, m, d, time: Date.UTC(y, m - 1, d) };
};
export const daysBetween = (from: string, to: string) => Math.round((utc(to).time - utc(from).time) / 86_400_000);

/**
 * شارة عمر الدين المؤقت (قرار 27/12/2026): يوم الدين نفسه يوم 0 والعدّ من اليوم التالي.
 * 0–3 أيام محايدة، 4–9 «تحتاج متابعة»، ومن اليوم العاشر «متأخر» بالأحمر مهما طال.
 */
export function tempAge(days: number): { cls: string; text: string; late: boolean } {
  const count = days <= 0 ? 'اليوم' : days === 1 ? 'يوم واحد' : days === 2 ? 'يومان' : days <= 10 ? `${days} أيام` : `${days} يوماً`;
  if (days >= 10) return { cls: 'age a-b', text: `متأخر · ${count}`, late: true };
  if (days >= 4) return { cls: 'age a-w', text: count, late: false };
  return { cls: 'age a-n', text: count, late: false };
}

const plural = (n: number, one: string, two: string, few: string, many: string) =>
  n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`;

/** عمر الدين بنص اللوحة: «شهران وأسبوع و3 أيام». */
export function ageStr(date: string, today: string): string {
  const a = utc(date);
  const b = utc(today);
  let years = b.y - a.y;
  let months = b.m - a.m;
  let days = b.d - a.d;
  if (days < 0) {
    months -= 1;
    days += new Date(Date.UTC(b.y, b.m - 1, 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  const weeks = Math.floor(days / 7);
  days %= 7;
  const parts: string[] = [];
  if (years > 0) parts.push(plural(years, 'سنة', 'سنتان', 'سنوات', 'سنة'));
  if (months > 0) parts.push(plural(months, 'شهر', 'شهران', 'أشهر', 'شهراً'));
  if (weeks > 0) parts.push(plural(weeks, 'أسبوع', 'أسبوعان', 'أسابيع', 'أسبوعاً'));
  if (days > 0) parts.push(plural(days, 'يوم', 'يومان', 'أيام', 'يوماً'));
  return parts.length ? parts.slice(0, 3).join(' و') : 'اليوم';
}

/**
 * نافذة «إضافة زبون» (لوحة Clients.dc.html) وتُستعمل نفسها لـ«تعديل» من ملف الزبون.
 * بلا دين افتتاحي (قرار 27/12/2026): دين ما قبل النظام «دين قديم» يُسجَّل من صفحة الديون.
 */
export function CustomerDialog({ customer, today, onClose, onSaved }: {
  customer: Customer | null;
  today: string;
  onClose: () => void;
  onSaved: (name: string, id: string) => void;
}) {
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [work, setWork] = useState(customer?.work ?? '');
  const [address, setAddress] = useState(customer?.address ?? '');
  const [notes, setNotes] = useState(customer?.notes ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const editing = !!customer;

  const set = (setter: (value: string) => void) => (e: { target: { value: string } }) => {
    setter(e.target.value);
    setErr('');
  };
  async function save() {
    if (busy) return;
    // رسائل اللوحة بترتيبها. تكرار الاسم وباقي القواعد يفحصها الخادم.
    if (!name.trim()) return setErr('اكتب اسم الزبون.');
    if (!phone.trim()) return setErr('اكتب رقم الجوال أو الواتساب.');
    setBusy(true);
    try {
      const body = { name, phone, work, address, notes };
      const saved = editing
        ? await api<{ id: string; name: string }>('PATCH', `/api/customers/${customer.id}`, body)
        : await api<{ id: string; name: string }>('POST', '/api/customers', body);
      onSaved(saved.name, saved.id);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const title = editing ? 'تعديل بيانات الزبون' : 'إضافة زبون';
  return (
    <div className="ov" role="dialog" aria-modal="true" aria-label={title}><div className="modal">
      <div className="mh"><div><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>{title}</h2><p className="cap" style={{ margin: '2px 0 0', fontSize: 'var(--fs-body)' }}>الدين المؤقت يُسجَّل من نموذج الحوالة، ودين ما قبل النظام من «تسجيل دين قديم» في صفحة الديون</p></div><button className="x" type="button" aria-label="إغلاق" onClick={onClose}>×</button></div>
      <label className="f"><label>الاسم الكامل</label><input type="text" value={name} onChange={set(setName)} placeholder="مثال: محمود عيسى" autoFocus /></label>
      <div className="two">
        <label className="f"><label>رقم الجوال / واتساب</label><input type="text" className="en" style={{ textAlign: 'left' }} value={phone} onChange={set(setPhone)} placeholder="+970 5xx xxx xxx" /></label>
        <label className="f"><label>مجال العمل</label><input type="text" value={work} onChange={set(setWork)} placeholder="مثال: تجارة" /></label>
      </div>
      <label className="f"><label>السكن</label><input type="text" value={address} onChange={set(setAddress)} placeholder="المدينة – الحي" /></label>
      <label className="f"><label>ملاحظات</label><textarea value={notes} onChange={set(setNotes)} placeholder="اختياري"></textarea></label>

      {err && (<div className="err" role="alert">{err}</div>)}
      <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={onClose}>إلغاء</button><button className="btn pri" type="button" onClick={save} disabled={busy}>{editing ? 'حفظ التعديل' : 'حفظ الزبون'}</button></div>
    </div></div>
  );
}
