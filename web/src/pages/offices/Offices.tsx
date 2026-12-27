/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useSearchParams } from 'react-router-dom';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/offices.css';
import '../../styles/offices-extra.css';
import { errorMessage } from '../accounts/data';
import { OfficesView } from './OfficesView';

// شاشة «المكاتب» (لوحة Office.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// المرحلة 4د-1: البيانات، الرصيد الافتتاحي، نسبة العمولة بسجلها، الإيقاف والحذف، وكشف الحساب.
// 4د-2: حركات المكتب من الحوالات في الكشف وإحصاء الشهر. «صفحة المكتب الخارجية» في 4هـ.

interface Office {
  id: string;
  name: string;
  phone: string | null;
  currency: string;
  active: boolean;
  createdAt: string;
  /** موجب = له، سالب = عليه. */
  openingBalance: string;
  openingDate: string;
  hasMovements: boolean;
  balance: string;
  /** النسبة السارية اليوم. */
  pct: string;
  rates: { pct: string; from: string }[];
  /** صفحة المكتب الخارجية: رمز الرابط، حالتها، تاريخ إنشاء الرابط وآخر زيارة. */
  portal: { token: string; enabled: boolean; createdAt: string; lastVisit: string | null };
  /** حركات الحوالات السارية، الأقدم أولاً. المبلغ بعملة المكتب. */
  moves: Move[];
}
interface Move {
  id: string;
  kind: 'in' | 'out';
  date: string;
  number: string;
  amount: string;
  /** المبلغ المستلَم أو المسلَّم بعملة الحساب المقابل. */
  source: string;
  sourceCurrency: string;
  pct: string;
  commission: string;
  rate: string | null;
  account: string | null;
  party: string | null;
  /** الخروج سُلّم للمكتب نفسه (وإلا سُلّم لغيره من رصيده). */
  toOffice: boolean;
}
type Modal = 'add' | 'edit' | 'pct' | 'stop' | 'del' | 'link' | 'pg' | null;
type Form = Record<string, string>;

const fd = (d: string) => (d ? d.split('-').reverse().join('/') : '');
/** المبلغ بلا إشارة: الجهة تُكتب بجانبه (له / عليه). */
const fmt = (value: string) => formatAmount(value.replace('-', ''));
const sign = (value: string) => (!/[1-9]/.test(value) ? 0 : value.startsWith('-') ? -1 : 1);
/** مبلغ حركة للعرض: بإشارته، والصفر «—». */
const movement = (value: string, mark: '+' | '−', currency: string) => (sign(value) === 0 ? '—' : `${mark}${fmt(value)} ${currency}`);
const side = (value: string) => (sign(value) > 0 ? 'له' : sign(value) < 0 ? 'عليه' : '');

