/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/internal.css';
import { errorMessage } from '../accounts/data';
import { InternalView } from './InternalView';

// شاشة «نقل داخلي» (لوحة Internal.dc.html): من حساب للمكتب إلى حساب آخر، بنفس العملة فقط.
// المنطق منقول من منطق اللوحة بنفس الأسماء. القواعد المالية تفرضها القاعدة، وهنا التحقق نفسه للعرض الفوري.

interface TransferAccount {
  id: string;
  currency: string;
  title: string;
  balance: string;
}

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

export function Internal() {
  const [accounts, setAccounts] = useState<TransferAccount[] | null>(null);
  const [number, setNumber] = useState('');
  const [cur, setCur] = useState('USD');
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [done, setDone] = useState('');
  const [pageErr, setPageErr] = useState('');
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ accounts: TransferAccount[]; nextNumbers: { internal: string } }>('GET', '/api/transfer-accounts');
      setAccounts(data.accounts);
      setNumber(data.nextNumbers.internal);
      // أول عملة فيها حسابان على الأقل، حتى يمكن النقل
      setCur((current) => {
        const usable = (c: string) => data.accounts.filter((a) => a.currency === c).length >= 2;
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
  const dstList = list.filter((a) => a.id !== source?.id);
  const destination = dstList.find((a) => a.id === dst) ?? dstList[0];
  const fmt = (value: string | null | undefined) => `${formatAmount(value ?? '0').replace('−', '-')} ${cur}`;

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
  if (!destination) errors.push({ t: 'لا يوجد حساب وجهة آخر بهذه العملة.' });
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
        sourceId: source.id, destinationId: destination.id, amount, discount, notes,
      });
      setAmount('');
      setDiscount('');
      setNotes('');
      setServerErrors([]);
      await load();
      setDone(`تم النقل ${result.number}: ${fmt(amountValue)} من «${result.source}»، ووصل ${fmt(net)} إلى «${result.destination}».`);
    } catch (caught) {
      const list = caught instanceof ApiError && caught.errors?.length ? caught.errors : [errorMessage(caught)];
      setServerErrors(list);
    } finally {
      setBusy(false);
    }
  }

  const vm: any = {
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
    amountCls: amountBad && amount.trim() !== '' ? 'inp err' : 'inp', discCls: discBad ? 'inp err' : 'inp',
    onAmount: (e: { target: { value: string } }) => { setAmount(e.target.value); touch(); },
    onDisc: (e: { target: { value: string } }) => { setDiscount(e.target.value); touch(); },
    onSrc: (e: { target: { value: string } }) => { setSrc(e.target.value); touch(); },
    onDst: (e: { target: { value: string } }) => { setDst(e.target.value); touch(); },
    onNotes: (e: { target: { value: string } }) => setNotes(e.target.value),
    srcList: list.map((a) => ({ id: a.id, name: a.title })), dstList: dstList.map((a) => ({ id: a.id, name: a.title })),
    srcId: source?.id ?? '', dstId: destination?.id ?? '',
    srcName: source?.title ?? '—', dstName: destination?.title ?? '—',
    srcBal: source ? fmt(source.balance) : '—', dstBal: destination ? fmt(destination.balance) : '—',
    netText: fmt(net), formula: `${fmt(amountValue)} − ${fmt(discountValue)} = ${fmt(net)}`,
    outText: `−${fmt(amountValue)}`, discText: fmt(discountValue), inText: `+${fmt(net)}`,
    // قبل كتابة المبلغ لا تظهر قائمة الأخطاء، ويبقى الزر معطّلاً
    errors: amount.trim() === '' && !serverErrors.length ? errors.filter((e) => e.t.startsWith('لا يوجد حساب وجهة')) : errors,
    hasErrors: (amount.trim() !== '' || serverErrors.length > 0 || !destination) && errors.length > 0,
    blocked: errors.length > 0 || busy || !accounts,
    confirm,
  };
  return <InternalView vm={vm} />;
}
