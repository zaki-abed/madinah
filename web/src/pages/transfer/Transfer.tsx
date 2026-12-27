/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/transfer.css';
import '../../styles/transfer-extra.css';
import { errorMessage } from '../accounts/data';
import { limitWarnings, type LimitsData } from '../limits/shared';
import { TransferView } from './TransferView';

// شاشة «حوالة جديدة» (لوحة Transfer.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// كل طرف زبون عابر (بالاسم) أو زبون مسجّل من قائمة الزبائن أو مكتب.
// المكتب (4د-2): «حوّل لنا مبلغاً» (العمولة عبر PayPal فقط) أو «خصم من رصيده لدينا»، و«سلّمنا إلى» مكتب.
// عند اختلاف عملة الحساب عن عملة المكتب يُكتب سعر الصرف. الحوالة بين مكتبين ممنوعة.
// الدين وسداده (4ب، قرار 02/12/2026): الدين بعملة ما سلّمناه، و«استلمنا جزءاً» بنفس العملة،
// والجنيه يُسجَّل ديناً بالدولار بسعر صرف. الحساب النهائي والتحقق في الخادم والقاعدة، وهنا المعاينة.

interface TransferAccount {
  id: string;
  currency: string;
  title: string;
  balance: string;
  providerType: string;
}

/** مكتب نشط برصيده ونسبه (النسبة السارية تُختار حسب تاريخ الحوالة). */
interface TransferOffice {
  id: string;
  name: string;
  currency: string;
  balance: string;
  rates: { pct: string; from: string }[] | null;
}

/** زبون مسجّل نشط، للبحث بالاسم أو الجوال. */
interface RegisteredCustomer {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  /** الدين المؤقت (من الحوالات) بكل عملة. */
  debts: { currency: string; amount: string }[];
  /** الدين القديم (ما قبل النظام) بكل عملة: لا يُجمع مع المؤقت (القاعدة 48). */
  legacy: { currency: string; amount: string }[];
}

const CURRENCIES = ['USD', 'USDT', 'ILS', 'JOD', 'EGP', 'EUR'];
const NAMES: Record<string, string> = { USD: 'دولار أمريكي', USDT: 'تيثر', ILS: 'شيكل', JOD: 'دينار أردني', EGP: 'جنيه مصري', EUR: 'يورو' };
const GREEN = { color: 'var(--c-in)' };
const RED = { color: 'var(--c-out)' };
const TEAL = { color: 'var(--c-teal)' };
const YELLOW = { color: 'var(--c-warn)' };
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

const BLUE = { color: 'var(--c-info)' };
/** إشارة الرصيد: 1 له، −1 عليه، 0 صفر. */
const sign = (value: string) => (value.startsWith('-') && /[1-9]/.test(value) ? -1 : /[1-9]/.test(value) ? 1 : 0);
const abs = (value: string) => value.replace(/^-/, '');
const side = (b: string) => (sign(b) > 0 ? 'له' : sign(b) < 0 ? 'عليه' : 'صفر');
const sidePill = (b: string) => (sign(b) > 0 ? 'pill ok' : sign(b) < 0 ? 'pill bad' : 'pill neutral');
// قاعدة الألوان: الرصيد غامق دائماً، وجهته بكلمة (له / عليه)
const balCol = (_b: string) => ({ color: 'var(--c-text)' });
const balLine = (b: string) => ({ '--c': sign(b) > 0 ? 'var(--c-in)' : sign(b) < 0 ? 'var(--c-out)' : 'var(--c-text-2)' });
const balText = (b: string) => (sign(b) > 0 ? 'له · مستحق للمكتب' : sign(b) < 0 ? 'عليه · مستحق لنا' : 'لا يوجد رصيد');
/** العمولة = المبلغ × النسبة ÷ 100، مقرّبة لخانتين (كحساب القاعدة). حساب صحيح بلا كسور عائمة. */
function commissionOf(amount: string, pct: string): string {
  const scaled = (text: string, digits: number) => {
    const [whole, frac = ''] = text.split('.');
    return BigInt(whole + frac.padEnd(digits, '0').slice(0, digits));
  };
  const cents = (scaled(amount, 4) * scaled(pct, 2) + 500_000n) / 1_000_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}
