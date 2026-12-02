/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/portal.css';
import '../../styles/portal-extra.css';
import { PortalView } from './PortalView';

// صفحة المكتب الخارجية (4هـ، لوحة OfficePortal.dc.html): للعرض فقط، بلا تسجيل دخول، بالرمز الذي في الرابط.
// الخادم يرسل الصافي فقط: لا نسبة العمولة ولا المبلغ قبل الخصم. اسم المستلم وسعر الصرف يظهران (قرار 02/12/2026).

interface Move {
  kind: 'in' | 'out';
  date: string;
  number: string;
  /** بعملة حساب المكتب. */
  amount: string;
  /** المبلغ بعملة أخرى وسعر صرفه، إن وُجد. */
  other: string | null;
  otherCurrency: string | null;
  rate: string | null;
  /** اسم الجهة فقط: PayPal، بنك فلسطين… */
  via: string | null;
  /** المستلم، إذا سلّمنا لغير المكتب من رصيده. */
  party: string | null;
}
interface PortalData {
  name: string;
  currency: string;
  openingBalance: string;
  openingDate: string;
  balance: string;
  today: string;
  updated: string;
  moves: Move[];
}

const fd = (d: string) => (d ? d.split('-').reverse().join('/') : '');
/** المبلغ بلا إشارة: الجهة تُكتب بجانبه (له / عليه). */
const fmt = (value: string) => formatAmount(value.replace('-', ''));
const sign = (value: string) => (!/[1-9]/.test(value) ? 0 : value.startsWith('-') ? -1 : 1);
const side = (value: string) => (sign(value) > 0 ? 'له' : sign(value) < 0 ? 'عليه' : '');

export function Portal() {
  const { token = '' } = useParams();
  const [data, setData] = useState<PortalData | null>(null);
  const [failed, setFailed] = useState('');
  const [bsFrom, setBsFrom] = useState('');
  const [bsTo, setBsTo] = useState('');
  const [bsQ, setBsQ] = useState('');
  const [bsDesc, setBsDesc] = useState(false);

  useEffect(() => {
    document.title = 'كشف حساب · مكتب المدينة';
    let alive = true;
    api<PortalData>('POST', '/api/portal', { token })
      .then((result) => { if (alive) { setData(result); document.title = `كشف حساب ${result.name} · مكتب المدينة`; } })
      .catch((caught: unknown) => {
        if (alive) setFailed(caught instanceof Error && caught.message ? caught.message : 'هذه الصفحة غير متاحة حالياً. للاستفسار تواصلوا مع مكتب المدينة.');
      });
    return () => { alive = false; };
  }, [token]);

  if (!data) {
    return <PortalView vm={{ ready: false, closed: !!failed, message: failed || 'جارٍ التحميل…', bsPresets: [], bsRows: [] }} />;
  }

  const today = data.today;
  const month = today.slice(0, 7);
  const lastMonthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const PRE: [string, string, string][] = [
    ['كل الفترة', '', ''],
    ['هذا الشهر', `${month}-01`, today],
    ['الشهر الماضي', `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd],
  ];
  let running = data.openingBalance;
  const L = data.moves.map((t) => {
    const delta = t.kind === 'in' ? t.amount : `-${t.amount}`;
    running = sumAmounts([running, delta]);
    return {
      ...t, delta, bal: running,
      l1: t.kind === 'in' ? 'حوالة واردة · أُضيفت لرصيدكم' : t.party ? `حوالة صادرة · سلّمنا عنكم إلى ${t.party}` : 'حوالة صادرة · سلّمناكم',
      l2: `رقم العملية ${t.number} · الحساب: ${t.via ?? '—'}${t.other ? ` · ${formatAmount(t.other)} ${t.otherCurrency} بسعر ${t.rate}` : ''}`,
    };
  });
  const before = bsFrom ? L.filter((t) => t.date < bsFrom) : [];
  const openBal = !bsFrom ? data.openingBalance : before.length ? before[before.length - 1]!.bal : bsFrom > data.openingDate ? data.openingBalance : '0';
  const inRange = L.filter((t) => (!bsFrom || t.date >= bsFrom) && (!bsTo || t.date <= bsTo));
  const closeBal = inRange.length ? inRange[inRange.length - 1]!.bal : openBal;
  const query = bsQ.trim().toLowerCase();
  const found = inRange.filter((t) => !query || `${t.l1} ${t.l2}`.toLowerCase().includes(query));
  const shown = bsDesc ? [...found].reverse() : found;
  const total = (list: typeof L, negative: boolean) => sumAmounts(list.filter((t) => t.delta.startsWith('-') === negative).map((t) => t.amount));
  const openDate = fd(bsFrom && bsFrom > data.openingDate ? bsFrom : data.openingDate);

  const vm: any = {
    ready: true,
    name: data.name, updated: data.updated,
    balLabel: sign(data.balance) > 0 ? 'رصيدكم لدينا' : sign(data.balance) < 0 ? 'المستحق عليكم' : 'الرصيد',
    bal: `${fmt(data.balance)} ${data.currency}`,
    hasFlash: false, flash: '', bsExcel: () => undefined, bsPdf: () => undefined,
    bsName: data.name, bsCur: data.currency, bsRange: `${bsFrom ? fd(bsFrom) : 'بداية الحساب'} – ${bsTo ? fd(bsTo) : 'اليوم'}`,
    bsFrom, bsTo, bsQ, today,
    bsOnFrom: (e: { target: { value: string } }) => setBsFrom(e.target.value),
    bsOnTo: (e: { target: { value: string } }) => setBsTo(e.target.value),
    bsOnQ: (e: { target: { value: string } }) => setBsQ(e.target.value),
    bsPresets: PRE.map(([label, from, to]) => {
      const on = bsFrom === from && bsTo === to;
      return { label, cls: `chipf${on ? ' on' : ''}`, pressed: on ? 'true' : 'false', go: () => { setBsFrom(from); setBsTo(to); } };
    }),
    bsSortLabel: bsDesc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً', bsToggleSort: () => setBsDesc((v) => !v),
    bsSearching: !!query,
    bsOpenDate: openDate, bsOpenBal: fmt(openBal), bsOpenSide: side(openBal),
    bsRows: shown.map((t) => ({
      d: fd(t.date), l1: t.l1, l2: t.l2, l3: '', hasL3: false,
      dr: t.delta.startsWith('-') ? fmt(t.amount) : '', cr: t.delta.startsWith('-') ? '' : fmt(t.amount), bal: fmt(t.bal), side: side(t.bal),
    })),
    bsEmpty: !shown.length, bsDr: fmt(total(shown, true)), bsCr: fmt(total(shown, false)),
    bsCount: shown.length === 0 ? 'لا حركات' : shown.length === 1 ? 'حركة واحدة' : shown.length === 2 ? 'حركتان' : shown.length <= 10 ? `${shown.length} حركات` : `${shown.length} حركة`,
    bsClose: fmt(closeBal), bsCloseSide: side(closeBal), bsCloseDate: fd(bsTo || today),
    // ملخص الفترة: على كل حركات الفترة، لا على نتائج البحث
    sumOpenAmt: fmt(openBal), sumOpenSide: side(openBal), sumCr: fmt(total(inRange, false)), sumDr: fmt(total(inRange, true)),
    sumClose: `${fmt(closeBal)} ${data.currency}`, sumCloseSide: side(closeBal),
  };
  return <PortalView vm={vm} />;
}
