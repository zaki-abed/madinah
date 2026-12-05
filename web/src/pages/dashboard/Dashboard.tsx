/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { formatAmount } from '../../money';
import '../../styles/dashboard.css';
import '../../styles/dashboard-extra.css';
import { errorMessage } from '../accounts/data';
import { KN, levelOf, limitCurrencyOf, m0, PN, type LimitAccount, type LimitsData } from '../limits/shared';
import { DashboardView } from './DashboardView';

// «لوحة التحكم» (لوحة Main.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء. قراءة فقط.
// قرارات 05/12/2026: كرت خزنة USDT يعرض مجموع ما في المنصات فقط · صافي رأس المال بلا «التغير مقارنة بأول الشهر»
// · PayPal سطر مستقل برقم واحد تقريبي بالدولار · «أرباح الشهر» من خانة الربح في الحوالات، للمعلومة.
// قسم «حوالات اليوم» مخفي في اللوحة نفسها، فلا يُعرض.

interface VaultAccount { provider: string; name: string; balance: string | null }
interface Vault {
  key: string; name: string; code: string; total: string | null; converted: boolean; approx: boolean; ratesAt: string | null;
  totals: { currency: string; total: string }[];
  accounts: VaultAccount[];
  month: { in: string | null; out: string | null; approx: boolean };
}
interface DashData {
  today: string;
  vaults: Vault[];
  capital: { currency: string; name: string; acc: string; plus: string; minus: string; net: string }[];
  paypalCapital: { total: string | null; converted: boolean; approx: boolean; ratesAt: string | null; totals: { currency: string; total: string }[]; count: number };
  profits: { USDT: string; USD: string };
}

const COLORS = ['#142B4A', '#16B8A6', '#7FA3C9', '#F2B84B', '#0E7C70', '#B9E9E3', '#9FB0C6'];
const fmt = (value: string | null) => formatAmount(value ?? '0');
const isZero = (value: string | null) => Number(value ?? '0') === 0;
const countText = (n: number) => (n === 0 ? 'لا حسابات' : n === 1 ? 'حساب واحد' : n === 2 ? 'حسابان' : n <= 10 ? `${n} حسابات` : `${n} حساباً`);

/** أجزاء شريط توزيع رصيد الخزنة على حساباتها (النسب للعرض فقط، ومجموعها 100.0%). */
function share(code: string, accounts: VaultAccount[]) {
  const shown = accounts.filter((a) => Number(a.balance ?? 0) > 0).map((a) => ({ ...a, bal: Number(a.balance) }));
  const base = shown.reduce((sum, a) => sum + a.bal, 0);
  if (!(base > 0)) return { parts: [], hasBal: false, noBal: true };
  const raw = shown.map((a) => (a.bal / base) * 1000);
  const floor = raw.map(Math.floor);
  const left = 1000 - floor.reduce((sum, x) => sum + x, 0);
  raw.map((r, i) => ({ i, r: r - floor[i]! })).sort((x, y) => y.r - x.r).slice(0, left).forEach((o) => { floor[o.i]! += 1; });
  const parts = shown.map((a, i) => {
    const pct = `${(floor[i]! / 10).toFixed(1)}%`;
    const color = COLORS[i % COLORS.length]!;
    return { name: a.name, bal: `${fmt(a.balance)} ${code}`, pct, aria: `${a.name}، ${fmt(a.balance)} ${code}، ${pct}`, style: { flex: `${a.bal} 1 0`, background: color, color } };
  });
  return { parts, hasBal: true, noBal: false };
}

/** أسماء الجهات التي لها حسابات في الخزنة. */
const providersText = (accounts: VaultAccount[]) => [...new Set(accounts.map((a) => a.provider))].join(' · ');
/** «جهة واحدة / جهتان / 4 جهات». */
function providersCount(accounts: VaultAccount[]) {
  const n = new Set(accounts.map((a) => a.provider)).size;
  return n === 1 ? 'جهة واحدة' : n === 2 ? 'جهتان' : n <= 10 ? `${n} جهات` : `${n} جهة`;
}

