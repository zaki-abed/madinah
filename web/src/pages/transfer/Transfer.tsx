/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/transfer.css';
import { errorMessage } from '../accounts/data';
import { TransferView } from './TransferView';

// شاشة «حوالة جديدة» (لوحة Transfer.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// كل طرف زبون عابر (بالاسم) أو زبون مسجّل من قائمة الزبائن. المكتب في 4د، وأقسامه في العرض مخفية الآن.
// الدين وسداده (4ب، قرار 02/12/2026): الدين بعملة ما سلّمناه، و«استلمنا جزءاً» بنفس العملة،
// والجنيه يُسجَّل ديناً بالدولار بسعر صرف. الحساب النهائي والتحقق في الخادم والقاعدة، وهنا المعاينة.

interface TransferAccount {
  id: string;
  currency: string;
  title: string;
  balance: string;
}

/** زبون مسجّل نشط، للبحث بالاسم أو الجوال. */
interface RegisteredCustomer {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  debts: { currency: string; amount: string }[];
}

const CURRENCIES = ['USD', 'USDT', 'ILS', 'JOD', 'EGP', 'EUR'];
const NAMES: Record<string, string> = { USD: 'دولار أمريكي', USDT: 'تيثر', ILS: 'شيكل', JOD: 'دينار أردني', EGP: 'جنيه مصري', EUR: 'يورو' };
const GREEN = { color: '#136A43' };
const RED = { color: '#A3291D' };
const TEAL = { color: '#0A5F56' };
const YELLOW = { color: '#7A5200' };
/** عملات الدين. ما سلّمناه بالجنيه يُسجَّل ديناً بالدولار. */
const DEBT_CURRENCIES = ['USD', 'ILS', 'JOD', 'EUR'];
const AMOUNT = /^\d{1,14}(\.\d{1,4})?$/;

/** مبلغ أدخله المستخدم نصاً عشرياً، أو '0' إن لم يكن رقماً. */
const num = (raw: string) => {
  const text = raw.replace(/[,\s]/g, '');
  return AMOUNT.test(text) ? text : '0';
};
const m2 = (value: string) => formatAmount(value).replace('−', '-');
/** الآن بتوقيت القدس بصيغة حقل التاريخ والوقت. */
const nowLocal = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(' ', 'T');

/** القيم الثابتة لأقسام 4د (المكتب): مخفية الآن. */
const PHASE_FOUR: Record<string, unknown> = {
  fromIsParty: false, toIsParty: false, fromParty: '', toParty: '',
  setFromParty: () => undefined, setToParty: () => undefined, setFromCustomer: () => undefined, setToCustomer: () => undefined,
  offNames: [], fromOff: '', toOff: '', onFromOff: () => undefined, onToOff: () => undefined,
  fOffBal: '', fOffBalStyle: {}, fOffCur: '', fOffLine: {}, fOffPct: '', fOffPctNote: '', fOffSideText: '',
  tOffBal: '', tOffBalStyle: {}, tOffLine: {}, tOffSideText: '', showToStrip: false,
  omIn: '', omBal: '', setOmIn: () => undefined, setOmBal: () => undefined, showOffIn: false, showFromBal: false,
  curMismatch: false, grossFmt: '', commFmt: '', netFmt: '', hasComm: false, noComm: false,
  ouAll: '', ouPart: '', ouBal: '', setOuAll: () => undefined, setOuPart: () => undefined, setOuBal: () => undefined,
  needRate: false, offCurX: '', offRate: '', onOffRate: () => undefined, offRateFmt: '', convFmt: '', hasRate: false, noRate: false, rateLbl: '',
  showOffBox: false, offBoxName: '', offLines: [], offBefore: '', offAfter: '', offAfterSide: '', offAfterPill: '', offAfterStyle: {}, offErr: '',
  curList: CURRENCIES, onTotalCur: () => undefined,
};

