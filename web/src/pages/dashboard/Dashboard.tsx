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
import { tempAge } from '../customers/shared';

// «لوحة التحكم» (لوحة Main.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء. قراءة فقط.
// قرارات 05/12/2026: كارد الخزائن بالشكل الجديد (القرار 12)، وخزنة USDT بالكارد نفسه بلا تكلفة ولا متوسط · صافي رأس المال بلا «التغير مقارنة بأول الشهر»
// · PayPal سطر مستقل برقم واحد تقريبي بالدولار · «أرباح الشهر» من خانة الربح في الحوالات، للمعلومة.
// قسم «حوالات اليوم» مخفي في اللوحة نفسها، فلا يُعرض.

interface VaultAccount { provider: string; name: string; balance: string | null; approx?: boolean }
interface Vault {
  key: string; name: string; code: string; total: string | null; converted: boolean; approx: boolean; ratesAt: string | null;
  totals: { currency: string; total: string }[];
  accounts: VaultAccount[];
  month: { in: string | null; out: string | null; approx: boolean };
}
interface DashData {
  today: string;
  vaults: Vault[];
  capital: { currency: string; name: string; acc: string; cards: string; plus: string; minus: string; net: string }[];
  paypalCapital: { total: string | null; converted: boolean; approx: boolean; ratesAt: string | null; totals: { currency: string; total: string }[]; count: number };
  profits: { USDT: string; USD: string };
  /** تذكير المطالبة: الديون المؤقتة المفتوحة، الأقدم أولاً (القاعدة 48). */
  tempDebts: { id: string; customerId: string; customer: string; ref: string; kind: string; currency: string; amount: string; remaining: string; days: number }[];
}