export function Offices() {
  const [offices, setOffices] = useState<Office[] | null>(null);
  const [curs, setCurs] = useState<string[]>([]);
  const [today, setToday] = useState('');
  const [params] = useSearchParams();
  // ?o=… يفتح الشاشة على مكتب بعينه (رابط «كشف المكتب» في نموذج الحوالة)
  const [sel, setSel] = useState(() => params.get('o') ?? '');
  const [modal, setModal] = useState<Modal>(null);
  const [m, setM] = useState<Form>({});
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState('');
  const [pageErr, setPageErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [bsFrom, setBsFrom] = useState('');
  const [bsTo, setBsTo] = useState('');
  const [bsQ, setBsQ] = useState('');
  const [bsDesc, setBsDesc] = useState(false);

  const reload = useCallback(async () => {
    try {
      const data = await api<{ today: string; currencies: string[]; offices: Office[] }>('GET', '/api/offices');
      setOffices(data.offices);
      setCurs(data.currencies);
      setToday(data.today);
      setPageErr('');
      return data.offices;
    } catch (caught) {
      setPageErr(errorMessage(caught));
      return null;
    }
  }, []);
  useEffect(() => {
    document.title = 'المكاتب · مكتب المدينة';
    void reload();
  }, [reload]);

  const list = offices ?? [];
  const O = list.find((o) => o.id === sel) ?? list[0];
  const setField = (k: string) => (e: { target: { value: string } }) => {
    setM((old) => ({ ...old, [k]: e.target.value }));
    setErr('');
  };
  const closeM = () => {
    setModal(null);
    setM({});
    setErr('');
  };
  /** ينفّذ طلب الحفظ، ويعرض رسالة الخادم داخل النافذة إن رُفض. */
  async function submit(work: () => Promise<string>, pick?: (list: Office[]) => string | undefined) {
    if (saving) return;
    setSaving(true);
    try {
      const message = await work();
      const fresh = await reload();
      const next = fresh && pick?.(fresh);
      if (next) setSel(next);
      closeM();
      setFlash(message);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  const openingBody = () => ({ opening: m.open, side: m.side, openingDate: m.openDate });

  // كشف الحساب: الرصيد الافتتاحي. حركات الحوالات تُضاف في 4د-2.
  const month = today.slice(0, 7);
  const lastMonthEnd = today ? new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10) : '';
  const PRE: [string, string, string][] = [
    ['كل الفترة', '', ''],
    ['هذا الشهر', month ? `${month}-01` : '', today],
    ['الشهر الماضي', lastMonthEnd ? `${lastMonthEnd.slice(0, 7)}-01` : '', lastMonthEnd],
  ];
  // دفتر المكتب: كل حركة بأثرها (دائن = داخل لرصيده، مدين = خارج منه) والرصيد الجاري بعدها
  let running = O?.openingBalance ?? '0';
  const L = (O?.moves ?? []).map((t) => {
    const delta = t.kind === 'in' ? t.amount : `-${t.amount}`;
    running = sumAmounts([running, delta]);
    const other = t.sourceCurrency !== O!.currency ? ` · ${formatAmount(t.source)} ${t.sourceCurrency} بسعر ${t.rate ?? ''}` : '';
    const net = sumAmounts([t.source, `-${t.commission}`]);
    return {
      ...t, delta, bal: running,
      l1: t.kind === 'in' ? 'حوالة واردة من المكتب' : t.toOffice ? 'حوالة صادرة للمكتب' : 'حوالة صادرة من رصيد المكتب',
      l2: `رقم العملية ${t.number} · الحساب المقابل: ${t.account ?? '—'}${t.kind === 'out' && !t.toOffice && t.party ? ` · المستلم: ${t.party}` : ''}${other}`,
      l3: t.kind === 'in' && sign(t.commission) > 0 ? `المبلغ ${formatAmount(t.source)} − عمولة ${t.pct}% = ${formatAmount(net)}${t.rate ? ` ${t.sourceCurrency}` : ''}` : '',
    };
  });
  const before = bsFrom ? L.filter((t) => t.date < bsFrom) : [];
  const openBal = !O ? '0' : !bsFrom ? O.openingBalance : before.length ? before[before.length - 1]!.bal : bsFrom > O.openingDate ? O.openingBalance : '0';
  const inRange = L.filter((t) => (!bsFrom || t.date >= bsFrom) && (!bsTo || t.date <= bsTo));
  const closeBal = inRange.length ? inRange[inRange.length - 1]!.bal : openBal;
  const query = bsQ.trim().toLowerCase();
  const found = inRange.filter((t) => !query || `${t.l1} ${t.l2} ${t.l3}`.toLowerCase().includes(query));
  const shown = bsDesc ? [...found].reverse() : found;
  const total = (negative: boolean) => sumAmounts(shown.filter((t) => t.delta.startsWith('-') === negative).map((t) => t.amount));
  // إحصاء الشهر الحالي
  const ofMonth = (kind: 'in' | 'out') => L.filter((t) => t.kind === kind && t.date.slice(0, 7) === month);
  const count = (n: number) => (n === 0 ? 'لا توجد حوالات' : n === 1 ? 'حوالة واحدة' : n === 2 ? 'حوالتان' : n <= 10 ? `${n} حوالات` : `${n} حوالة`);

  const rates = O?.rates ?? [];
  const vm: any = {
    today, curs, pageErr, saving,
    hasFlash: !!flash, flash,
    noOffices: offices !== null && !list.length,
    tabs: list.map((o) => ({
      id: o.id, name: o.name, stopped: !o.active, cls: `xa-acc${o.id === O?.id ? ' on' : ''}`, sel: o.id === O?.id ? 'true' : 'false',
      go: () => { setSel(o.id); setFlash(''); setShowPhone(false); setCopied(false); },
    })),
    o: O && {
      name: O.name, cur: O.currency,
      phone: !O.phone ? '—' : showPhone ? O.phone : O.phone.replace(/^(\S+\s\S+\s)\S+/, '$1•••'),
      phoneShown: showPhone, phoneHidden: !showPhone, phoneAria: showPhone ? 'إخفاء الرقم' : 'إظهار الرقم',
      balAbs: `${fmt(O.balance)} ${O.currency}`,
      balHint: sign(O.balance) > 0 ? 'له · مستحق للمكتب' : sign(O.balance) < 0 ? 'عليه · مستحق لنا' : 'لا يوجد رصيد',
      // الرصيد بالنص الأساسي الغامق، وجهته بالكلمة (له / عليه) لا باللون (قاعدة الألوان)
      balCss: { '--c': 'var(--c-field)', '--t': 'var(--c-text)' },
      // حركة الشهر: الداخل بإشارة + والخارج بإشارة −، والصفر شَرطة
      inM: movement(sumAmounts(ofMonth('in').map((t) => t.amount)), '+', O.currency), outM: movement(sumAmounts(ofMonth('out').map((t) => t.amount)), '−', O.currency),
      inN: count(ofMonth('in').length), outN: count(ofMonth('out').length),
      pct: `${O.pct}%`, pctSince: fd(rates.filter((r) => r.from <= today).pop()?.from ?? rates[0]?.from ?? ''),
      pctHist: [...rates].reverse().map((x, i, arr) => {
        const next = i > 0 ? arr[i - 1]!.from : null;
        const current = x.from <= today && (!next || next > today);
        return { range: `من ${fd(x.from)}${next ? ` حتى ${fd(next)}` : x.from > today ? ' (لم تبدأ بعد)' : ' حتى الآن'}`, pct: `${x.pct}%`, pill: current ? 'pill ok amt' : 'pill neutral amt' };
      }),
      status: O.active ? 'نشط' : 'موقوف', statusPill: O.active ? 'pill ok' : 'pill neutral',
      stopLabel: O.active ? 'إيقاف المكتب' : 'تفعيل المكتب', canDelete: !O.hasMovements,
      // صفحة المكتب الخارجية
      link: `${window.location.host}/o/${O.portal.token}`, linkHref: `/o/${O.portal.token}`,
      pgOn: O.portal.enabled, pgAria: O.portal.enabled ? 'true' : 'false', pgState: O.portal.enabled ? 'مفعّلة' : 'موقوفة',
      pgPill: O.portal.enabled ? 'pill ok' : 'pill neutral', pgBtn: 'عرض الصفحة',
      pgInfo: O.portal.enabled
        ? `يراها المكتب بدون كلمة مرور، بدون نسبة العمولة · أُنشئ الرابط ${O.portal.createdAt} · آخر زيارة من المكتب: ${O.portal.lastVisit ?? '—'}`
        : 'الرابط لا يفتح للمكتب حالياً · يعود نفس الرابط للعمل عند التفعيل',
    },
    togglePhone: () => setShowPhone((v) => !v),
    // كشف الحساب
    bsFrom, bsTo, bsQ,
    bsOnFrom: (e: { target: { value: string } }) => setBsFrom(e.target.value),
    bsOnTo: (e: { target: { value: string } }) => setBsTo(e.target.value),
    bsOnQ: (e: { target: { value: string } }) => setBsQ(e.target.value),
    bsPresets: PRE.map(([label, from, to]) => {
      const on = bsFrom === from && bsTo === to;
      return { label, cls: on ? 'on' : '', pressed: on ? 'true' : 'false', go: () => { setBsFrom(from); setBsTo(to); } };
    }),
    bsSortLabel: bsDesc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً', bsToggleSort: () => setBsDesc((v) => !v),
    bsSearching: !!bsQ.trim(),
    bsOpenDate: fd(bsFrom && O && bsFrom > O.openingDate ? bsFrom : O?.openingDate ?? ''), bsOpenBal: fmt(openBal), bsOpenSide: side(openBal),
    bsRows: shown.map((t) => ({
      d: fd(t.date), l1: t.l1, l2: t.l2, l3: t.l3, hasL3: !!t.l3,
      dr: t.delta.startsWith('-') ? fmt(t.amount) : '', cr: t.delta.startsWith('-') ? '' : fmt(t.amount), bal: fmt(t.bal), side: side(t.bal),
    })),
    bsEmpty: !shown.length, bsDr: fmt(total(true)), bsCr: fmt(total(false)),
    bsCount: shown.length === 0 ? 'لا حركات' : shown.length === 1 ? 'حركة واحدة' : shown.length === 2 ? 'حركتان' : shown.length <= 10 ? `${shown.length} حركات` : `${shown.length} حركة`,
    bsClose: fmt(closeBal), bsCloseSide: side(closeBal), bsCloseDate: fd(bsTo || today),
    // النوافذ
    m, hasErr: !!err, err, closeM,
    isAdd: modal === 'add', isEdit: modal === 'edit', isPct: modal === 'pct',
    mName: setField('name'), mPhone: setField('phone'), mCur: setField('cur'), mPct: setField('pct'),
    mOpen: setField('open'), mOpenDate: setField('openDate'), mFrom: setField('from'),
    sideChips: [['له', 'له (مستحق للمكتب)'], ['عليه', 'عليه (مستحق لنا)']].map(([value, label]) => {
      const on = m.side === value;
      return { label, cls: `chipf${on ? ' on' : ''}`, pressed: on ? 'true' : 'false', go: () => setM((old) => ({ ...old, side: value! })) };
    }),
    openAdd: () => { setModal('add'); setErr(''); setFlash(''); setM({ name: '', phone: '', cur: curs[0] ?? 'USD', pct: '0', open: '', side: 'له', openDate: today }); },
    saveAdd: () => {
      if (!String(m.name ?? '').trim()) return setErr('اكتب اسم المكتب.');
      const name = m.name!.trim();
      return submit(
        async () => {
          await api('POST', '/api/offices', { name, phone: m.phone, currency: m.cur, pct: m.pct, ...openingBody() });
          return `أُضيف ${name} · أرسل له رابط صفحته من «صفحة المكتب الخارجية»`;
        },
        (fresh) => fresh.find((o) => o.name === name.replace(/\s+/g, ' '))?.id,
      );
    },
    openEdit: () => {
      if (!O) return;
      setModal('edit'); setErr(''); setFlash('');
      setM({
        name: O.name, phone: O.phone ?? '', openLocked: O.hasMovements ? '1' : '',
        open: sign(O.openingBalance) === 0 ? '' : fmt(O.openingBalance), side: sign(O.openingBalance) < 0 ? 'عليه' : 'له', openDate: O.openingDate,
      });
    },
    saveEdit: () => {
      if (!O) return undefined;
      if (!String(m.name ?? '').trim()) return setErr('اكتب اسم المكتب.');
      return submit(async () => {
        await api('PATCH', `/api/offices/${O.id}`, { name: m.name, phone: m.phone, ...(O.hasMovements ? {} : openingBody()) });
        return `حُفظت بيانات ${m.name!.trim()}`;
      });
    },
    openPct: () => { if (O) { setModal('pct'); setErr(''); setFlash(''); setM({ pct: O.pct, from: today }); } },
    savePct: () => {
      if (!O) return undefined;
      if (!String(m.pct ?? '').trim()) return setErr('اكتب نسبة بين 0 و100.');
      if (!m.from) return setErr('اختر تاريخ السريان.');
      return submit(async () => {
        await api('POST', `/api/offices/${O.id}/rate`, { pct: m.pct, from: m.from });
        return `نسبة ${O.name} أصبحت ${m.pct!.trim()}% من ${fd(m.from!)}`;
      });
    },
    askStop: () => { setModal('stop'); setErr(''); setFlash(''); },
    copyLabel: copied ? '✓ تم النسخ' : 'نسخ الرابط',
    copyLink: () => {
      if (!O) return;
      const url = `${window.location.origin}/o/${O.portal.token}`;
      void navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => setFlash(`انسخ الرابط يدوياً: ${url}`));
    },
    newLink: () => { setModal('link'); setErr(''); setFlash(''); },
    askPg: () => { setModal('pg'); setErr(''); setFlash(''); },
    askDelete: () => { setModal('del'); setErr(''); setFlash(''); },
    confirm: !O ? null
      : modal === 'stop' ? {
          title: O.active ? 'إيقاف المكتب' : 'تفعيل المكتب', label: 'تأكيد', cls: 'btn pri',
          text: O.active
            ? `لن يظهر ${O.name} في قوائم اختيار المكتب عند تسجيل الحوالات الجديدة. رصيده وكشف حسابه يبقيان كما هما، ويمكن تفعيله لاحقاً.`
            : `يعود ${O.name} للظهور في قوائم اختيار المكتب عند تسجيل الحوالات.`,
          run: () => submit(async () => {
            await api('POST', `/api/offices/${O.id}/active`, { active: !O.active });
            return `${O.active ? 'أُوقف ' : 'فُعّل '}${O.name}`;
          }),
        }
      : modal === 'link' ? {
          title: 'إنشاء رابط جديد', label: 'إيقاف القديم وإنشاء جديد', cls: 'btn pri',
          text: 'الرابط الحالي سيتوقف فوراً، ويجب إرسال الرابط الجديد للمكتب. يُستخدم إذا وصل الرابط لشخص غير المكتب.',
          run: () => submit(async () => {
            await api('POST', `/api/offices/${O.id}/portal/link`);
            setCopied(false);
            return `أُنشئ رابط جديد لـ ${O.name}، والرابط القديم توقف.`;
          }),
        }
      : modal === 'pg' ? {
          title: O.portal.enabled ? 'إيقاف عرض الصفحة الخارجية' : 'تفعيل عرض الصفحة الخارجية', label: 'تأكيد', cls: 'btn pri',
          text: O.portal.enabled
            ? `لن يستطيع ${O.name} فتح صفحته من الرابط حتى تفعيلها من جديد. الرابط نفسه لا يتغير، وحساب المكتب يبقى كما هو.`
            : `يعود الرابط الحالي للعمل، ويستطيع ${O.name} فتح صفحته مرة أخرى.`,
          run: () => submit(async () => {
            await api('POST', `/api/offices/${O.id}/portal`, { enabled: !O.portal.enabled });
            return `${O.portal.enabled ? 'أُوقف عرض صفحة ' : 'فُعّل عرض صفحة '}${O.name}`;
          }),
        }
      : modal === 'del' ? {
          title: 'حذف المكتب', label: 'حذف', cls: 'btn danger',
          text: `يُحذف ${O.name} نهائياً مع سجل نسبته. لا توجد عليه أي حركة.`,
          run: () => submit(async () => {
            await api('DELETE', `/api/offices/${O.id}`);
            return `حُذف ${O.name}.`;
          }),
        }
      : null,
  };
  return <OfficesView vm={vm} />;
}
