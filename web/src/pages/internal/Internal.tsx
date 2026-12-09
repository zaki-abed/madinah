/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/internal.css';
import { errorMessage } from '../accounts/data';
import { limitWarnings, type LimitsData } from '../limits/shared';
import { InternalView } from './InternalView';

// شاشة «نقل داخلي» (لوحة Internal.dc.html): من حساب للمكتب إلى حساب آخر، بنفس العملة فقط،
// وعلى المسارات المسموحة بين الجهات فقط (قرار 01/12/2026): الوجهة تعرض الحسابات المسموحة للمصدر المختار.
// المنطق منقول من منطق اللوحة بنفس الأسماء. القواعد المالية تفرضها القاعدة، وهنا التحقق نفسه للعرض الفوري.

interface TransferAccount {
  id: string;
  currency: string;
  providerType: string;
  title: string;
  balance: string;
  openingDate: string;
  providerId: string;
}
/** مسار الدولار إلى USDT (القرار 32): من PayPal بالدولار إلى حساب USDT في تطبيق بطاقات. */
const usdToCardUsdt = (from: { currency: string; providerType: string }, to: { currency: string; providerType: string }) =>
  from.providerType === 'PAYPAL' && from.currency === 'USD' && to.providerType === 'CARD_APP' && to.currency === 'USDT';

/** مسار نقل داخلي مسموح: من جهة ← إلى جهة (جدول internal_transfer_routes). */
interface Route { from: string; to: string }

const CURRENCIES = ['USD', 'ILS', 'JOD', 'EUR', 'EGP', 'USDT'];
const AMOUNT = /^\d{1,14}(\.\d{1,4})?$/;
/** مبلغ أدخله المستخدم ("1,000.00") نصاً عشرياً، أو null إن لم يكن رقماً موجباً أو صفراً. */
const read = (raw: string): string | null => {
  const text = raw.replace(/[,\s]/g, '');
  return AMOUNT.test(text) ? text : null;
};
/** a − b لمبلغين موجبين، نصاً عشرياً. */
const minus = (a: string, b: string) => sumAmounts([a, `-${b}`]);
const isPositive = (value: string) => !value.startsWith('-') && /[1-9]/.test(value);
/** الآن بتوقيت القدس بصيغة حقل التاريخ والوقت: YYYY-MM-DDTHH:MM. */
const nowLocal = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(' ', 'T');
const showDate = (iso: string) => iso.split('-').reverse().join('/');