export function Transfer() {
  const [accounts, setAccounts] = useState<TransferAccount[] | null>(null);
  const [customers, setCustomers] = useState<RegisteredCustomer[]>([]);
  // الزبون المسجّل المختار في كل طرف. null = زبون عابر بالاسم المكتوب.
  const [fromCust, setFromCust] = useState<string | null>(null);
  const [toCust, setToCust] = useState<string | null>(null);
  const [fOpen, setFOpen] = useState(false);
  const [tOpen, setTOpen] = useState(false);
  const [number, setNumber] = useState('');
  const [at, setAt] = useState(nowLocal);
  const [fromName, setFromName] = useState('');
  const [fromPhone, setFromPhone] = useState('');
  const [fromAcc, setFromAcc] = useState('');
  const [fromAmt, setFromAmt] = useState('');
  const [toName, setToName] = useState('');
  const [toPhone, setToPhone] = useState('');
  const [toAcc, setToAcc] = useState('');
  const [toAmt, setToAmt] = useState('');
  // 4ب: نوع العملية (حوالة أو سداد دين)، وهل استلمنا المبلغ، والمبلغ الكلي، وسعر صرف دين الجنيه
  const [kind, setKind] = useState<'normal' | 'repay'>('normal');
  const [recvState, setRecvState] = useState<'full' | 'part' | 'none'>('full');
  const [total, setTotal] = useState('');
  const [debtRate, setDebtRate] = useState('');
  const [profit, setProfit] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [data, people] = await Promise.all([
        api<{ accounts: TransferAccount[]; nextNumbers: { transfer: string } }>('GET', '/api/transfer-accounts'),
        api<{ customers: RegisteredCustomer[] }>('GET', '/api/customers'),
      ]);
      setAccounts(data.accounts);
      setNumber(data.nextNumbers.transfer);
      setCustomers(people.customers.filter((c) => c.active));
    } catch (caught) {
      setErrors([errorMessage(caught)]);
    }
  }, []);

  useEffect(() => {
    document.title = 'حوالة جديدة · مكتب المدينة';
    void load();
  }, [load]);
  // زبون أُضيف من تبويب آخر («+ إضافة زبون جديد») يظهر في البحث عند العودة إلى النموذج
  useEffect(() => {
    const refresh = () => {
      api<{ customers: RegisteredCustomer[] }>('GET', '/api/customers')
        .then((people) => setCustomers(people.customers.filter((c) => c.active)))
        .catch(() => undefined);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const inAccount = accounts?.find((a) => a.id === fromAcc);
  const outAccount = accounts?.find((a) => a.id === toAcc);
  const fromCur = inAccount?.currency ?? '';
  const toCur = outAccount?.currency ?? '';
  const touch = () => {
    setErrors([]);
    setDone('');
  };
  const positive = (value: string) => /[1-9]/.test(value);

  // الزبون المسجّل في «استلمنا من»: عليه يُسجَّل الدين ومنه السداد
  const debtor = customers.find((c) => c.id === fromCust);
  const D = [...(debtor?.debts ?? [])].sort((a, b) => DEBT_CURRENCIES.indexOf(a.currency) - DEBT_CURRENCIES.indexOf(b.currency));
  const debtIn = (currency: string) => D.find((d) => d.currency === currency)?.amount ?? '0';
  const isCust = !!debtor;
  const repay = isCust && D.length > 0 && kind === 'repay';
  const recv = isCust && !repay ? recvState : 'full';
  const isPart = recv === 'part';
  const isNone = recv === 'none';
  const showRecv = !isNone;
  const showDeliver = !repay;
  const fa = showRecv ? num(fromAmt) : '0';
  const ta = showDeliver ? num(toAmt) : '0';

  // الدين: بعملة ما سلّمناه. الباقي = المبلغ الكلي − ما دفعه الزبون.
  const hasDebt = isCust && !repay && recv !== 'full';
  const totalV = num(total);
  const restRaw = isNone ? totalV : sumAmounts([totalV, `-${fa}`]);
  const rest = restRaw.startsWith('-') ? '0' : restRaw;
  const debtIsEgp = hasDebt && toCur === 'EGP';
  const dRate = num(debtRate);
  const finalCur = debtIsEgp ? 'USD' : toCur;
  // معاينة فقط: المبلغ المسجَّل يحسبه الخادم بحساب numeric
  const finalAmt = debtIsEgp ? (positive(dRate) ? (Number(rest) / Number(dRate)).toFixed(2) : '0') : rest;
  const dBefore = debtIn(finalCur);
  let debtError = '';
  if (hasDebt) {
    if (!outAccount) debtError = 'اختر الحساب الذي خرجت منه الحوالة: الدين بعملة ما سلّمناه.';
    else if (!debtIsEgp && !DEBT_CURRENCIES.includes(toCur)) debtError = `لا يُسجَّل دين بعملة ${toCur}. عملات الدين: USD · ILS · JOD · EUR، والجنيه يُسجَّل بالدولار.`;
    else if (!positive(totalV)) debtError = 'أدخل المبلغ الكلي للحوالة.';
    else if (isPart && !positive(fa)) debtError = 'أدخل المبلغ الذي دفعه الزبون، أو اختر «لم نستلم شيئاً».';
    else if (isPart && (restRaw.startsWith('-') || !positive(restRaw))) debtError = 'المبلغ المدفوع يساوي الكلي أو أكبر منه. اختر «استلمنا كامل المبلغ».';
    else if (debtIsEgp && !positive(dRate)) debtError = 'أدخل سعر صرف صحيح.';
  }

  // سداد دين: بنفس عملة الدين، ولا يتجاوزه
  const repBefore = debtIn(fromCur);
  let repError = '';
  if (repay) {
    if (!inAccount) repError = `اختر الحساب الذي دخلت عليه الدفعة، بعملة الدين (${D.map((d) => d.currency).join('، ')}).`;
    else if (!positive(repBefore)) repError = `لا يوجد على الزبون دين بـ ${fromCur}. اختر حساباً بعملة الدين (${D.map((d) => d.currency).join('، ')}).`;
    else if (!positive(fa)) repError = 'أدخل المبلغ المسدَّد.';
    else if (sumAmounts([repBefore, `-${fa}`]).startsWith('-')) repError = `المبلغ أكبر من الدين (${m2(repBefore)} ${fromCur}).`;
  }
  const repAfterRaw = sumAmounts([repBefore, `-${fa}`]);

  /** تغيّر الزبون في «استلمنا من»: يرجع النموذج إلى حوالة عادية مستلمة كاملة. */
  const resetDebt = () => {
    setKind('normal');
    setRecvState('full');
  };
  /** «استلمنا جزءاً» بعملة ما سلّمناه: حساب الاستلام من حسابات تلك العملة فقط. */
  const keepInCurrency = (currency: string) => {
    if (inAccount && currency && inAccount.currency !== currency) setFromAcc('');
  };

  // الربح: بـ USDT إن كان في أحد الطرفين USDT، وإلا بالدولار
  const hasUsdt = (showRecv && fromCur === 'USDT') || (showDeliver && toCur === 'USDT');
  const profitText = profit.replace(/[,\s]/g, '');
  const profitError = profitText.startsWith('-') ? 'الربح لا يمكن أن يكون سالباً.' : '';
  const pv = num(profit);
  const hasProfit = /[1-9]/.test(pv);
  const hasDiff = showRecv && showDeliver && fromCur === 'USDT' && toCur === 'USDT';

  // التسليم لا يتجاوز رصيد الحساب (مع ما دخل عليه في الحوالة نفسها)
  const available = outAccount ? (inAccount?.id === outAccount.id ? sumAmounts([outAccount.balance, fa]) : outAccount.balance) : '0';
  const overdraft = showDeliver && !!outAccount && /[1-9]/.test(ta) && sumAmounts([available, `-${ta}`]).startsWith('-');

  /** حقل الزبون في كل طرف: بحث في قائمة الزبائن بالاسم أو الجوال، أو استعمال الاسم المكتوب كزبون عابر. */
  const combo = (
    p: 'f' | 't', text: string, setText: (v: string) => void, custId: string | null, setCust: (v: string | null) => void,
    open: boolean, setOpen: (v: boolean) => void, phone: string, setPhone: (v: string) => void, changed: () => void = () => undefined,
  ) => {
    const query = text.trim();
    const digits = query.replace(/\s/g, '');
    const registered = customers.find((c) => c.id === custId);
    const matches = customers
      .filter((c) => !query || c.name.includes(query) || (digits !== '' && c.phone.replace(/\s/g, '').includes(digits)))
      .slice(0, 6);
    const needName = !registered && !query;
    return {
      [`${p}Q`]: text,
      [`${p}OnQ`]: (e: { target: { value: string } }) => { setText(e.target.value); setCust(null); setOpen(true); changed(); touch(); },
      [`${p}Open`]: () => setOpen(true),
      [`${p}Blur`]: (e: { currentTarget: Node; relatedTarget: Node | null }) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); },
      [`${p}Show`]: open,
      [`${p}Matches`]: matches.map((c) => ({
        name: c.name, phone: c.phone, debt: c.debts.length ? 'عليه دين' : '',
        pick: () => { setCust(c.id); setText(c.name); setOpen(false); changed(); touch(); },
      })),
      [`${p}NoMatch`]: !matches.length,
      [`${p}UseWalk`]: () => { if (!query) return; setCust(null); setOpen(false); changed(); },
      [`${p}WalkText`]: query ? `استخدام «${query}» كزبون عابر (بدون حفظ في القائمة)` : 'اكتب اسم الزبون العابر أولاً',
      [`${p}Tag`]: registered ? 'زبون مسجّل' : 'زبون عابر',
      [`${p}TagCls`]: registered ? 'pill ok' : 'pill neutral',
      [`${p}Hint`]: registered ? `${registered.phone} · من قائمة الزبائن`
        : needName ? 'اسم الزبون إلزامي، حتى لو كان عابراً'
        : 'زبون عابر: الاسم يُحفظ مع الحوالة ويظهر في السجل، ولا يُضاف لقائمة الزبائن',
      [`${p}HintStyle`]: needName ? { color: '#A3291D', fontWeight: 600 } : {},
      [`${p}IsWalk`]: !registered,
      [`${p}Phone`]: phone,
      [`${p}OnPhone`]: (e: { target: { value: string } }) => setPhone(e.target.value),
    };
  };

  const custName = fromName.trim() || 'زبون عابر';
  const sumRows: any[] = [
    { k: 'استلمنا', v: isNone ? 'لم نستلم شيئاً' : `+${m2(fa)} ${fromCur}`, s: isNone ? {} : GREEN },
    { k: 'سلّمنا', v: showDeliver ? `−${m2(ta)} ${toCur}` : 'لا يوجد تسليم', s: showDeliver ? RED : {} },
  ];
  if (hasDebt) sumRows.push({ k: `دين على ${custName}`, v: `+${m2(finalAmt)} ${finalCur}`, s: YELLOW });
  if (repay) sumRows.push({ k: `سداد دين ${custName}`, v: `−${m2(fa)} ${fromCur}`, s: GREEN });
  if (!repay && hasProfit) sumRows.push({ k: `الربح ← ${hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية'}`, v: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'}`, s: TEAL });
  const moves: any[] = [];
  if (showRecv) moves.push({ t: 'دخول', where: inAccount?.title ?? '—', amt: `+${m2(fa)} ${fromCur}`, sym: '+', dot: { background: '#E2F4EC', color: '#136A43' } });
  if (showDeliver) moves.push({ t: 'خروج', where: outAccount?.title ?? '—', amt: `−${m2(ta)} ${toCur}`, sym: '−', dot: { background: '#FBE7E5', color: '#A3291D' } });
  if (hasDebt) moves.push({ t: 'دين', where: `ملف ${custName}`, amt: `+${m2(finalAmt)} ${finalCur}`, sym: 'د', dot: { background: '#FDF0D5', color: '#7A5200' } });
  if (repay) moves.push({ t: 'سداد', where: `ملف ${custName}`, amt: `−${m2(fa)} ${fromCur}`, sym: 'د', dot: { background: '#E2F4EC', color: '#136A43' } });
  if (!repay && hasProfit) {
    moves.push({ t: 'ربح', where: hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية', amt: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'} · خارج رأس المال`, sym: '★', dot: { background: '#DDF5F2', color: '#0A5F56' } });
  }

  const groups = CURRENCIES.map((currency) => ({
    label: `${currency} — ${NAMES[currency]}`,
    accs: (accounts ?? []).filter((a) => a.currency === currency).map((a) => ({ id: a.id, name: a.title })),
  })).filter((g) => g.accs.length > 0);
  // «استلمنا جزءاً»: حساب الاستلام من حسابات عملة ما سلّمناه فقط
  const fromGroups = isPart && toCur ? groups.filter((g) => g.label.startsWith(`${toCur} `)) : groups;

  async function save() {
    if (busy) return;
    setBusy(true);
    setDone('');
    try {
      const result = await api<{ number: string }>('POST', '/api/transfers', {
        at,
        kind: repay ? 'repay' : 'normal',
        received: recv,
        total: hasDebt ? total : undefined,
        debtRate: debtIsEgp ? debtRate : undefined,
        from: { customerId: fromCust ?? undefined, name: fromName, phone: fromPhone, accountId: (showRecv && fromAcc) || undefined, amount: showRecv ? fromAmt : undefined },
        to: showDeliver ? { customerId: toCust ?? undefined, name: toName, phone: toPhone, accountId: toAcc || undefined, amount: toAmt } : {},
        profit: repay ? undefined : profit,
        notes,
      });
      const got = isNone ? 'لم نستلم شيئاً' : `استلمنا ${m2(fa)} ${fromCur} من «${fromName.trim()}»`;
      const summary = repay
        ? `سداد دين: استلمنا ${m2(fa)} ${fromCur} من «${fromName.trim()}».`
        : `${got}، وسلّمنا ${m2(ta)} ${toCur} إلى «${toName.trim()}».${hasDebt ? ` سُجّل على «${fromName.trim()}» دين ${m2(finalAmt)} ${finalCur}.` : ''}`;
      // نموذج نظيف للحوالة التالية
      setFromName(''); setFromPhone(''); setFromAmt(''); setToName(''); setToPhone(''); setToAmt(''); setProfit(''); setNotes('');
      setFromCust(null); setToCust(null); setTotal(''); resetDebt();
      setAt(nowLocal());
      setErrors([]);
      await load();
      setDone(`حُفظت الحوالة ${result.number}: ${summary}`);
    } catch (caught) {
      const list = caught instanceof ApiError ? caught.errors : undefined;
      setErrors(list?.length ? list : [errorMessage(caught)]);
    } finally {
      setBusy(false);
    }
  }

  const vm: any = {
    ...PHASE_FOUR,
    number, at, atMax: nowLocal(), onAt: (e: { target: { value: string } }) => { setAt(e.target.value); touch(); },
    notes, onNotes: (e: { target: { value: string } }) => setNotes(e.target.value),
    save, busy: busy || !accounts, done,
    errors: errors.length ? errors : overdraft ? [`المبلغ أكبر من رصيد حساب المصدر (${m2(available)} ${toCur}).`] : [],
    groups,
    // استلمنا من
    fromCustomer: 'on', fromIsCustomer: true, fromWalk: !fromCust, cust: custName, custHref: `/clients/${fromCust ?? ''}`,
    ...combo('f', fromName, setFromName, fromCust, setFromCust, fOpen, setFOpen, fromPhone, setFromPhone, resetDebt),
    // الدين وسداده
    showKind: isCust && D.length > 0, custDebtCells: D.map((d) => ({ cur: d.currency, amt: m2(d.amount) })),
    kNormal: repay ? '' : 'on', kRepay: repay ? 'on' : '',
    setKNormal: () => { setKind('normal'); touch(); }, setKRepay: () => { setKind('repay'); setRecvState('full'); touch(); },
    showRecvQ: isCust && !repay,
    rFull: recv === 'full' ? 'on' : '', rPart: isPart ? 'on' : '', rNone: isNone ? 'on' : '',
    setFull: () => { setRecvState('full'); touch(); },
    setPart: () => { setRecvState('part'); keepInCurrency(toCur); touch(); },
    setNone: () => { setRecvState('none'); touch(); },
    showNone: isNone, isPart, isNone, showTotal: hasDebt,
    total, onTotal: (e: { target: { value: string } }) => { setTotal(e.target.value); touch(); },
    totalCur: toCur || '—', totalFmt: m2(totalV), remainFmt: m2(rest), fromGroups,
    fromAccHint: isPart && toCur ? `حسابات ${toCur} فقط: بعملة ما سلّمناه` : 'كل الحسابات، مجمّعة حسب العملة',
    hasDebt, debtIsEgp, debtRate, onDebtRate: (e: { target: { value: string } }) => { setDebtRate(e.target.value); touch(); },
    debtFinal: `${m2(finalAmt)} ${finalCur}`, debtFinalCur: finalCur || '—', debtBefore: m2(dBefore),
    debtAfter: `${m2(sumAmounts([dBefore, finalAmt]))} ${finalCur}`, debtError,
    isRepay: repay, repBefore: `${m2(repBefore)} ${fromCur}`, repAfter: `${m2(repAfterRaw.startsWith('-') ? '0' : repAfterRaw)} ${fromCur}`, repError,
    showRecv, fromAcc, onFromAcc: (e: { target: { value: string } }) => { setFromAcc(e.target.value); touch(); },
    fromAmt, onFromAmt: (e: { target: { value: string } }) => { setFromAmt(e.target.value); touch(); },
    fromCur: fromCur || '—', fromAmtLbl: isPart ? 'المبلغ الذي دفعه الزبون' : repay ? 'المبلغ المسدَّد' : 'المبلغ المستلم', fromAmtHint: 'الصافي بعد رسوم المنصة', fromAmtFmt: m2(fa),
    // سلّمنا إلى
    toCustomer: 'on', toIsCustomer: true, showDeliver, noDeliver: !showDeliver, noDeliverText: 'سداد دين: لا يوجد تسليم في هذه العملية.',
    ...combo('t', toName, setToName, toCust, setToCust, tOpen, setTOpen, toPhone, setToPhone),
    toAcc, onToAcc: (e: { target: { value: string } }) => {
      setToAcc(e.target.value);
      if (isPart) keepInCurrency(accounts?.find((a) => a.id === e.target.value)?.currency ?? '');
      touch();
    },
    toAmtRo: false, toAmtEd: true, toAmtShown: toAmt, onToAmt: (e: { target: { value: string } }) => { setToAmt(e.target.value); touch(); },
    toAmtHint: outAccount ? `الرصيد المتاح ${m2(available)} ${toCur}` : '', toCur: toCur || '—', toAmtFmt: m2(ta),
    // الربح
    showProfit: !repay, profit, onProfit: (e: { target: { value: string } }) => { setProfit(e.target.value); touch(); }, profitError,
    profitUnit: hasUsdt ? 'USDT' : 'USD', profitDest: hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية',
    profitWhy: hasUsdt ? 'في الحوالة USDT، فالربح بالـ USDT' : 'لا يوجد USDT في الحوالة، فالربح بالدولار',
    hasDiff, diffFmt: m2(sumAmounts([fa, `-${ta}`])),
    sumRows, moves,
  };
  return <TransferView vm={vm} />;
}