const COLORS = ['var(--c-brand)', '#16B8A6', '#7FA3C9', '#F2B84B', 'var(--c-brand)', '#B9E9E3', 'var(--c-text-2)'];
/** رمز العملة ولونه في أيقونة كارد الخزنة (قرار 05/12/2026 رقم 12). PayPal: «P» أزرق. */
const CUR: Record<string, [sym: string, tone: string]> = {
  ILS: ['₪', '#16B8A6'], USD: ['$', '#1F9D6A'], USDT: ['₮', '#E0A12B'], EGP: ['ج.م', '#C0563F'], JOD: ['د.أ', '#B7791F'], EUR: ['€', '#3D6FB6'],
};
const fmt = (value: string | null) => formatAmount(value ?? '0');
const isZero = (value: string | null) => Number(value ?? '0') === 0;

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
    return { name: a.name, bal: `${fmt(a.balance)} ${code}`, amt: `${a.approx ? '≈ ' : ''}${fmt(a.balance)}`, pct, color, aria: `${a.name}، ${fmt(a.balance)} ${code}، ${pct}`, style: { flex: `${a.bal} 1 0`, background: color, color } };
  });
  return { parts, hasBal: true, noBal: false };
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
    // شارة دخل أو خرج الشهر: القيمة المطلقة، ورمادية إذا كانت صفراً أو بلا أسعار تحويل
    const flow = (value: string | null, cls: string) => {
      if (value === null) return { abs: '—', cls: 'zr' };
      if (isZero(value)) return { abs: '—', cls: 'zr' };
      return { abs: `${v.month.approx ? '≈ ' : ''}${cls === 'up' ? '+' : '−'}${fmt(value.replace(/^-/, ''))}`, cls };
    };
    const inF = flow(v.month.in, 'up');
    const outF = flow(v.month.out, 'dn');
    const total = v.converted
      ? `${mark}${fmt(v.total)} ${v.code}`
      : v.totals.map((t) => `${fmt(t.total)} ${t.currency}`).join(' · ') || `0.00 ${v.code}`;
    const [sym, tone] = v.key === 'PAYPAL' ? ['P', '#2F5EA8'] : (CUR[v.code] ?? ['¤', '#6E86A8']);
    const bars = share(v.code, v.accounts);
    const rest = bars.parts.length - 3;
    return {
      key: v.key, name: v.name, code: v.code, href: `/vaults/${v.key}`, total,
      sym, kStyle: { ['--k' as any]: tone }, icStyle: sym.length > 1 ? { fontSize: 'var(--fs-body)' } : {},
      ...bars,
      inAbs: inF.abs, inCls: inF.cls, outAbs: outF.abs, outCls: outF.cls,
      top: bars.parts.slice(0, 3).map((p) => ({ name: p.name, amt: p.amt, dot: { background: p.color } })),
      hasMore: rest > 0, more: rest === 1 ? 'وحساب آخر' : rest === 2 ? 'وحسابان آخران' : rest <= 10 ? `و${rest} حسابات أخرى` : `و${rest} حساباً آخر`,
    };
  };
  const vaults = (data?.vaults ?? []).map(vaultVm);

  // ───────────── حدود الحسابات: الأقرب للحد أولاً ─────────────
  const pctOf = (l: { used: string; max: string | null }) => (l.max === null || Number(l.max) <= 0 ? 0 : (Number(l.used) / Number(l.max)) * 100);
  const LACC = (limits?.accounts ?? [])
    .filter((a) => a.state === 'has' && a.limits.some((l) => l.max !== null))
    .map((a) => ({ a, plat: a.name.split(' – ')[0]!, worst: a.limits.reduce((m, l) => Math.max(m, pctOf(l)), 0) }))
    .sort((x, y) => y.worst - x.worst);
  const PLATS = [...new Set(LACC.map((x) => x.plat))];
  const LF = LACC.filter((x) => plat === 'all' || x.plat === plat);
  const chip = (on: boolean) => ({
    height: '32px', padding: '0 12px', borderRadius: '999px', font: 'inherit', fontSize: 'var(--fs-help)', fontWeight: 500, cursor: 'pointer',
    border: `1px solid ${on ? 'var(--c-brand)' : 'var(--c-field)'}`, background: on ? 'var(--c-brand)' : '#fff', color: on ? '#fff' : 'var(--c-text-label)',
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
          leftStyle: { color: ['var(--c-brand)', 'var(--c-warn)', 'var(--c-out)'][cl] }, max: m0(x.max),
          bar: { height: '100%', borderRadius: '999px', width: `${Math.min(100, p).toFixed(1)}%`, background: ['var(--c-in)', 'var(--dot-warn)', 'var(--c-out)'][cl] },
        };
      }),
    };
  };

  // ───────────── صافي رأس المال وأرباح الشهر ─────────────
  const capital = (data?.capital ?? []).map((c) => ({
    name: c.name, cur: c.currency, net: fmt(c.net), acc: fmt(c.acc),
    hasCa: !isZero(c.cards), ca: `+${fmt(c.cards)}`, caC: { color: 'var(--c-in)' },
    plus: isZero(c.plus) ? '—' : `+${fmt(c.plus)}`, minus: isZero(c.minus) ? '—' : `−${fmt(c.minus)}`,
    plusC: { color: isZero(c.plus) ? 'var(--c-text-2)' : 'var(--c-in)' }, minusC: { color: isZero(c.minus) ? 'var(--c-text-2)' : 'var(--c-out)' },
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
  // قاعدة الألوان: الصفر شَرطة رمادية، وغيره بإشارته
  const profit = (value: string, code: string) => (isZero(value) ? '—' : `+${fmt(value)} ${code}`);

  const hour = new Date().getHours();
  const dateText = data
    ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${data.today}T00:00:00Z`))
    : '';

  const vm: any = {
    pageErr,
    greeting: `${hour < 12 ? 'صباح الخير' : 'مساء الخير'}${user ? `، ${user.fullName}` : ''}`,
    dateText,
    vaults,
    platChips, limAccs: (limAll ? LF : LF.slice(0, 5)).map(limRow), limEmpty: !!limits && !LF.length,
    limMore: LF.length > 5, limMoreText: limAll ? 'عرض أقل' : `عرض كل الحسابات (${LF.length})`, toggleLims: () => setLimAll((v) => !v),
    capital, pp,
    profitUsdt: profit(data?.profits.USDT ?? '0', 'USDT'), profitUsd: profit(data?.profits.USD ?? '0', 'USD'),
  };
  vm.debts = (data?.tempDebts ?? []).map((d) => {
    const badge = tempAge(d.days);
    return {
      id: d.id, name: d.customer, to: `/clients/${d.customerId}`, ref: `${d.kind === 'UNIFY_IN' ? 'توحيد' : 'حوالة'} ${d.ref}`,
      amt: `${formatAmount(d.remaining)} ${d.currency}`, cls: badge.cls, age: badge.text,
    };
  });
  return <DashboardView vm={vm} />;
}
