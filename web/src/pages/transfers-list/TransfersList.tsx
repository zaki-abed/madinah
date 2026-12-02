/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/transfers-list.css';
import { errorMessage } from '../accounts/data';
import { TransfersListView } from './TransfersListView';

// شاشة «الحوالات» (لوحة TransfersList.dc.html): سجل الحوالات والنقل الداخلي، والإلغاء مع سبب إلزامي.
// المنطق منقول من منطق اللوحة بنفس الأسماء. لا تعديل ولا حذف: التصحيح بالإلغاء ثم إدخال عملية جديدة.
// الأطراف زبائن مسجّلون أو عابرون أو مكاتب. الدين وسداده وأثر الحوالة على رصيد المكتب تظهر على العملية.

interface Side {
  /** معرّف الزبون المسجّل، أو null للزبون العابر. */
  customerId: string | null;
  /** معرّف المكتب إن كان الطرف مكتباً. */
  officeId: string | null;
  name: string | null;
  phone: string | null;
  amount: string;
  currency: string;
  account: string;
  provider: string;
}

interface Operation {
  id: string;
  number: string;
  kind: 'tr' | 'int';
  date: string;
  time: string;
  by: string | null;
  profit: string | null;
  profitCurrency: string | null;
  notes: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  in: Side | null;
  out: Side | null;
  discount: string | null;
  /** حركة الدين المربوطة بالعملية: دين على الزبون، أو سداد دين. */
  debt: {
    kind: 'debt' | 'pay';
    customerId: string;
    name: string;
    phone: string;
    amount: string;
    currency: string;
    total: string | null;
    sourceAmount: string | null;
    sourceCurrency: string | null;
    rate: string | null;
  } | null;
  /** أثر الحوالة على رصيد المكتب: الإضافة (الصافي بعد العمولة) والخصم (ما سلّمناه)، بعملة المكتب. */
  office: {
    id: string;
    name: string;
    currency: string;
    in: { amount: string; gross: string; grossCurrency: string; pct: string; commission: string; rate: string | null } | null;
    out: { amount: string; source: string; sourceCurrency: string; rate: string | null } | null;
  } | null;
}

interface ListData {
  today: string;
  rows: Operation[];
  todayRows: Operation[];
  providers: string[];
}

type Range = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
type Kind = 'all' | 'tr' | 'int';

const CURRENCIES = ['USD', 'ILS', 'EGP', 'EUR', 'JOD', 'USDT'];
const STRIKE = { textDecoration: 'line-through', color: '#4A5A70' };
const m2 = (value: string) => formatAmount(value);
const showDate = (iso: string) => iso.split('-').reverse().join('/');
const isPositive = (value: string | null) => !!value && !value.startsWith('-') && /[1-9]/.test(value);
const profitDest = (currency: string | null) => (currency === 'USDT' ? 'صندوق ربح USDT' : 'الأرباح العادية');

/** مجاميع جهة (الدخل أو الخرج) لكل عملة، بدون الملغاة والنقل الداخلي. */
function sums(list: Operation[], side: 'in' | 'out'): string[] {
  const byCurrency = new Map<string, string[]>();
  for (const row of list) {
    if (row.cancelReason !== null || row.kind === 'int') continue;
    const part = row[side];
    if (!part) continue;
    byCurrency.set(part.currency, [...(byCurrency.get(part.currency) ?? []), part.amount]);
  }
  return [...byCurrency.keys()]
    .sort((a, b) => CURRENCIES.indexOf(a) - CURRENCIES.indexOf(b))
    .map((currency) => `${m2(sumAmounts(byCurrency.get(currency)!))} ${currency}`);
}

