import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { formatAmount } from '../../money';
import '../../styles/customer.css';
import '../../styles/customers-extra.css';
import { errorMessage } from '../accounts/data';
import { Statement } from './Statement';
import { UnifyDialog } from './UnifyDialog';
import { ageStr, CURRENCY_NAMES, CustomerDialog, daysBetween, DEBT_CURRENCIES, fmtD, sortedDebts, type Customer as CustomerData } from '../customers/shared';
import { Cur } from '../../components/Cur';
import { Avatar } from '../../components/Avatar';

// «ملف الزبون» (لوحة Customer.dc.html): العنوان، أرصدة الدين، بطاقة «بيانات الزبون» مع «تعديل»، وكشف الحساب.
// «إيقاف» و«حذف» بالقاعدة العامة (قرار 01/12/2026). «توحيد بالدولار» يجمع ديون العملات الأخرى في دين واحد بالدولار.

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
    const opening = customer.openings.find((o) => o.currency === currency);
    const n = counts[currency] ?? 0;
    return { currency, amount: debt?.amount ?? '0', open: !!debt, oldest: debt?.oldest ?? null, count: n ? countWord(n) : '', opening: opening?.date ?? null, any: !!debt || !!opening || n > 0 };
  }).filter((b) => b.any);
  const oldest = debts.reduce<string | null>((min, d) => (min === null || d.oldest < min ? d.oldest : min), null);
  const oldestDays = oldest === null ? null : daysBetween(oldest, today);
  const ageText = oldest === null ? 'لا ديون مفتوحة' : `عمر أقدم دين: ${ageStr(oldest, today)}`;
  const ageCls = `age${oldestDays === null ? ' a-ok' : oldestDays > 60 ? ' a-b' : oldestDays > 30 ? ' a-w' : ' a-n'}`;

  const CONFIRM: Record<Confirming, [string, string, string, string]> = {
    stop: ['إيقاف الزبون', `لن تُسجَّل على «${name}» حوالات جديدة. يبقى ملفه وسجله كما هما، ويمكن إعادة تفعيله في أي وقت.`, 'إيقاف', 'btn pri'],
    on: ['إعادة تفعيل الزبون', `يمكن تسجيل الحوالات على «${name}» من جديد.`, 'إعادة تفعيل', 'btn pri'],
    del: ['حذف الزبون', `يُحذف «${name}» نهائياً من قائمة الزبائن. لا توجد عليه أي حركة.${customer.openings.length ? ' ويُحذف معه دينه الافتتاحي.' : ''}`, 'حذف', 'btn danger'],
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
  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}><Avatar name={name} size={44} /><h1 style={{ margin: '0', fontSize: 'var(--fs-page)', lineHeight: 'normal', fontWeight: '600' }}>{name}</h1>{!customer.active && (<span className="pill neutral">موقوف</span>)}<span className={ageCls}><i className="dot"></i>{ageText}</span></div>
 </div>
 <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
  {customer.active && (<button className="btn" type="button" disabled={!canUnify} title={canUnify ? undefined : 'لا يوجد دين بالشيكل أو الدينار أو اليورو لتوحيده'} onClick={() => { setUnifying(true); setFlash(''); }}>توحيد بالدولار</button>)}
  {customer.active
    ? (<button className="btn" type="button" onClick={ask('stop')}>إيقاف الزبون</button>)
    : (<button className="btn" type="button" onClick={ask('on')}>إعادة تفعيل</button>)}
  {!customer.hasMovements && (<button className="btn del" type="button" onClick={ask('del')}>حذف</button>)}
 </div>
</header>
{flash && (<div className="flash" role="status">{flash}</div>)}
{pageErr && (<div className="err" role="alert">{pageErr}</div>)}

{cards.length > 0 && (
<section className="card sts" aria-label="رصيد الدين بكل عملة">
 {cards.map((b) => (
    <div className="st" style={{ ['--c' as string]: b.open ? 'var(--c-out)' : 'var(--c-in)' }} key={b.currency}><span className="cap"><i className="dot"></i>عليه · <span className="en">{b.currency}</span> <span style={{ opacity: '.8' }}>({CURRENCY_NAMES[b.currency]})</span></span><b className="amt" style={b.open ? undefined : { color: 'var(--c-in)' }}><Cur>{formatAmount(b.amount)}</Cur></b><span className="cap">{b.oldest ? `أقدم دين: ${ageStr(b.oldest, today)}` : 'مسدَّد بالكامل'}{b.count && (<> · {b.count}</>)}{b.opening && (<> · دين افتتاحي بتاريخ <span className="amt">{fmtD(b.opening)}</span></>)}</span></div>
 ))}
</section>
)}
<p className="cap" style={{ margin: cards.length ? '-12px 0 0' : '0' }}>كل عملة دين مستقل ولا تُجمع العملات. الدين بالجنيه المصري يُسجَّل بالدولار. لجمع الديون في رقم واحد استخدم «توحيد بالدولار». تسديد دفعات الديون يتم من صفحة <Link to="/transfers" style={{ fontWeight: '500', textDecoration: 'none' }}>الحوالات</Link>، باختيار «سداد دين» في نموذج الحوالة.</p>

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