export function Dashboard() {
  const { user } = useAuth();
  const [data, setData] = useState<DashData | null>(null);
  const [limits, setLimits] = useState<LimitsData | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [plat, setPlat] = useState('all');
  const [limAll, setLimAll] = useState(false);

  useEffect(() => {
    document.title = 'لوحة التحكم · مكتب المدينة';
    let off = false;
    Promise.all([api<DashData>('GET', '/api/dashboard'), api<LimitsData>('GET', '/api/limits')])
      .then(([dash, lim]) => { if (!off) { setData(dash); setLimits(lim); setPageErr(''); } })
      .catch((caught) => { if (!off) setPageErr(errorMessage(caught)); });
    return () => { off = true; };
  }, []);

  // ───────────── الخزائن ─────────────
  const vaultVm = (v: Vault) => {
    const mark = v.approx ? '≈ ' : '';
    const flow = (value: string | null, sign: string) => {
      if (value === null) return { txt: '—', color: '#8795A8' };
      if (isZero(value)) return { txt: '0.00', color: '#8795A8' };
      return { txt: `${v.month.approx ? '≈ ' : ''}${sign}${fmt(value.replace(/^-/, ''))}`, color: sign === '+' ? '#136A43' : '#A3291D' };
    };
    const inF = flow(v.month.in, '+');
    const outF = flow(v.month.out, '−');
    const total = v.converted
      ? `${mark}${fmt(v.total)} ${v.code}`
      : v.totals.map((t) => `${fmt(t.total)} ${t.currency}`).join(' · ') || `0.00 ${v.code}`;
    const sub = v.accounts.length
      ? (v.key === 'PAYPAL'
          ? `${countText(v.accounts.length)}${v.approx && v.ratesAt ? ` · سعر تقريبي من الإنترنت · آخر تحديث ${v.ratesAt}` : ''}`
          : `${countText(v.accounts.length)} · ${providersCount(v.accounts)}`)
      : 'لا حسابات في هذه الخزنة';
    return {
      key: v.key, name: v.name, code: v.code, href: `/vaults/${v.key}`, total, sub,
      ...share(v.code, v.accounts),
      in: inF.txt, out: outF.txt, inC: { color: inF.color }, outC: { color: outF.color },
      providers: providersText(v.accounts) || '—', countTxt: countText(v.accounts.length),
    };
  };
  const all = (data?.vaults ?? []).map(vaultVm);
  const usdt = all.find((v) => v.key === 'USDT') ?? { total: '0.00 USDT', parts: [], hasBal: false, noBal: true, providers: '—', countTxt: countText(0) };
  const vaults = all.filter((v) => v.key !== 'USDT');

  // ───────────── حدود الحسابات: الأقرب للحد أولاً ─────────────
  const pctOf = (l: { used: string; max: string | null }) => (l.max === null || Number(l.max) <= 0 ? 0 : (Number(l.used) / Number(l.max)) * 100);
  const LACC = (limits?.accounts ?? [])
    .filter((a) => a.state === 'has' && a.limits.some((l) => l.max !== null))
    .map((a) => ({ a, plat: a.name.split(' – ')[0]!, worst: a.limits.reduce((m, l) => Math.max(m, pctOf(l)), 0) }))
    .sort((x, y) => y.worst - x.worst);
  const PLATS = [...new Set(LACC.map((x) => x.plat))];
  const LF = LACC.filter((x) => plat === 'all' || x.plat === plat);
  const chip = (on: boolean) => ({
    height: '32px', padding: '0 12px', borderRadius: '999px', font: 'inherit', fontSize: '12px', fontWeight: 600, cursor: 'pointer',
    border: `1px solid ${on ? '#142B4A' : '#D3DAE5'}`, background: on ? '#142B4A' : '#fff', color: on ? '#fff' : '#3A4A60',
  });
  const platChips = [{ k: 'all', label: 'كل المنصات' }, ...PLATS.map((p) => ({ k: p, label: p }))].map((p) => {
    const n = p.k === 'all' ? LACC.length : LACC.filter((x) => x.plat === p.k).length;
    return { label: `${p.label} ${n}`, style: chip(plat === p.k), go: () => { setPlat(p.k); setLimAll(false); } };
  });
  const limRow = ({ a }: { a: LimitAccount }) => {
    const cur = limitCurrencyOf(a);
    const lvl = a.limits.reduce((m, l) => Math.max(m, levelOf(l, a.threshold)), 0);
    const first = a.limits.find((l) => l.max !== null) ?? a.limits[0];
    return {
      name: a.name, sub: `${first ? KN[first.direction] : ''} · ${cur}`,
      state: ['ضمن الحد', 'قريب من الحد', 'وصل للحد'][lvl], pill: ['pill ok', 'pill warn', 'pill bad'][lvl],
      cols: (['d', 'w', 'm'] as const).map((k) => {
        const x = a.limits.find((l) => l.period === k);
        if (!x) return { label: PN[k], has: false, none: true, noneTxt: 'لا يوجد حد' };
        if (x.max === null) return { label: PN[k], has: false, none: true, noneTxt: 'غير معرّف' };
        const p = pctOf(x);
        const cl = levelOf(x, a.threshold);
        return {
          label: PN[k], has: true, none: false, noneTxt: '',
          left: `${x.approximate ? '≈ ' : ''}${m0(Math.max(0, Number(x.max) - Number(x.used)))}`,
          leftStyle: { color: ['#142B4A', '#7A5200', '#A3291D'][cl] }, max: m0(x.max),
          bar: { height: '100%', borderRadius: '999px', width: `${Math.min(100, p).toFixed(1)}%`, background: ['#16B8A6', '#F2B84B', '#D9534A'][cl] },
        };
      }),
    };
  };

  // ───────────── صافي رأس المال وأرباح الشهر ─────────────
  const capital = (data?.capital ?? []).map((c) => ({
    name: c.name, cur: c.currency, net: fmt(c.net), acc: fmt(c.acc),
    plus: isZero(c.plus) ? '0.00' : `+${fmt(c.plus)}`, minus: isZero(c.minus) ? '0.00' : `−${fmt(c.minus)}`,
    plusC: { color: isZero(c.plus) ? '#8795A8' : '#136A43' }, minusC: { color: isZero(c.minus) ? '#8795A8' : '#A3291D' },
  }));
  const P = data?.paypalCapital;
  const pp = {
    show: !!P && P.count > 0,
    converted: !!P?.converted,
    net: `${P?.approx ? '≈ ' : ''}${fmt(P?.total ?? '0')}`,
    parts: (P?.totals ?? []).map((t) => ({ cur: t.currency, label: `رصيد ${t.currency}`, total: fmt(t.total) })),
    note: P?.approx
      ? `مجموع تقريبي بالدولار لكل عملات PayPal${P.ratesAt ? ` · آخر تحديث للسعر ${P.ratesAt}` : ''} · لا يدخل في رأس مال العملات الأخرى`
      : 'كل عملات PayPal في رقم واحد بالدولار · لا يدخل في رأس مال العملات الأخرى',
  };
  const profit = (value: string, code: string) => `${isZero(value) ? '' : '+'}${fmt(value)} ${code}`;

  const hour = new Date().getHours();
  const dateText = data
    ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${data.today}T00:00:00Z`))
    : '';

  const vm: any = {
    pageErr,
    greeting: `${hour < 12 ? 'صباح الخير' : 'مساء الخير'}${user ? `، ${user.fullName}` : ''}`,
    dateText,
    usdt, vaults,
    platChips, limAccs: (limAll ? LF : LF.slice(0, 5)).map(limRow), limEmpty: !!limits && !LF.length,
    limMore: LF.length > 5, limMoreText: limAll ? 'عرض أقل' : `عرض كل الحسابات (${LF.length})`, toggleLims: () => setLimAll((v) => !v),
    capital, pp,
    profitUsdt: profit(data?.profits.USDT ?? '0', 'USDT'), profitUsd: profit(data?.profits.USD ?? '0', 'USD'),
  };
  return <DashboardView vm={vm} />;
}