export function TransfersList() {
  const [data, setData] = useState<ListData | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [q, setQ] = useState('');
  const [party, setParty] = useState('');
  const [plat, setPlat] = useState('');
  const [cur, setCur] = useState('');
  const [date, setDate] = useState<Range>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filter, setFilter] = useState<Kind>('all');
  const [showCancelled, setShowCancelled] = useState(false);
  const [shown, setShown] = useState(20);
  const [cId, setCId] = useState<string | null>(null);
  const [cReason, setCReason] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ range: date });
    if (date === 'custom') {
      if (from) params.set('from', from);
      if (to) params.set('to', to);
    }
    try {
      setData(await api<ListData>('GET', `/api/transfers?${params}`));
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, [date, from, to]);

  useEffect(() => {
    document.title = 'الحوالات · مكتب المدينة';
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const all = data?.rows ?? [];
  const today = data?.todayRows ?? [];
  const todayLive = today.filter((r) => r.cancelReason === null);
  const text = q.trim().toLowerCase();
  const list = all.filter((r) => {
    if (filter !== 'all' && r.kind !== filter) return false;
    if (!showCancelled && r.cancelReason !== null) return false;
    // طرف الحوالة زبون مسجّل أو عابر أو مكتب، والنقل الداخلي بلا طرف
    const sides = r.kind === 'tr' ? [r.in, r.out].filter((side) => side !== null) : [];
    if (party === '@office' && !r.office) return false;
    if (party.startsWith('o:') && r.office?.id !== party.slice(2)) return false;
    if (party === '@walk' && !sides.some((side) => !side.customerId && !side.officeId)) return false;
    if (party === '@customer' && !r.debt && !sides.some((side) => !!side.customerId)) return false;
    if (plat && r.in?.provider !== plat && r.out?.provider !== plat) return false;
    if (cur && r.in?.currency !== cur && r.out?.currency !== cur) return false;
    if (text) {
      const hay = [r.number, r.in?.name, r.out?.name, r.debt?.name, r.office?.name, r.in?.phone, r.out?.phone, r.debt?.phone, r.in?.account, r.out?.account].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
  const shownN = Math.min(shown, list.length);
  const hiddenC = all.filter((r) => r.cancelReason !== null).length;

  const rows = list.slice(0, shownN).map((r) => {
    const x = r.cancelReason !== null;
    const isInt = r.kind === 'int';
    let pAmt = '';
    let pNote = '';
    let pStyle: Record<string, string | number> = {};
    if (isPositive(r.profit)) {
      pAmt = `+${m2(r.profit!)} ${r.profitCurrency}`;
      pNote = `ربح صافي · ${profitDest(r.profitCurrency)}`;
      pStyle = { color: '#136A43', fontWeight: 600 };
    } else if (isInt && isPositive(r.discount)) {
      pAmt = `${m2(r.discount!)} ${r.out?.currency ?? ''}`;
      pNote = 'خصم · ليس ربحاً';
    } else if (isInt) {
      pAmt = '—';
      pNote = 'بدون خصم';
    }
    if (x) pStyle = STRIKE;
    // «لم نستلم شيئاً»: لا حركة دخول، والطرف هو الزبون صاحب الدين
    const fromId = r.in?.customerId ?? r.debt?.customerId ?? null;
    const debtText = !r.debt ? ''
      : r.debt.kind === 'pay' ? `سداد دين ${m2(r.debt.amount)} ${r.debt.currency}`
        : `دين ${m2(r.debt.amount)} ${r.debt.currency}${r.debt.rate ? ` · ${m2(r.debt.sourceAmount!)} ${r.debt.sourceCurrency} بسعر ${r.debt.rate}` : ''}`;
    // المكتب: «خصم من رصيده» بلا حركة دخول، و«كله يُضاف لرصيده» بلا حركة خروج. الطرف الناقص هو رصيد المكتب.
    const off = r.office;
    const fromOff = !!off && (!!r.in?.officeId || (!r.in && !r.debt));
    const toOff = !!off && (!!r.out?.officeId || !r.out);
    const offHref = `/offices?o=${off?.id ?? ''}`;
    const fromLinked = fromOff || !!fromId;
    const toLinked = toOff || !!r.out?.customerId;
    return {
      id: r.number, type: isInt ? 'نقل داخلي' : 'حوالة', tcls: isInt ? 'tp in' : 'tp tr',
      date: showDate(r.date), time: r.time, by: r.by ?? '—',
      fName: isInt ? 'حساب المكتب' : fromOff ? off!.name : (r.in?.name ?? r.debt?.name ?? '—'),
      fKind: isInt ? r.in?.currency : fromOff ? 'مكتب' : fromId ? 'زبون مسجّل' : 'زبون عابر',
      fLink: !isInt && fromLinked, fNoLink: isInt || !fromLinked, fHref: fromOff ? offHref : `/clients/${fromId ?? ''}`,
      tName: isInt ? 'حساب المكتب' : toOff ? off!.name : (r.out?.name ?? '—'),
      tKind: isInt ? r.out?.currency : toOff ? 'مكتب' : !r.out ? '' : r.out.customerId ? 'زبون مسجّل' : 'زبون عابر',
      tLink: !isInt && toLinked, tNoLink: isInt || !toLinked, tHref: toOff ? offHref : `/clients/${r.out?.customerId ?? ''}`,
      hasDebt: (!!r.debt || isPositive(off?.in?.commission ?? null)) && !x,
      debt: off?.in && isPositive(off.in.commission) ? `عمولة ${off.in.pct}% · ${m2(off.in.commission)} ${off.in.grossCurrency} · الصافي للمكتب ${m2(off.in.amount)} ${off.currency}` : debtText,
      inAmt: r.in ? `${m2(r.in.amount)} ${r.in.currency}` : off?.out && fromOff ? `${m2(off.out.amount)} ${off.currency}` : '—',
      inAcc: r.in?.account ?? (off?.out && fromOff ? 'رصيد المكتب' : r.debt?.kind === 'debt' ? 'لم نستلم · سُجّل ديناً' : ''),
      outAmt: r.out ? `${m2(r.out.amount)} ${r.out.currency}` : off?.in ? `${m2(off.in.amount)} ${off.currency}` : '—',
      outAcc: r.out?.account ?? (off?.in ? 'رصيد المكتب' : r.debt?.kind === 'pay' ? 'دفعة على دين' : ''),
      reason: x ? `السبب: ${r.cancelReason}` : '',
      inStyle: x ? STRIKE : { color: '#136A43' }, outStyle: x ? STRIKE : { color: '#A3291D' },
      pAmt, pNote, pStyle,
      cancelled: x, active: !x, rowCls: x ? 'cx' : '',
      show: () => setViewId(r.id),
      cancel: () => {
        setCId(r.id);
        setCReason('');
        setErr('');
      },
    };
  });

  const reset = () => setShown(20);
  const chip = <T extends string>(current: T, value: T, label: string, pick: (value: T) => void) => {
    const go = () => {
      pick(value);
      reset();
    };
    return { label, cls: current === value ? 'on' : '', pressed: current === value ? 'true' : 'false', go, pick: go };
  };

  // ملخص اليوم
  const usdtProfits = todayLive.filter((r) => isPositive(r.profit) && r.profitCurrency === 'USDT');
  const usdProfits = todayLive.filter((r) => isPositive(r.profit) && r.profitCurrency === 'USD');
  const cancelledToday = today.length - todayLive.length;
  const nUsdt = usdtProfits.length;

  const cT = all.find((r) => r.id === cId) ?? today.find((r) => r.id === cId);
  const vT = all.find((r) => r.id === viewId) ?? today.find((r) => r.id === viewId);

  async function saveCancel() {
    if (saving || !cT) return;
    if (!cReason.trim()) return setErr('اكتب سبب الإلغاء.');
    setSaving(true);
    try {
      await api('POST', `/api/transfers/${cT.id}/cancel`, { reason: cReason.trim() });
      setCId(null);
      setErr('');
      await load();
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  const sideLine = (label: string, side: Side | null, sign: string, isInt: boolean) =>
    side
      ? { k: label, amt: `${sign}${m2(side.amount)} ${side.currency}`, sub: [isInt ? null : side.name, isInt ? null : side.phone, side.account].filter(Boolean).join(' · ') }
      : null;
  const view = vT
    ? {
        id: vT.number,
        type: vT.kind === 'int' ? 'نقل داخلي' : 'حوالة',
        when: `${showDate(vT.date)} ${vT.time}`,
        cancelled: vT.cancelReason !== null,
        cancelInfo: [vT.cancelledBy, vT.cancelledAt].filter(Boolean).join(' · '),
        reason: `السبب: ${vT.cancelReason}`,
        lines: [
          sideLine(vT.kind === 'int' ? 'وصل إلى' : 'استلمنا من', vT.in, '+', vT.kind === 'int'),
          sideLine(vT.kind === 'int' ? 'خرج من' : 'سلّمنا إلى', vT.out, '−', vT.kind === 'int'),
          vT.debt
            ? {
                k: vT.debt.kind === 'pay' ? 'سداد دين' : 'دين على الزبون',
                amt: `${vT.debt.kind === 'pay' ? '−' : '+'}${m2(vT.debt.amount)} ${vT.debt.currency}`,
                sub: [vT.debt.name, vT.debt.kind === 'debt' && vT.debt.total ? `المبلغ الكلي ${m2(vT.debt.total)} ${vT.debt.sourceCurrency ?? vT.debt.currency}` : null,
                  vT.debt.rate ? `الباقي ${m2(vT.debt.sourceAmount!)} ${vT.debt.sourceCurrency} بسعر ${vT.debt.rate}` : null].filter(Boolean).join(' · '),
              }
            : null,
          vT.office?.in
            ? {
                k: 'أُضيف لرصيد المكتب', amt: `+${m2(vT.office.in.amount)} ${vT.office.currency}`,
                sub: [vT.office.name, `المحوَّل ${m2(vT.office.in.gross)} ${vT.office.in.grossCurrency}`,
                  `عمولة ${vT.office.in.pct}% = ${m2(vT.office.in.commission)} ${vT.office.in.grossCurrency}`,
                  vT.office.in.rate ? `بسعر ${vT.office.in.rate}` : null].filter(Boolean).join(' · '),
              }
            : null,
          vT.office?.out
            ? {
                k: 'خُصم من رصيد المكتب', amt: `−${m2(vT.office.out.amount)} ${vT.office.currency}`,
                sub: [vT.office.name, vT.office.out.rate ? `${m2(vT.office.out.source)} ${vT.office.out.sourceCurrency} بسعر ${vT.office.out.rate}` : null].filter(Boolean).join(' · '),
              }
            : null,
          isPositive(vT.profit) ? { k: 'ربح صافي', amt: `+${m2(vT.profit!)} ${vT.profitCurrency}`, sub: `${profitDest(vT.profitCurrency)} · خارج رأس المال` } : null,
          vT.kind === 'int' ? { k: 'الخصم', amt: isPositive(vT.discount) ? `${m2(vT.discount!)} ${vT.out?.currency ?? ''}` : '—', sub: isPositive(vT.discount) ? 'تكلفة · ليس ربحاً' : 'بدون خصم' } : null,
          { k: 'المنفّذ', v: vT.by ?? '—' },
          vT.notes ? { k: 'ملاحظات', v: vT.notes } : null,
        ].filter(Boolean),
        close: () => setViewId(null),
      }
    : null;

  const vm: any = {
    pageErr, todayIso: data?.today ?? '',
    tCount: String(todayLive.length),
    tCountNote: cancelledToday ? `${cancelledToday} ملغاة` : 'بدون ملغاة',
    tSplit: `${todayLive.filter((r) => r.kind === 'tr').length} حوالات · ${todayLive.filter((r) => r.kind === 'int').length} نقل داخلي`,
    tProfit: `+${m2(sumAmounts(usdtProfits.map((r) => r.profit!)))} USDT`,
    tProfitN: nUsdt === 0 ? 'لا توجد حوالات USDT' : nUsdt === 1 ? 'حوالة USDT واحدة' : nUsdt === 2 ? 'حوالتان USDT' : `${nUsdt} حوالات USDT`,
    // الربح بالدولار (حوالات بلا USDT) لا يُجمع مع ربح USDT: يُذكر بجانبه
    tProfitMore: usdProfits.length ? `+${m2(sumAmounts(usdProfits.map((r) => r.profit!)))} USD` : '',
    q, onQ: (e: { target: { value: string } }) => { setQ(e.target.value); reset(); },
    party, onParty: (e: { target: { value: string } }) => { setParty(e.target.value); reset(); }, officeOpts: [...new Map(all.filter((r) => r.office).map((r) => [r.office!.id, r.office!.name])).entries()].map(([id, name]) => ({ id, name })),
    plat, onPlat: (e: { target: { value: string } }) => { setPlat(e.target.value); reset(); }, platOpts: data?.providers ?? [],
    cur, onCur: (e: { target: { value: string } }) => { setCur(e.target.value); reset(); }, curOpts: CURRENCIES,
    dateChips: [
      chip(date, 'today', 'اليوم', setDate), chip(date, 'yesterday', 'أمس', setDate), chip(date, 'week', 'آخر 7 أيام', setDate),
      chip(date, 'month', 'هذا الشهر', setDate), chip(date, 'custom', 'تاريخ مخصص', setDate),
    ],
    isCustom: date === 'custom', from, to,
    onFrom: (e: { target: { value: string } }) => { setFrom(e.target.value); reset(); },
    onTo: (e: { target: { value: string } }) => { setTo(e.target.value); reset(); },
    types: [chip(filter, 'all', 'الكل', setFilter), chip(filter, 'tr', 'حوالات', setFilter), chip(filter, 'int', 'نقل داخلي', setFilter)],
    showCancelled, toggleCancelled: () => setShowCancelled((value) => !value),
    canExport: false, exportTitle: 'قريباً',
    rows, empty: !!data && !rows.length,
    countText: `معروض ${shownN} من ${list.length} حركة${!showCancelled && hiddenC ? ` · ${hiddenC} ملغاة مخفية` : ''} · المجاميع بدون الملغاة والنقل الداخلي`,
    sumIn: sums(list, 'in'), sumOut: sums(list, 'out'),
    hasMore: shownN < list.length, moreText: `عرض ${Math.min(20, list.length - shownN)} إضافية`,
    more: () => setShown(shown + 20), showAll: () => setShown(list.length),
    isCancel: !!cT, cId: cT?.number ?? '',
    cDesc: cT ? `${cT.kind === 'int' ? 'نقل داخلي' : (cT.in?.name || cT.debt?.name || cT.out?.name || 'حوالة')} · ${showDate(cT.date)}` : '',
    cReason, onReason: (e: { target: { value: string } }) => setCReason(e.target.value),
    hasErr: !!err, err, closeCancel: () => { setCId(null); setErr(''); },
    saveCancel, saving,
    view,
  };
  return <TransfersListView vm={vm} />;
}
