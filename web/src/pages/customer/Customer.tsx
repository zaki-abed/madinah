import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { formatAmount } from '../../money';
import '../../styles/customer.css';
import '../../styles/customers-extra.css';
import { errorMessage } from '../accounts/data';
import { Statement } from './Statement';
import { UnifyDialog } from './UnifyDialog';
import { ageStr, CURRENCY_NAMES, CustomerDialog, daysBetween, DEBT_CURRENCIES, fmtD, sortedDebts, tempAge, type Customer as CustomerData } from '../customers/shared';
import { Cur } from '../../components/Cur';
import { Avatar } from '../../components/Avatar';

// «ملف الزبون» (لوحة Customer.dc.html): العنوان، أرصدة الدين، بطاقة «بيانات الزبون» مع «تعديل»، وكشف الحساب.
// «إيقاف» و«حذف» بالقاعدة العامة (قرار 01/12/2026). «توحيد بالدولار» يجمع ديون العملات الأخرى في دين واحد بالدولار.
// الدين المؤقت والدين القديم في كروت منفصلة ولا يُجمعان (القاعدة 48)، والتوحيد للمؤقت فقط.

type Confirming = 'stop' | 'on' | 'del';

export function Customer() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState<CustomerData | null>(null);
  const [today, setToday] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState(false);
  const [c, setC] = useState<Confirming | null>(null);
  const [flash, setFlash] = useState('');
  const [pageErr, setPageErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [unifying, setUnifying] = useState(false);
  const [version, setVersion] = useState(0);

  const reload = useCallback(async () => {
    try {
      const data = await api<{ today: string; customer: CustomerData }>('GET', `/api/customers/${id}`);
      setCustomer(data.customer);
      setToday(data.today);
      setPageErr('');
      document.title = `${data.customer.name} · مكتب المدينة`;
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, [id]);

  useEffect(() => {
    document.title = 'ملف الزبون · مكتب المدينة';
    void reload();
  }, [reload]);

  if (!customer) {
    return (
      <div className="pg-customer" style={{ display: 'contents' }}>
        <main className="main">
          <nav aria-label="مسار التنقل" className="cap" style={{ fontSize: 'var(--fs-body)' }}><Link to="/clients" style={{ textDecoration: 'none', fontWeight: '500' }}>الزبائن</Link></nav>
          {pageErr && (<div className="err" role="alert">{pageErr}</div>)}
        </main>
      </div>
    );
  }

  const name = customer.name;
  const debts = sortedDebts(customer);
  // كارد لكل عملة عليها حركة (قرار 05/12/2026 رقم 19): المسدَّدة بالأخضر «مسدَّد بالكامل»، مع عدد حركاتها السارية.
  const countWord = (n: number) => (n === 1 ? 'حركة واحدة' : n === 2 ? 'حركتان' : n <= 10 ? `${n} حركات` : `${n} حركة`);
  const cards = DEBT_CURRENCIES.map((currency) => {
    const debt = debts.find((d) => d.currency === currency);
    const n = counts[currency] ?? 0;
    return { currency, amount: debt?.amount ?? '0', open: !!debt, oldest: debt?.oldest ?? null, count: n ? countWord(n) : '', any: !!debt || n > 0 };
  }).filter((b) => b.any);
  const legacyCards = DEBT_CURRENCIES.flatMap((currency) => customer.legacy.filter((d) => d.currency === currency));
  const oldest = debts.reduce<string | null>((min, d) => (min === null || d.oldest < min ? d.oldest : min), null);
  // شارة عمر أقدم دين مؤقت: 0–3 أيام محايدة، 4–9 تنبيه، ومن 10 «متأخر» (القاعدة 48)
  const badge = oldest === null ? null : tempAge(daysBetween(oldest, today));
  const ageText = badge === null ? 'لا ديون مؤقتة مفتوحة' : `أقدم دين مؤقت: ${badge.text}`;
  const ageCls = badge === null ? 'age a-ok' : badge.cls;

  const CONFIRM: Record<Confirming, [string, string, string, string]> = {
    stop: ['إيقاف الزبون', `لن تُسجَّل على «${name}» حوالات جديدة. يبقى ملفه وسجله كما هما، ويمكن إعادة تفعيله في أي وقت.`, 'إيقاف', 'btn pri'],
    on: ['إعادة تفعيل الزبون', `يمكن تسجيل الحوالات على «${name}» من جديد.`, 'إعادة تفعيل', 'btn pri'],
    del: ['حذف الزبون', `يُحذف «${name}» نهائياً من قائمة الزبائن. لا توجد عليه أي حركة.`, 'حذف', 'btn danger'],
  };
  const confirmText = c ? CONFIRM[c] : null;
  const canUnify = debts.some((d) => d.currency !== 'USD');

  async function confirm() {
    if (!c || busy) return;
    setBusy(true);
    setPageErr('');
    try {
      if (c === 'del') {
        await api('DELETE', `/api/customers/${id}`);
        navigate('/clients', { replace: true });
        return;
      }
      await api('POST', `/api/customers/${id}/active`, { active: c === 'on' });
      await reload();
      setFlash(c === 'stop' ? `تم إيقاف «${name}».` : `تمت إعادة تفعيل «${name}».`);
    } catch (caught) {
      setPageErr(errorMessage(caught));
    } finally {
      setC(null);
      setBusy(false);
    }
  }
  const ask = (kind: Confirming) => () => {
    setC(kind);
    setFlash('');
  };

  return (
    <div className="pg-customer" style={{ display: 'contents' }}>
<main className="main">
<header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '16px', justifyContent: 'space-between' }}>
 <div>
  <nav aria-label="مسار التنقل" className="cap" style={{ fontSize: 'var(--fs-body)', marginBottom: '6px' }}><Link to="/clients" style={{ textDecoration: 'none', fontWeight: '500' }}>الزبائن</Link> <span aria-hidden="true">‹</span> <span>{name}</span></nav>
  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}><Avatar name={name} size={44} /><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>{name}</h1>{!customer.active && (<span className="pill neutral">موقوف</span>)}<span className={ageCls}>{ageText}</span></div>
 </div>
 <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
  {customer.active && (<button className="btn" type="button" disabled={!canUnify} title={canUnify ? undefined : 'لا يوجد دين مؤقت بالشيكل أو الدينار أو اليورو لتوحيده'} onClick={() => { setUnifying(true); setFlash(''); }}>توحيد بالدولار</button>)}
  {customer.active
    ? (<button className="btn" type="button" onClick={ask('stop')}>إيقاف الزبون</button>)
    : (<button className="btn" type="button" onClick={ask('on')}>إعادة تفعيل</button>)}
  {!customer.hasMovements && (<button className="btn del" type="button" onClick={ask('del')}>حذف</button>)}
 </div>
</header>
{flash && (<div className="flash" role="status">{flash}</div>)}
{pageErr && (<div className="err" role="alert">{pageErr}</div>)}

{cards.length > 0 && (<>
<h2 className="dsec">الدين المؤقت <span className="cap">من الحوالات</span></h2>
<section className="card sts" aria-label="الدين المؤقت بكل عملة">
 {cards.map((b) => (
    <div className="st" key={b.currency}><span className="cap">عليه <span style={{ opacity: '.8' }}>({CURRENCY_NAMES[b.currency]})</span></span><b className="amt" style={b.open ? undefined : { color: 'var(--c-in)' }}><Cur>{`${formatAmount(b.amount)} ${b.currency}`}</Cur></b><span className="cap">{b.oldest ? `أقدم دين: ${ageStr(b.oldest, today)}` : 'مسدَّد بالكامل'}{b.count && (<> · {b.count}</>)}</span></div>
 ))}
</section>
</>)}
{customer.hasLegacy && (<>
<h2 className="dsec">الدين القديم <span className="cap">من قبل النظام · لا يدخل في رأس المال</span></h2>
<section className="card sts" aria-label="الدين القديم بكل عملة">
 {legacyCards.map((b) => (
    <div className="st" key={b.currency}><span className="cap">عليه <span style={{ opacity: '.8' }}>({CURRENCY_NAMES[b.currency]})</span></span><b className="amt"><Cur>{`${formatAmount(b.amount)} ${b.currency}`}</Cur></b><span className="cap">من تاريخ <span className="amt">{fmtD(b.oldest)}</span></span></div>
 ))}
 {!legacyCards.length && (<div className="st"><span className="cap">الدين القديم</span><b className="amt" style={{ color: 'var(--c-in)' }}>مسدَّد بالكامل</b></div>)}
</section>
</>)}
<p className="cap" style={{ margin: cards.length || customer.hasLegacy ? '-12px 0 0' : '0' }}>كل عملة دين مستقل ولا تُجمع العملات، والدين القديم لا يُجمع مع المؤقت. الدين بالجنيه المصري يُسجَّل بالدولار. «توحيد بالدولار» للدين المؤقت فقط. تسديد الدفعات يتم من صفحة <Link to="/transfers" style={{ fontWeight: '500', textDecoration: 'none' }}>الحوالات</Link>، باختيار «سداد دين» في نموذج الحوالة، والدين القديم يُسجَّل من صفحة <Link to="/debts" style={{ fontWeight: '500', textDecoration: 'none' }}>الديون</Link>.</p>

<section className="card" style={{ overflow: 'hidden' }} aria-label="بيانات الزبون">
 <div className="tb"><h2 style={{ margin: '0', fontSize: 'var(--fs-section)', lineHeight: 'normal', fontWeight: '600' }}>بيانات الزبون</h2><div style={{ display: 'flex', gap: '6px' }}><button className="tb-b" type="button" onClick={() => { setEditing(true); setFlash(''); }}>تعديل</button></div></div>
 <dl className="cdata">
  <div><dt>الاسم</dt><dd>{name}</dd></div>
  <div><dt>رقم الجوال / واتساب</dt><dd><span className="en">{customer.phone}</span></dd></div>
  <div><dt>السكن</dt><dd>{customer.address ?? '—'}</dd></div>
  <div><dt>مجال العمل</dt><dd>{customer.work ?? '—'}</dd></div>
  <div><dt>تاريخ الإضافة</dt><dd><span className="amt">{fmtD(customer.createdAt)}</span></dd></div>
  <div className="wide"><dt>ملاحظات</dt><dd style={{ fontWeight: '400', whiteSpace: 'pre-wrap' }}>{customer.notes ?? '—'}</dd></div>
 </dl>
</section>

<Statement customer={customer} today={today} version={version} onChanged={reload} onCounts={setCounts} />

{unifying && (
  <UnifyDialog
    customer={customer}
    onClose={() => setUnifying(false)}
    onSaved={async (number, agreed) => {
      setUnifying(false);
      await reload();
      setVersion((v) => v + 1);
      setFlash(`تم توحيد الديون ${number}: دين الدولار صار ${formatAmount(agreed)} USD.`);
    }}
  />
)}

{editing && (
  <CustomerDialog
    customer={customer}
    today={today}
    onClose={() => setEditing(false)}
    onSaved={async (saved) => {
      setEditing(false);
      await reload();
      setFlash(`حُفظت بيانات «${saved}».`);
    }}
  />
)}

{confirmText && (
<div className="ov" role="dialog" aria-modal="true" aria-label={confirmText[0]}><div className="modal" style={{ maxWidth: '480px' }}>
 <div className="mh"><h2 style={{ margin: '0', fontSize: 'var(--fs-stat)', lineHeight: 'normal', fontWeight: '600' }}>{confirmText[0]}</h2><button className="x" type="button" aria-label="إغلاق" onClick={() => setC(null)}>×</button></div>
 <p style={{ margin: '0', fontSize: 'var(--fs-body)' }}>{confirmText[1]}</p>
 <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={() => setC(null)}>تراجع</button><button className={confirmText[3]} type="button" onClick={confirm} disabled={busy}>{confirmText[2]}</button></div>
</div></div>
)}
</main>
    </div>
  );
}
