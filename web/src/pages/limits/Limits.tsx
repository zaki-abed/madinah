/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import '../../styles/limits.css';
import '../../styles/limits-extra.css';
import { errorMessage } from '../accounts/data';
import { LimitsView } from './LimitsView';
import { KN, PN, levelOf, limitCurrencyOf, m0, type LimitsData } from './shared';

// شاشة «حدود الحسابات» (لوحة Limits.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// قرارات 03/12/2026: تنبيه فقط بلا منع. الحد للحساب كله بعملة تُختار من عملاته. حركات عملة الحد تُحسب
// كما هي، وحركات عملاته الأخرى تُحوَّل لعملة الحد بالسعر التقريبي ويُعلَّم المستعمل «تقريبي».

const WSN: Record<string, string> = { sat: 'السبت', sun: 'الأحد', mon: 'الاثنين' };
const GR: [string, string, string][] = [
  ['pay', 'منصات الدفع والتحويل', 'منصة دفع وتحويل'],
  ['bank', 'البنوك', 'بنك'],
  ['egw', 'المحافظ المصرية', 'محفظة مصرية'],
  ['plw', 'المحافظ الفلسطينية', 'محفظة فلسطينية'],
];
const GROUP_OF: Record<string, string> = { PAYPAL: 'pay', PAYMENT_PLATFORM: 'pay', BANK: 'bank', EG_WALLET: 'egw', PS_WALLET: 'plw' };
const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;
const cntN = (n: number, one: string, two: string, many: string) => (n === 1 ? one : n === 2 ? two : `${n} ${many}`);

interface Draft {
  ls: string;
  thr: string;
  mode: string;
  ws: string;
  cur: string;
  rows: { p: string; k: string; max: string }[];
}