/** معاينة فقط: المبلغ ÷ سعر الصرف. المبلغ المسجَّل تحسبه القاعدة. */
const divide = (amount: string, rate: string) => (/[1-9]/.test(rate) ? (Number(amount) / Number(rate)).toFixed(2) : '0');

export function Transfer() {
  const [accounts, setAccounts] = useState<TransferAccount[] | null>(null);
  const [customers, setCustomers] = useState<RegisteredCustomer[]>([]);
  const [offices, setOffices] = useState<TransferOffice[]>([]);
  // حدود الحسابات: للتنبيه فقط قبل الحفظ، بلا منع
  const [limits, setLimits] = useState<LimitsData | null>(null);
  // الطرف في كل جهة: زبون أو مكتب
  const [fromKind, setFromKind] = useState<'customer' | 'office'>('customer');
  const [toKind, setToKind] = useState<'customer' | 'office'>('customer');
  const [fromOff, setFromOff] = useState('');
  const [toOff, setToOff] = useState('');
  const [offMode, setOffMode] = useState<'in' | 'bal'>('in');
  const [offUse, setOffUse] = useState<'all' | 'part' | 'bal'>('all');
  const [offRate, setOffRate] = useState('');
  const [offInRate, setOffInRate] = useState('');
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
  /** «سداد دين»: أي دين يُسدَّد إذا كان على الزبون النوعان. */
  const [debtClass, setDebtClass] = useState<'temp' | 'legacy' | ''>('');
  // «سداد دين» من صفحة الديون: ?repay=الزبون&class=temp|legacy يفتح النموذج على السداد مختاراً
  const [params] = useSearchParams();
  const preset = useRef(params.get('repay'));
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
        api<{ accounts: TransferAccount[]; offices: TransferOffice[]; nextNumbers: { transfer: string } }>('GET', '/api/transfer-accounts'),
        api<{ customers: RegisteredCustomer[] }>('GET', '/api/customers'),
      ]);
      // حسابات تطبيقات البطاقات للنقل الداخلي فقط (القرار 31): لا تظهر في نموذج الحوالة
      setAccounts(data.accounts.filter((a) => a.providerType !== 'CARD_APP'));
      setOffices(data.offices);
      api<LimitsData>('GET', '/api/limits').then(setLimits).catch(() => undefined);
      setNumber(data.nextNumbers.transfer);
      const active = people.customers.filter((c) => c.active);
      setCustomers(active);
      const wanted = preset.current ? active.find((c) => c.id === preset.current) : undefined;
      if (wanted) {
        preset.current = null;
        const cls = params.get('class');
        setFromCust(wanted.id);
        setFromName(wanted.name);
        setKind('repay');
        setDebtClass(cls === 'legacy' || cls === 'temp' ? cls : '');
      }
    } catch (caught) {
      setErrors([errorMessage(caught)]);
    }
  }, [params]);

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
  const fromOffice = fromKind === 'office';
  const toOffice = toKind === 'office';
  const FO = fromOffice ? offices.find((o) => o.id === fromOff) ?? offices[0] : undefined;
  const TO = toOffice ? offices.find((o) => o.id === toOff) ?? offices[0] : undefined;
  const debtor = fromOffice ? undefined : customers.find((c) => c.id === fromCust);
  const byCurrency = (list: { currency: string; amount: string }[]) =>
    [...list].sort((a, b) => DEBT_CURRENCIES.indexOf(a.currency) - DEBT_CURRENCIES.indexOf(b.currency));
  // الدين المؤقت والقديم منفصلان: لا يُجمعان، والسداد على واحد منهما (القاعدة 48)
  const DT = byCurrency(debtor?.debts ?? []);
  const DL = byCurrency(debtor?.legacy ?? []);
  const bothClasses = DT.length > 0 && DL.length > 0;
  const cls: 'temp' | 'legacy' | '' = bothClasses ? debtClass : DL.length ? 'legacy' : DT.length ? 'temp' : '';
  /** ديون النوع المختار للسداد (الدين المؤقت ما دام لم يُختر نوع). */
  const D = cls === 'legacy' ? DL : DT;
  const debtIn = (currency: string) => D.find((d) => d.currency === currency)?.amount ?? '0';
  const isCust = !!debtor;
  const hasAnyDebt = DT.length > 0 || DL.length > 0;
  const repay = isCust && hasAnyDebt && kind === 'repay';
  const clsName = cls === 'legacy' ? 'الدين القديم' : 'الدين المؤقت';
  const recv = isCust && !repay ? recvState : 'full';
  const isPart = recv === 'part';
  const isNone = recv === 'none';
  const offBal = fromOffice && offMode === 'bal';
  const offIn = fromOffice && offMode === 'in';
  const showRecv = !offBal && !isNone;
  const showDeliver = !repay && !(offIn && offUse === 'bal');
  const fa = showRecv ? num(fromAmt) : '0';

  // «حوّل لنا مبلغاً»: العمولة من المبلغ كله وبعملته، وفقط إذا كان الحساب المستلِم PayPal، بالنسبة السارية في تاريخ الحوالة
  const pctAt = (o: TransferOffice | undefined) => {
    const rates = o?.rates ?? [];
    return (rates.filter((r) => r.from <= at.slice(0, 10)).pop() ?? rates[0])?.pct ?? '0';
  };
  const viaPP = inAccount?.providerType === 'PAYPAL';
  const pctEff = offIn && viaPP ? pctAt(FO) : '0';
  const hasPct = /[1-9]/.test(pctEff);
  const gross = offIn ? fa : '0';
  const comm = commissionOf(gross, pctEff);
  const net = sumAmounts([gross, `-${comm}`]);
  // الحساب المستلِم بغير عملة المكتب: الصافي يُحوَّل لعملة المكتب بسعر الصرف
  const curMismatch = offIn && !!FO && !!fromCur && fromCur !== FO.currency;
  const inRate = num(offInRate);
  const netOff = curMismatch ? divide(net, inRate) : net;
  const offCurX = FO?.currency ?? TO?.currency ?? '';
  const toAmtRo = offIn && offUse === 'all' && !!toCur && toCur === offCurX;
  const ta = !showDeliver ? '0' : toAmtRo ? netOff : num(toAmt);
  const needRate = showDeliver && !!offCurX && !!toCur && toCur !== offCurX;
  const rate = num(offRate);
  const conv = !showDeliver ? '0' : needRate ? divide(ta, rate) : ta;
  const twoOffices = fromOffice && toOffice && showDeliver && !!FO && !!TO && FO.id !== TO.id;

  // رصيد المكتب قبل الحوالة وبعدها
  const O = FO ?? (showDeliver ? TO : undefined);
  const showOffBox = !!O;
  const oc = O?.currency ?? '';
  const offBefore = O?.balance ?? '0';
  const offLines: any[] = [];
  let offAfter = offBefore;
  let offErr = '';
  if (FO && offIn) {
    offLines.push({ k: 'المحوَّل منه', v: `+${m2(gross)} ${fromCur}`, s: GREEN });
    if (hasPct) offLines.push({ k: `العمولة ${pctEff}% من المبلغ كله`, v: `−${m2(comm)} ${fromCur}`, s: RED });
    if (curMismatch) offLines.push({ k: 'الصافي بعملة المكتب (بعد سعر الصرف)', v: `+${m2(netOff)} ${oc}`, s: GREEN });
    if (showDeliver) offLines.push({ k: `سلّمناه${needRate ? ' (بعد سعر الصرف)' : ''}`, v: `−${m2(conv)} ${oc}`, s: RED });
    offAfter = sumAmounts([offBefore, netOff, `-${conv}`]);
    if (showDeliver && offUse === 'part' && sumAmounts([netOff, `-${conv}`]).startsWith('-')) offErr = 'المسلَّم أكبر من الصافي. الزيادة ستُخصم من رصيده السابق.';
  } else if (FO) {
    offLines.push({ k: `سلّمناه من رصيده${needRate ? ' (بعد سعر الصرف)' : ''}`, v: `−${m2(conv)} ${oc}`, s: RED });
    offAfter = sumAmounts([offBefore, `-${conv}`]);
    if (sign(offAfter) < 0 && sign(offBefore) >= 0) offErr = `المبلغ أكبر من رصيده لدينا، وسيصبح عليه ${m2(abs(offAfter))} ${oc}.`;
  } else if (O) {
    offLines.push({ k: `سلّمناه${needRate ? ' (بعد سعر الصرف)' : ''}`, v: `−${m2(conv)} ${oc}`, s: RED });
    offAfter = sumAmounts([offBefore, `-${conv}`]);
  }
  if ((needRate && !/[1-9]/.test(rate)) || (curMismatch && !/[1-9]/.test(inRate))) offErr = 'أدخل سعر الصرف.';
  if (twoOffices) offErr = 'الحوالة بين مكتبين غير متاحة حالياً.';
  const offDelta = sumAmounts([offAfter, `-${offBefore}`]);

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
    if (!cls) repError = 'على الزبون دين قديم ودين مؤقت. اختر أي دين يُسدَّد.';
    else if (!inAccount) repError = `اختر الحساب الذي دخلت عليه الدفعة، بعملة الدين (${D.map((d) => d.currency).join('، ')}).`;
    else if (!positive(repBefore)) repError = `لا يوجد على الزبون ${cls === 'legacy' ? 'دين قديم' : 'دين مؤقت'} بـ ${fromCur}. اختر حساباً بعملة الدين (${D.map((d) => d.currency).join('، ')}).`;
    else if (!positive(fa)) repError = 'أدخل المبلغ المسدَّد.';
    else if (sumAmounts([repBefore, `-${fa}`]).startsWith('-')) repError = `المبلغ أكبر من ${clsName} (${m2(repBefore)} ${fromCur}).`;
  }
  const repAfterRaw = sumAmounts([repBefore, `-${fa}`]);

  /** تغيّر الزبون في «استلمنا من»: يرجع النموذج إلى حوالة عادية مستلمة كاملة. */
  const resetDebt = () => {
    setKind('normal');
    setRecvState('full');
    setDebtClass('');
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
        name: c.name, phone: c.phone, debt: c.debts.length || c.legacy.length ? 'عليه دين' : '',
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
      [`${p}HintStyle`]: needName ? { color: 'var(--c-out)', fontWeight: 500 } : {},
      [`${p}IsWalk`]: !registered,
      [`${p}Phone`]: phone,
      [`${p}OnPhone`]: (e: { target: { value: string } }) => setPhone(e.target.value),
    };
  };

  const custName = fromName.trim() || 'زبون عابر';
  const sumRows: any[] = [
    { k: 'استلمنا', v: offBal ? 'من رصيد المكتب' : isNone ? 'لم نستلم شيئاً' : `+${m2(fa)} ${fromCur}`, s: offBal || isNone ? {} : GREEN },
  ];
  if (offIn && hasPct) sumRows.push({ k: `عمولة من ${FO?.name ?? ''}`, v: `${m2(comm)} ${fromCur}`, s: BLUE });
  sumRows.push({ k: 'سلّمنا', v: showDeliver ? `−${m2(ta)} ${toCur}` : 'لا يوجد تسليم', s: showDeliver ? RED : {} });
  if (O) sumRows.push({ k: `رصيد ${O.name}`, v: `${m2(abs(offAfter))} ${oc} ← ${m2(abs(offBefore))} ${oc}`, s: balCol(offAfter), hasSide: true, side: side(offAfter), sidePill: sidePill(offAfter) });
  if (hasDebt) sumRows.push({ k: `دين على ${custName}`, v: `+${m2(finalAmt)} ${finalCur}`, s: YELLOW });
  if (repay) sumRows.push({ k: `سداد دين ${custName}`, v: `−${m2(fa)} ${fromCur}`, s: GREEN });
  if (!repay && hasProfit) sumRows.push({ k: 'الربح (للمعلومة)', v: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'}`, s: TEAL });
  const moves: any[] = [];
  if (showRecv) moves.push({ t: 'دخول', where: inAccount?.title ?? '—', amt: `+${m2(fa)} ${fromCur}`, sym: '+', dot: { background: 'var(--c-badge-ok-bg)', color: 'var(--c-in)' } });
  if (showDeliver) moves.push({ t: 'خروج', where: outAccount?.title ?? '—', amt: `−${m2(ta)} ${toCur}`, sym: '−', dot: { background: 'var(--c-badge-bad-bg)', color: 'var(--c-out)' } });
  if (O) moves.push({ t: 'رصيد المكتب', where: `كشف ${O.name}`, amt: `${sign(offDelta) >= 0 ? '+' : '−'}${m2(abs(offDelta))} ${oc}`, sym: 'م', dot: { background: 'var(--c-info-bg)', color: 'var(--c-info)' } });
  if (hasDebt) moves.push({ t: 'دين', where: `ملف ${custName}`, amt: `+${m2(finalAmt)} ${finalCur}`, sym: 'د', dot: { background: 'var(--c-badge-warn-bg)', color: 'var(--c-warn)' } });
  if (repay) moves.push({ t: 'سداد', where: `ملف ${custName}`, amt: `−${m2(fa)} ${fromCur}`, sym: 'د', dot: { background: 'var(--c-badge-ok-bg)', color: 'var(--c-in)' } });
  if (!repay && hasProfit) {
    moves.push({ t: 'ربح', where: 'للمعلومة فقط · لا يغيّر أي رصيد', amt: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'} · خارج رأس المال`, sym: '★', dot: { background: 'var(--c-teal-bg)', color: 'var(--c-teal)' } });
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
        debtClass: repay && cls ? cls : undefined,
        received: recv,
        total: hasDebt ? total : undefined,
        debtRate: debtIsEgp ? debtRate : undefined,
        from: fromOffice
          ? { officeId: FO?.id, accountId: (showRecv && fromAcc) || undefined, amount: showRecv ? fromAmt : undefined }
          : { customerId: fromCust ?? undefined, name: fromName, phone: fromPhone, accountId: (showRecv && fromAcc) || undefined, amount: showRecv ? fromAmt : undefined },
        to: !showDeliver ? {}
          : toOffice ? { officeId: TO?.id, accountId: toAcc || undefined, amount: toAmt }
            : { customerId: toCust ?? undefined, name: toName, phone: toPhone, accountId: toAcc || undefined, amount: toAmtRo ? undefined : toAmt },
        officeMode: fromOffice ? offMode : undefined,
        officeUse: offIn ? offUse : undefined,
        officeInRate: curMismatch ? offInRate : undefined,
        officeRate: needRate ? offRate : undefined,
        profit: repay ? undefined : profit,
        notes,
      });
      const fromLabel = fromOffice ? FO?.name ?? '' : fromName.trim();
      const toLabel = toOffice ? TO?.name ?? '' : toName.trim();
      const got = offBal ? `خصم من رصيد «${fromLabel}»` : isNone ? 'لم نستلم شيئاً' : `استلمنا ${m2(fa)} ${fromCur} من «${fromLabel}»`;
      const summary = repay
        ? `سداد ${clsName}: استلمنا ${m2(fa)} ${fromCur} من «${fromLabel}».`
        : !showDeliver ? `${got}، والصافي كله أُضيف لرصيده.`
          : `${got}، وسلّمنا ${m2(ta)} ${toCur} إلى «${toLabel}».${hasDebt ? ` سُجّل على «${fromLabel}» دين ${m2(finalAmt)} ${finalCur}.` : ''}`;
      // نموذج نظيف للحوالة التالية
      setFromName(''); setFromPhone(''); setFromAmt(''); setToName(''); setToPhone(''); setToAmt(''); setProfit(''); setNotes('');
      setFromCust(null); setToCust(null); setTotal(''); resetDebt(); setOffRate(''); setOffInRate('');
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
    // المكتب
    fromParty: fromOffice ? 'on' : '', toParty: toOffice ? 'on' : '', fromIsParty: fromOffice, toIsParty: toOffice,
    setFromParty: () => { setFromKind('office'); resetDebt(); touch(); }, setFromCustomer: () => { setFromKind('customer'); touch(); },
    setToParty: () => { setToKind('office'); touch(); }, setToCustomer: () => { setToKind('customer'); touch(); },
    offNames: offices.map((o) => ({ id: o.id, name: o.name })), noOffices: !offices.length,
    fromOff: FO?.id ?? '', toOff: TO?.id ?? '', fromOffName: FO?.name ?? '',
    onFromOff: (e: { target: { value: string } }) => { setFromOff(e.target.value); touch(); },
    onToOff: (e: { target: { value: string } }) => { setToOff(e.target.value); touch(); },
    fromOffHref: `/offices?o=${FO?.id ?? ''}`, toOffHref: `/offices?o=${TO?.id ?? ''}`, offBoxHref: `/offices?o=${O?.id ?? ''}`,
    fOffBal: `${m2(abs(FO?.balance ?? '0'))} ${FO?.currency ?? ''}`, fOffBalStyle: balCol(FO?.balance ?? '0'), fOffCur: FO?.currency ?? '',
    fOffLine: balLine(FO?.balance ?? '0'), fOffSideText: balText(FO?.balance ?? '0'),
    fOffPct: `${pctEff}%`, fOffPctNote: viaPP ? 'نسبة ثابتة للمكتب · تُعدَّل من صفحة المكاتب' : 'لا عمولة · العمولة على التحويل عبر PayPal فقط',
    tOffBal: `${m2(abs(TO?.balance ?? '0'))} ${TO?.currency ?? ''}`, tOffBalStyle: balCol(TO?.balance ?? '0'),
    tOffLine: balLine(TO?.balance ?? '0'), tOffSideText: balText(TO?.balance ?? '0'), showToStrip: toOffice && !fromOffice && !!TO,
    omIn: offMode === 'in' ? 'on' : '', omBal: offMode === 'bal' ? 'on' : '',
    setOmIn: () => { setOffMode('in'); touch(); }, setOmBal: () => { setOffMode('bal'); touch(); },
    showOffIn: offIn, showFromBal: offBal, hasComm: offIn && hasPct, noComm: offIn && !hasPct,
    grossFmt: m2(gross), commFmt: m2(comm), netFmt: m2(net),
    curMismatch, inRateLbl: `سعر الصرف (${fromCur} لكل 1 ${FO?.currency ?? ''})`, offInRate,
    onOffInRate: (e: { target: { value: string } }) => { setOffInRate(e.target.value); touch(); },
    hasInRate: /[1-9]/.test(inRate), inRateFmt: m2(inRate), netOffFmt: m2(netOff),
    ouAll: offUse === 'all' ? 'on' : '', ouPart: offUse === 'part' ? 'on' : '', ouBal: offUse === 'bal' ? 'on' : '',
    setOuAll: () => { setOffUse('all'); touch(); }, setOuPart: () => { setOffUse('part'); touch(); }, setOuBal: () => { setOffUse('bal'); touch(); },
    needRate, offCurX, offRate, onOffRate: (e: { target: { value: string } }) => { setOffRate(e.target.value); touch(); },
    offRateFmt: /[1-9]/.test(rate) ? m2(rate) : '—', convFmt: m2(conv), hasRate: /[1-9]/.test(rate), noRate: !/[1-9]/.test(rate),
    rateLbl: `سعر الصرف (${toCur} لكل 1 ${offCurX})`,
    showOffBox, offBoxName: O?.name ?? '', offLines,
    offBefore: `${m2(abs(offBefore))} ${oc}`, offAfter: `${m2(abs(offAfter))} ${oc}`, offAfterSide: side(offAfter), offAfterPill: sidePill(offAfter), offAfterStyle: balCol(offAfter), offErr,
    curList: CURRENCIES, onTotalCur: () => undefined,
    number, at, atMax: nowLocal(), onAt: (e: { target: { value: string } }) => { setAt(e.target.value); touch(); },
    notes, onNotes: (e: { target: { value: string } }) => setNotes(e.target.value),
    save, busy: busy || !accounts, done,
    errors: errors.length ? errors : twoOffices ? ['الحوالة بين مكتبين غير متاحة حالياً.'] : overdraft ? [`المبلغ أكبر من رصيد حساب المصدر (${m2(available)} ${toCur}).`] : [],
    groups,
    // استلمنا من
    fromCustomer: fromOffice ? '' : 'on', fromIsCustomer: !fromOffice, fromWalk: !fromOffice && !fromCust, cust: custName, custHref: `/clients/${fromCust ?? ''}`,
    ...combo('f', fromName, setFromName, fromCust, setFromCust, fOpen, setFOpen, fromPhone, setFromPhone, resetDebt),
    // الدين وسداده
    showKind: isCust && hasAnyDebt,
    custDebtCells: [
      ...DT.map((d) => ({ label: 'دين مؤقت', cur: d.currency, amt: m2(d.amount) })),
      ...DL.map((d) => ({ label: 'دين قديم', cur: d.currency, amt: m2(d.amount) })),
    ],
    // اختيار الدين عند وجود النوعين، ومختار مسبقاً إذا جاء من «سداد دين» في صفحة الديون
    showClass: repay && bothClasses,
    cTemp: cls === 'temp' ? 'on' : '', cLegacy: cls === 'legacy' ? 'on' : '',
    setCTemp: () => { setDebtClass('temp'); touch(); }, setCLegacy: () => { setDebtClass('legacy'); touch(); },
    clsName,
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
    fromCur: fromCur || '—', fromAmtLbl: offIn ? (hasPct ? 'المبلغ المحوَّل (قبل العمولة)' : 'المبلغ المحوَّل') : isPart ? 'المبلغ الذي دفعه الزبون' : repay ? 'المبلغ المسدَّد' : 'المبلغ المستلم',
    fromAmtHint: offIn ? (hasPct ? 'العمولة تُخصم من المبلغ كله' : viaPP || !inAccount ? 'نسبة المكتب 0%' : 'بدون عمولة لأن الحساب ليس PayPal') : 'الصافي بعد رسوم المنصة', fromAmtFmt: m2(fa),
    // سلّمنا إلى
    toCustomer: toOffice ? '' : 'on', toIsCustomer: !toOffice, showDeliver, noDeliver: !showDeliver,
    noDeliverText: repay ? 'سداد دين: لا يوجد تسليم في هذه العملية.' : `لا يوجد تسليم: الصافي كله يُضاف لرصيد ${FO?.name ?? ''} لدينا.`,
    ...combo('t', toName, setToName, toCust, setToCust, tOpen, setTOpen, toPhone, setToPhone),
    toAcc, onToAcc: (e: { target: { value: string } }) => {
      setToAcc(e.target.value);
      if (isPart) keepInCurrency(accounts?.find((a) => a.id === e.target.value)?.currency ?? '');
      touch();
    },
    toAmtRo, toAmtEd: !toAmtRo, toAmtShown: toAmtRo ? m2(netOff) : toAmt, onToAmt: (e: { target: { value: string } }) => { setToAmt(e.target.value); touch(); },
    toAmtHint: toAmtRo ? (hasPct ? 'يساوي الصافي بعد العمولة' : 'يساوي المبلغ المحوَّل')
      : `${offIn && offUse === 'part' ? 'الباقي من الصافي يُضاف لرصيد المكتب' : ''}${offIn && offUse === 'part' && outAccount ? ' · ' : ''}${outAccount ? `الرصيد المتاح ${m2(available)} ${toCur}` : ''}`, toCur: toCur || '—', toAmtFmt: m2(ta),
    // الربح
    showProfit: !repay, profit, onProfit: (e: { target: { value: string } }) => { setProfit(e.target.value); touch(); }, profitError,
    profitUnit: hasUsdt ? 'USDT' : 'USD', profitDest: hasUsdt ? 'ربح USDT (للمعلومة)' : 'ربح USD (للمعلومة)',
    profitWhy: hasUsdt ? 'في الحوالة USDT، فالربح بالـ USDT' : 'لا يوجد USDT في الحوالة، فالربح بالدولار',
    hasDiff, diffFmt: m2(sumAmounts([fa, `-${ta}`])),
    sumRows, moves,
    limitWarns: [
      ...(showRecv && fromAcc ? limitWarnings(limits, fromAcc, 'in', fa) : []),
      ...(showDeliver && toAcc ? limitWarnings(limits, toAcc, 'out', ta) : []),
    ],
  };
  return <TransferView vm={vm} />;
}