export function Internal() {
  const [accounts, setAccounts] = useState<TransferAccount[] | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [number, setNumber] = useState('');
  const [cur, setCur] = useState('USD');
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [at, setAt] = useState(nowLocal);
  const [done, setDone] = useState('');
  const [pageErr, setPageErr] = useState('');
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // حدود الحسابات: للتنبيه فقط قبل الحفظ، بلا منع
  const [limits, setLimits] = useState<LimitsData | null>(null);

  const load = useCallback(async () => {
    try {
      api<LimitsData>('GET', '/api/limits').then(setLimits).catch(() => undefined);
      const data = await api<{ accounts: TransferAccount[]; routes: Route[]; nextNumbers: { internal: string } }>('GET', '/api/transfer-accounts');
      setAccounts(data.accounts);
      setRoutes(data.routes);
      setNumber(data.nextNumbers.internal);
      // أول عملة فيها حسابان بينهما مسار مسموح، حتى يمكن النقل
      setCur((current) => {
        const usable = (c: string) => {
          const same = data.accounts.filter((a) => a.currency === c);
          return same.some((a) => data.accounts.some((b) => b.id !== a.id && (b.currency === c || usdToCardUsdt(a, b)) && data.routes.some((r) => r.from === a.providerId && r.to === b.providerId)));
        };
        return usable(current) ? current : (CURRENCIES.find(usable) ?? current);
      });
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    document.title = 'نقل داخلي · مكتب المدينة';
    void load();
  }, [load]);

  const list = (accounts ?? []).filter((a) => a.currency === cur);
  const source = list.find((a) => a.id === src) ?? list[0];
  const allowed = (from: TransferAccount, to: TransferAccount) => routes.some((r) => r.from === from.providerId && r.to === to.providerId);
  // الوجهات: حسابات العملة نفسها على مسار مسموح. والاستثناء الوحيد (القرار 32): من PayPal بالدولار تظهر حسابات USDT
  // في تطبيقات البطاقات، يُرسَل دولاراً ويصل USDT (الدولار الواحد = USDT واحد).
  const dstList = source ? (accounts ?? []).filter((a) => a.id !== source.id && allowed(source, a) && (a.currency === cur || usdToCardUsdt(source, a))) : [];
  const destination = dstList.find((a) => a.id === dst) ?? dstList[0];
  const fmt = (value: string | null | undefined) => `${formatAmount(value ?? '0').replace('−', '-')} ${cur}`;
  const dCur = destination?.currency ?? cur;
  const conv = dCur !== cur;
  const fmtD = (value: string | null | undefined) => `${formatAmount(value ?? '0').replace('−', '-')} ${dCur}`;

  const amountValue = read(amount);
  const discountValue = discount.trim() === '' ? '0' : read(discount);
  const errors: { t: string }[] = [];
  let amountBad = false;
  let discBad = false;
  if (amountValue === null || !isPositive(amountValue)) {
    errors.push({ t: 'أدخل مبلغاً صحيحاً أكبر من صفر.' });
    amountBad = true;
  } else if (source && minus(source.balance, amountValue).startsWith('-')) {
    errors.push({ t: `المبلغ أكبر من رصيد حساب المصدر (${fmt(source.balance)}).` });
    amountBad = true;
  }
  if (discountValue === null) {
    errors.push({ t: 'قيمة الخصم يجب أن تكون صفراً أو أكثر.' });
    discBad = true;
  } else if (amountValue !== null && isPositive(amountValue) && !isPositive(minus(amountValue, discountValue))) {
    errors.push({ t: 'الخصم يجب أن يكون أقل من المبلغ قبل الخصم.' });
    discBad = true;
  }
  if (!destination) errors.push({ t: 'لا يوجد حساب يمكن النقل إليه من هذا الحساب.' });
  // التاريخ: نفس رسائل القاعدة، للعرض الفوري
  if (!at) errors.push({ t: 'أدخل تاريخ ووقت العملية.' });
  else if (at > nowLocal()) errors.push({ t: 'تاريخ العملية لا يكون في المستقبل.' });
  else {
    for (const side of [source, destination]) {
      if (side && at.slice(0, 10) < side.openingDate) {
        errors.push({ t: `تاريخ العملية قبل تاريخ الرصيد الافتتاحي للحساب «${side.title}» (${showDate(side.openingDate)}).` });
      }
    }
  }
  for (const message of serverErrors) if (!errors.some((e) => e.t === message)) errors.push({ t: message });

  const net = amountValue !== null && discountValue !== null && !minus(amountValue, discountValue).startsWith('-') ? minus(amountValue, discountValue) : '0';
  const touch = () => {
    setServerErrors([]);
    setDone('');
  };

  async function confirm() {
    if (busy || errors.length || !source || !destination) return;
    setBusy(true);
    try {
      const result = await api<{ number: string; source: string; destination: string }>('POST', '/api/internal-transfers', {
        sourceId: source.id, destinationId: destination.id, amount, discount, notes, at,
      });
      setAmount('');
      setDiscount('');
      setNotes('');
      setAt(nowLocal());
      setServerErrors([]);
      await load();
      setDone(`تم النقل ${result.number}: ${fmt(amountValue)} من «${result.source}»، ووصل ${fmtD(net)} إلى «${result.destination}».`);
    } catch (caught) {
      const list = caught instanceof ApiError && caught.errors?.length ? caught.errors : [errorMessage(caught)];
      setServerErrors(list);
    } finally {
      setBusy(false);
    }
  }

  // قبل كتابة المبلغ لا تظهر أخطاء المبلغ (ويبقى الزر معطّلاً)، وتظهر أخطاء الوجهة والتاريخ
  const shownErrors = amount.trim() === '' && !serverErrors.length
    ? errors.filter((e) => e.t.startsWith('لا يوجد حساب يمكن النقل إليه') || e.t.includes('تاريخ'))
    : errors;

  const limitWarns = [
    ...(source ? limitWarnings(limits, source.id, 'out', amountValue ?? '0') : []),
    ...(destination ? limitWarnings(limits, destination.id, 'in', net) : []),
  ];
  const vm: any = {
    limitWarns,
    number, done, pageErr,
    currencies: CURRENCIES.map((code) => ({
      code, cls: code === cur ? 'on' : '',
      pick: () => {
        setCur(code);
        setSrc('');
        setDst('');
        touch();
      },
    })),
    cur, amount, discount, notes,
    at, atMax: nowLocal(), onAt: (e: { target: { value: string } }) => { setAt(e.target.value); touch(); },
    amountCls: amountBad && amount.trim() !== '' ? 'inp err' : 'inp', discCls: discBad ? 'inp err' : 'inp',
    onAmount: (e: { target: { value: string } }) => { setAmount(e.target.value); touch(); },
    onDisc: (e: { target: { value: string } }) => { setDiscount(e.target.value); touch(); },
    onSrc: (e: { target: { value: string } }) => { setSrc(e.target.value); touch(); },
    onDst: (e: { target: { value: string } }) => { setDst(e.target.value); touch(); },
    onNotes: (e: { target: { value: string } }) => setNotes(e.target.value),
    srcList: list.map((a) => ({ id: a.id, name: a.title })), dstList: dstList.length ? dstList.map((a) => ({ id: a.id, name: a.currency === cur ? a.title : `${a.title} · يصل ${a.currency}` })) : [{ id: '', name: '—' }],
    srcId: source?.id ?? '', dstId: destination?.id ?? '',
    srcName: source?.title ?? '—', dstName: destination?.title ?? '—',
    srcBal: source ? fmt(source.balance) : '—', dstBal: destination ? fmtD(destination.balance) : '—',
    netText: fmtD(net), formula: `${fmt(amountValue)} − ${fmt(discountValue)} = ${fmtD(net)}`,
    outText: `−${fmt(amountValue)}`, discText: fmt(discountValue), inText: `+${fmtD(net)}`,
    conv, dCur,
    // قبل كتابة المبلغ لا تظهر قائمة الأخطاء، ويبقى الزر معطّلاً
    errors: shownErrors,
    hasErrors: shownErrors.length > 0,
    blocked: errors.length > 0 || busy || !accounts,
    confirm,
  };
  return <InternalView vm={vm} />;
}
