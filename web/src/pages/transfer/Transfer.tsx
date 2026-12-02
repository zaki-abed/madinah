/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/transfer.css';
import { errorMessage } from '../accounts/data';
import { TransferView } from './TransferView';

// شاشة «حوالة جديدة» (لوحة Transfer.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// كل طرف زبون عابر (بالاسم) أو زبون مسجّل من قائمة الزبائن (4أ). الدين وسداده في 4ب والمكتب في 4د،
// وأقسامها في العرض مخفية الآن (قيمها هنا ثابتة).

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
  debts: { currency: string }[];
}

const CURRENCIES = ['USD', 'USDT', 'ILS', 'JOD', 'EGP', 'EUR'];
const NAMES: Record<string, string> = { USD: 'دولار أمريكي', USDT: 'تيثر', ILS: 'شيكل', JOD: 'دينار أردني', EGP: 'جنيه مصري', EUR: 'يورو' };
const GREEN = { color: '#136A43' };
const RED = { color: '#A3291D' };
const TEAL = { color: '#0A5F56' };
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

/** القيم الثابتة لأقسام 4ب و4د (المكتب، الدين وسداده): مخفية الآن. */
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
  showKind: false, custDebtCells: [], kNormal: '', kRepay: '', setKNormal: () => undefined, setKRepay: () => undefined,
  showRecvQ: false, rFull: 'on', rPart: '', rNone: '', setFull: () => undefined, setPart: () => undefined, setNone: () => undefined,
  showNone: false, isPart: false, isNone: false, showTotal: false, total: '', onTotal: () => undefined, totalCur: 'USD', onTotalCur: () => undefined,
  totalFmt: '', remainFmt: '', curList: CURRENCIES,
  hasDebt: false, debtIsEgp: false, debtRate: '', onDebtRate: () => undefined, debtFinal: '', debtFinalCur: '', debtBefore: '', debtAfter: '', debtError: '',
  isRepay: false, repBefore: '', repAfter: '', repError: '',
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
  const fa = num(fromAmt);
  const ta = num(toAmt);
  const touch = () => {
    setErrors([]);
    setDone('');
  };

  // الربح: بـ USDT إن كان في أحد الطرفين USDT، وإلا بالدولار
  const hasUsdt = fromCur === 'USDT' || toCur === 'USDT';
  const profitText = profit.replace(/[,\s]/g, '');
  const profitError = profitText.startsWith('-') ? 'الربح لا يمكن أن يكون سالباً.' : '';
  const pv = num(profit);
  const hasProfit = /[1-9]/.test(pv);
  const hasDiff = fromCur === 'USDT' && toCur === 'USDT';

  // التسليم لا يتجاوز رصيد الحساب (مع ما دخل عليه في الحوالة نفسها)
  const available = outAccount ? (inAccount?.id === outAccount.id ? sumAmounts([outAccount.balance, fa]) : outAccount.balance) : '0';
  const overdraft = !!outAccount && /[1-9]/.test(ta) && sumAmounts([available, `-${ta}`]).startsWith('-');

  /** حقل الزبون في كل طرف: بحث في قائمة الزبائن بالاسم أو الجوال، أو استعمال الاسم المكتوب كزبون عابر. */
  const combo = (
    p: 'f' | 't', text: string, setText: (v: string) => void, custId: string | null, setCust: (v: string | null) => void,
    open: boolean, setOpen: (v: boolean) => void, phone: string, setPhone: (v: string) => void,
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
      [`${p}OnQ`]: (e: { target: { value: string } }) => { setText(e.target.value); setCust(null); setOpen(true); touch(); },
      [`${p}Open`]: () => setOpen(true),
      [`${p}Blur`]: (e: { currentTarget: Node; relatedTarget: Node | null }) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); },
      [`${p}Show`]: open,
      [`${p}Matches`]: matches.map((c) => ({
        name: c.name, phone: c.phone, debt: c.debts.length ? 'عليه دين' : '',
        pick: () => { setCust(c.id); setText(c.name); setOpen(false); touch(); },
      })),
      [`${p}NoMatch`]: !matches.length,
      [`${p}UseWalk`]: () => { if (!query) return; setCust(null); setOpen(false); },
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

  const sumRows: any[] = [
    { k: 'استلمنا', v: `+${m2(fa)} ${fromCur}`, s: GREEN },
    { k: 'سلّمنا', v: `−${m2(ta)} ${toCur}`, s: RED },
  ];
  if (hasProfit) sumRows.push({ k: `الربح ← ${hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية'}`, v: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'}`, s: TEAL });
  const moves: any[] = [
    { t: 'دخول', where: inAccount?.title ?? '—', amt: `+${m2(fa)} ${fromCur}`, sym: '+', dot: { background: '#E2F4EC', color: '#136A43' } },
    { t: 'خروج', where: outAccount?.title ?? '—', amt: `−${m2(ta)} ${toCur}`, sym: '−', dot: { background: '#FBE7E5', color: '#A3291D' } },
  ];
  if (hasProfit) {
    moves.push({ t: 'ربح', where: hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية', amt: `+${m2(pv)} ${hasUsdt ? 'USDT' : 'USD'} · خارج رأس المال`, sym: '★', dot: { background: '#DDF5F2', color: '#0A5F56' } });
  }

  const groups = CURRENCIES.map((currency) => ({
    label: `${currency} — ${NAMES[currency]}`,
    accs: (accounts ?? []).filter((a) => a.currency === currency).map((a) => ({ id: a.id, name: a.title })),
  })).filter((g) => g.accs.length > 0);

  async function save() {
    if (busy) return;
    setBusy(true);
    setDone('');
    try {
      const result = await api<{ number: string }>('POST', '/api/transfers', {
        at,
        from: { customerId: fromCust ?? undefined, name: fromName, phone: fromPhone, accountId: fromAcc || undefined, amount: fromAmt },
        to: { customerId: toCust ?? undefined, name: toName, phone: toPhone, accountId: toAcc || undefined, amount: toAmt },
        profit,
        notes,
      });
      const summary = `استلمنا ${m2(fa)} ${fromCur} من «${fromName.trim()}»، وسلّمنا ${m2(ta)} ${toCur} إلى «${toName.trim()}».`;
      // نموذج نظيف للحوالة التالية
      setFromName(''); setFromPhone(''); setFromAmt(''); setToName(''); setToPhone(''); setToAmt(''); setProfit(''); setNotes('');
      setFromCust(null); setToCust(null);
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
    fromCustomer: 'on', fromIsCustomer: true, fromWalk: !fromCust, cust: fromName.trim() || 'زبون عابر',
    ...combo('f', fromName, setFromName, fromCust, setFromCust, fOpen, setFOpen, fromPhone, setFromPhone),
    showRecv: true, fromAcc, onFromAcc: (e: { target: { value: string } }) => { setFromAcc(e.target.value); touch(); },
    fromAmt, onFromAmt: (e: { target: { value: string } }) => { setFromAmt(e.target.value); touch(); },
    fromCur: fromCur || '—', fromAmtLbl: 'المبلغ المستلم', fromAmtHint: 'الصافي بعد رسوم المنصة', fromAmtFmt: m2(fa),
    // سلّمنا إلى
    toCustomer: 'on', toIsCustomer: true, showDeliver: true, noDeliver: false, noDeliverText: '',
    ...combo('t', toName, setToName, toCust, setToCust, tOpen, setTOpen, toPhone, setToPhone),
    toAcc, onToAcc: (e: { target: { value: string } }) => { setToAcc(e.target.value); touch(); },
    toAmtRo: false, toAmtEd: true, toAmtShown: toAmt, onToAmt: (e: { target: { value: string } }) => { setToAmt(e.target.value); touch(); },
    toAmtHint: outAccount ? `الرصيد المتاح ${m2(available)} ${toCur}` : '', toCur: toCur || '—', toAmtFmt: m2(ta),
    // الربح
    showProfit: true, profit, onProfit: (e: { target: { value: string } }) => { setProfit(e.target.value); touch(); }, profitError,
    profitUnit: hasUsdt ? 'USDT' : 'USD', profitDest: hasUsdt ? 'صندوق ربح USDT' : 'الأرباح العادية',
    profitWhy: hasUsdt ? 'في الحوالة USDT، فالربح بالـ USDT' : 'لا يوجد USDT في الحوالة، فالربح بالدولار',
    hasDiff, diffFmt: m2(sumAmounts([fa, `-${ta}`])),
    sumRows, moves,
  };
  return <TransferView vm={vm} />;
}