export function Limits() {
  const [data, setData] = useState<LimitsData | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [f, setF] = useState('all');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [noLimOpen, setNoLimOpen] = useState(false);
  const [focus, setFocus] = useState(() => window.location.hash.replace('#', ''));
  const [edit, setEdit] = useState<string | null>(null);
  const [d, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState('');

  const reload = useCallback(async () => {
    try {
      setData(await api<LimitsData>('GET', '/api/limits'));
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);
  useEffect(() => {
    document.title = 'حدود الحسابات · مكتب المدينة';
    void reload();
  }, [reload]);

  const accs = data?.accounts ?? [];
  const cards = accs.map((a) => {
    const has = a.state === 'has';
    const unk = a.state === 'unknown';
    const rows = has ? a.limits : [];
    const anyUnk = rows.some((l) => l.max === null);
    const worst = rows.reduce((top, l) => Math.max(top, levelOf(l, a.threshold)), 0);
    const g = GROUP_OF[a.providerType] ?? 'pay';
    const type = GR.find((x) => x[0] === g)![2];
    const foc = focus === a.id;
    const calcTxt = a.mode === 'roll' ? 'متحرك' : `تقويمي${rows.some((x) => x.period === 'w') ? ` · الأسبوع يبدأ ${WSN[a.weekStart]}` : ''}`;
    const curs = a.currencies.map((c) => c.currency).join(' · ');
    const lc = limitCurrencyOf(a);
    const cols = ['d', 'w', 'm'].map((p) => {
      if (unk) return { has: false, none: true, noneTxt: 'غير معرّف' };
      // إن وُجد للفترة حدّان (دخول وخروج، وخروج فقط) يظهر الأقرب للحد
      const inPeriod = rows.filter((x) => x.period === p);
      const l = [...inPeriod].sort((x, y) => (y.max ? Number(y.used) / Number(y.max) : -1) - (x.max ? Number(x.used) / Number(x.max) : -1))[0];
      if (!l) return { has: false, none: true, noneTxt: 'لا يوجد حد' };
      if (l.max === null) return { has: false, none: true, noneTxt: 'غير معرّف' };
      const pc = (Number(l.used) / Number(l.max)) * 100;
      const cl = levelOf(l, a.threshold);
      return {
        has: true, none: false, noneTxt: '',
        left: m0(Math.max(0, Number(l.max) - Number(l.used))), max: m0(l.max), leftStyle: { color: ['var(--c-brand)', 'var(--c-warn)', 'var(--c-out)'][cl] },
        bar: { height: '100%', borderRadius: '999px', width: `${Math.min(100, pc).toFixed(1)}%`, background: ['var(--c-in)', 'var(--dot-warn)', 'var(--c-out)'][cl] },
        dir: inPeriod.length > 1 ? KN[l.direction] : '',
        approx: l.approximate, unpriced: l.unpriced.length ? `بدون ${l.unpriced.join(' و')}: لا يوجد سعر` : '',
        title: `مستخدم ${m0(l.used)} من ${m0(l.max)} ${lc}`,
      };
    });
    return {
      a, worst, cols, foc, none: !rows.length, name: a.name,
      sub: has && rows.length ? [KN[rows[0]!.direction], lc, calcTxt].join(' · ') : `${type} · ${curs}`,
      rowCls: `lt-r${foc ? ' foc' : ''}`,
      state: unk ? 'غير معرّف' : !rows.length ? 'بدون ليميت' : worst === 2 ? 'وصل للحد' : worst === 1 ? 'قريب من الحد' : anyUnk ? 'معرّف جزئياً' : 'ضمن الحد',
      statePill: unk || !rows.length || (anyUnk && !worst) ? 'pill neutral' : worst === 2 ? 'pill bad' : worst === 1 ? 'pill warn' : 'pill ok',
      edit: () => {
        setEdit(a.id); setErr(''); setFlash('');
        setDraft({ ls: a.state, thr: String(a.threshold), mode: a.mode, ws: a.weekStart, cur: lc, rows: a.limits.map((l) => ({ p: l.period, k: l.direction, max: l.max === null ? '' : m0(l.max) })) });
      },
    };
  });

  const alertChips = cards
    .filter((c) => c.worst > 0)
    .map((c) => {
      const best = c.a.limits.filter((l) => l.max !== null).sort((x, y) => Number(y.used) / Number(y.max) - Number(x.used) / Number(x.max))[0]!;
      return { c, pc: Number(best.used) / Number(best.max), label: `${c.name} · ${PN[best.period]}${c.worst === 2 ? ' · وصل للحد' : ` · باقي ${m0(Math.max(0, Number(best.max) - Number(best.used)))}`}` };
    })
    .sort((x, y) => y.c.worst - x.c.worst || y.pc - x.pc)
    .map((x) => ({ label: x.label, cls: `ab-c${x.c.worst === 2 ? ' bad' : ''}`, go: () => { setFocus(x.c.a.id); setF('all'); setOnlyAlerts(false); } }));
  const nBad = cards.filter((c) => c.worst === 2).length;
  const nWarn = cards.filter((c) => c.worst === 1).length;
  const alertHead = [
    nBad ? cntN(nBad, 'حساب واحد وصل للحد', 'حسابان وصلا للحد', 'حسابات وصلت للحد') : '',
    nWarn ? cntN(nWarn, 'حساب واحد قريب من الحد', 'حسابان قريبان من الحد', 'حسابات قريبة من الحد') : '',
  ].filter(Boolean).join(' · ');
  const inF = (c: (typeof cards)[number]) => f === 'all' || GROUP_OF[c.a.providerType] === f;
  const noLim = cards.filter((c) => inF(c) && !onlyAlerts && c.none);
  const shown = cards.filter((c) => inF(c) && !c.none && (!onlyAlerts || c.worst > 0)).sort((x, y) => (y.foc ? 1 : 0) - (x.foc ? 1 : 0) || y.worst - x.worst);
  const chips = [['all', 'الكل'], ...GR.filter((g) => accs.some((a) => GROUP_OF[a.providerType] === g[0])).map((g) => [g[0], g[1]])]
    .map((c) => ({ label: c[1], cls: `chipf${f === c[0] ? ' on' : ''}`, go: () => setF(c[0]!) }));

  const acc = accs.find((a) => a.id === edit);
  const setD = (o: Partial<Draft>) => { if (d) { setDraft({ ...d, ...o }); setErr(''); } };
  const setRow = (i: number, o: Partial<Draft['rows'][number]>) => { if (d) setD({ rows: d.rows.map((r, j) => (j === i ? { ...r, ...o } : r)) }); };
  const close = () => { setEdit(null); setDraft(null); setErr(''); };

  async function save() {
    if (!d || !acc || saving) return;
    // رسائل اللوحة
    if (d.ls === 'has') {
      if (!d.rows.length) return setErr('أضف حداً واحداً على الأقل، أو اختر «غير معرّف» أو «لا يوجد ليميت».');
      const seen = new Set<string>();
      for (const r of d.rows) {
        if (seen.has(r.p + r.k)) return setErr('يوجد ليميت مكرر لنفس الفترة والاتجاه.');
        seen.add(r.p + r.k);
        const text = r.max.replace(/[,\s]/g, '');
        if (text && (!AMOUNT.test(text) || !/[1-9]/.test(text))) return setErr('مبلغ الحد يجب أن يكون أكبر من صفر، أو يُترك فارغاً إذا كان غير معرّف.');
      }
    }
    setSaving(true);
    try {
      await api('POST', `/api/limits/${acc.id}`, {
        state: d.ls, threshold: d.thr, mode: d.mode, weekStart: d.ws, currency: d.cur,
        rows: d.ls === 'has' ? d.rows.map((r) => ({ period: r.p, direction: r.k, max: r.max })) : [],
      });
      await reload();
      close();
      setFlash(`حُفظ ليميت ${acc.name}`);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  const vm: any = {
    pageErr, flash, hasFlash: !!flash, saving, loaded: data !== null,
    cntAll: String(cards.filter((c) => c.a.state === 'has' && !c.none).length), cntAllSub: `من ${accs.length === 1 ? 'حساب واحد' : accs.length === 2 ? 'حسابين' : `${accs.length} ${accs.length <= 10 ? 'حسابات' : 'حساباً'}`}`,
    cntNoLim: String(cards.filter((c) => c.none).length), cntWarn: String(nWarn), cntBad: String(nBad),
    hasAlerts: alertChips.length > 0, alertHead, alertChips,
    chips, onlyAlerts, toggleAlerts: () => setOnlyAlerts((v) => !v),
    cards: shown, noRows: data !== null && !shown.length && !noLim.length,
    noLim, hasNoLim: noLim.length > 0, noLimOpen, noLimExp: noLimOpen ? 'true' : 'false', noLimChev: noLimOpen ? '▾' : '◂',
    toggleNoLim: () => setNoLimOpen((v) => !v), noLimCount: noLim.length <= 10 ? cntN(noLim.length, 'حساب واحد', 'حسابان', 'حسابات') : `${noLim.length} حساباً`,
    ratesNote: data?.ratesDay ? `سعر تقريبي من الإنترنت · آخر تحديث ${data.ratesDay}` : 'لا توجد أسعار محفوظة بعد: تُحسب حركات عملة الحد فقط',
    // النافذة
    isEdit: !!acc && !!d, eName: acc?.name ?? '', eCur: d?.cur ?? '', close,
    eCurs: acc?.currencies.map((c) => c.currency) ?? [], onCur: (e: { target: { value: string } }) => setD({ cur: e.target.value }),
    eLsChips: d ? [['has', 'للحساب ليميت'], ['unknown', 'غير معرّف'], ['none', 'لا يوجد ليميت']].map(([value, label]) => {
      const on = d.ls === value;
      return { label, cls: `chipf${on ? ' on' : ''}`, pressed: on ? 'true' : 'false', go: () => setD({ ls: value! }) };
    }) : [],
    eHas: d?.ls === 'has', eHasNote: !!d && d.ls !== 'has',
    eLsNote: d?.ls === 'unknown' ? 'يظهر في كرت الحساب «غير معرّف» بدون تنبيه، ويمكن تحديده لاحقاً.' : d?.ls === 'none' ? 'يظهر في كرت الحساب «لا يوجد ليميت لهذا الحساب».' : '',
    eRows: d ? d.rows.map((r, i) => ({
      period: r.p, kind: r.k, max: r.max,
      onPeriod: (e: { target: { value: string } }) => setRow(i, { p: e.target.value }),
      onKind: (e: { target: { value: string } }) => setRow(i, { k: e.target.value }),
      onMax: (e: { target: { value: string } }) => setRow(i, { max: e.target.value }),
      del: () => setD({ rows: d.rows.filter((_, j) => j !== i) }),
    })) : [],
    addRow: () => d && setD({ rows: [...d.rows, { p: 'd', k: 'both', max: '' }] }),
    eThr: d?.thr ?? '80', onThr: (e: { target: { value: string } }) => setD({ thr: e.target.value }),
    eMode: d?.mode ?? 'cal', onMode: (e: { target: { value: string } }) => setD({ mode: e.target.value }),
    eWs: d?.ws ?? 'sat', onWs: (e: { target: { value: string } }) => setD({ ws: e.target.value }), eShowWs: d?.mode === 'cal',
    eModeNote: d?.mode === 'roll'
      ? 'متحرك: يُحتسب الحد على آخر 24 ساعة أو آخر 7 أيام أو آخر 30 يوماً من لحظة الحركة.'
      : 'تقويمي: يتجدد الحد اليومي عند منتصف الليل، والأسبوعي في بداية الأسبوع المختارة، والشهري أول كل شهر.',
    eMulti: !!acc && acc.currencies.length > 1,
    hasErr: !!err, err, save,
  };
  return <LimitsView vm={vm} />;
}
