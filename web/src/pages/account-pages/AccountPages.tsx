/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../../api';
import { STATUS_LABEL, STATUS_PILL, type AccountStatus } from '../../accountTypes';
import { useBalances } from '../../balances';
import { formatAmount, isNegative, sumAmounts } from '../../money';
import '../../styles/account-pages.css';
import { errorMessage } from '../accounts/data';
import { KN, PN, levelOf, limitCurrencyOf, m0, type LimitsData } from '../limits/shared';
import { AccountPagesView } from './AccountPagesView';

// صفحات الأنواع الأربع (البنوك، المحافظ المصرية، المحافظ الفلسطينية، منصات USDT ومعها Cash Plus).
// البنية واحدة في لوحاتها، فهي صفحة واحدة عامة منقولة من لوحة BankAccounts.dc.html،
// وتختلف في العنوان والوصف وشريط المجاميع. المنطق بنفس أسماء منطق اللوحة.

export interface PageConfig {
  /** اسم الصفحة في الخادم. */
  page: string;
  title: string;
  sub: string;
  tabsLabel: string;
  emptyText: string;
  /** شريط المجاميع أعلى الصفحة: تسمية مجموع كل عملة. بدونه لا يظهر الشريط (كما في لوحتي البنوك وCash Plus). */
  totals?: { label: string; currencies: Record<string, string> };
}

interface AccountView {
  id: string;
  provider: string;
  name: string;
  status: AccountStatus;
  fields: { label: string; value: string; en: boolean; copy: boolean }[];
  currencies: { id: string; currency: string; balance: string }[];
  documents: { type: string; holder: string; expiry: string | null; note: string | null }[];
  notes: string[];
  /** خصائص الحساب (القرار 27): ما لا يدعمه يظهر مكانه سطر «لا يدعم». */
  supports: { documents: boolean; limits: boolean; cards: boolean };
  /** عدد البطاقات المسجّلة للحساب. */
  cards: number;
}
interface Change { date: string; time: string; what: string; detail: string; by: string }
interface Statement {
  currency: string;
  opening: { date: string; balance: string };
  rows: {
    id: string; date: string; title: string; kind: string; amount: string; balance: string;
    /** الحوالة والنقل الداخلي: أجزاء الوصف كما في اللوحات. */
    transfer: { type: 'IN' | 'OUT' | 'INTERNAL'; number: string; party: string | null; gross: string | null; discount: string | null; fromOffice: boolean; hasDebt: boolean; profit: string | null; profitCurrency: string | null } | null;
  }[];
  totals: { debit: string; credit: string; count: number };
  closing: { date: string; balance: string };
}
type Tab = 'st' | 'acc';

const HIDDEN = '••••••';
const WSN: Record<string, string> = { sat: 'السبت', sun: 'الأحد', mon: 'الاثنين' };
const showDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const daysUntil = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000);

/** «هذا الشهر» و«الشهر الماضي» بتوقيت القدس. */
function monthRange(offset: number): [string, string] {
  const [year, month] = today().split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(year, month - 1 + offset, 1));
  const last = new Date(Date.UTC(year, month + offset, 0));
  return [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)];
}

export function AccountPages({ config }: { config: PageConfig }) {
  const location = useLocation();
  const balances = useBalances();
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [totals, setTotals] = useState<{ currency: string; total: string }[]>([]);
  const [acc, setAcc] = useState('');
  const [cur, setCur] = useState('');
  // صفحات الحسابات تفتح على «الكشف» (قرار 05/12/2026 رقم 14)
  const [xtab, setXtab] = useState<Tab>('st');
  const [copied, setCopied] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [desc, setDesc] = useState(false);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [limits, setLimits] = useState<LimitsData | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);

  // حدود الحسابات والمستعمل منها الآن، لكارد «حدود الحساب». للعرض فقط.
  useEffect(() => {
    setLimits(null);
    let cancelled = false;
    api<LimitsData>('GET', '/api/limits')
      .then((data) => {
        if (!cancelled) setLimits(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [config.page]);

  const money = (value: string) => (balances.hidden ? HIDDEN : formatAmount(value).replace('−', ''));

  // الحسابات. الرابط «…#معرّف الحساب» يفتح ذلك الحساب مباشرة.
  useEffect(() => {
    let cancelled = false;
    document.title = `${config.title} · مكتب المدينة`;
    setAccounts(null);
    setPageErr('');
    api<{ accounts: AccountView[]; totals: { currency: string; total: string }[] }>('GET', `/api/account-pages/${config.page}`)
      .then((data) => {
        if (cancelled) return;
        setAccounts(data.accounts);
        setTotals(data.totals);
        // «#المعرّف» يفتح الحساب، و«#المعرّف:edit» يفتحه على تبويب «الحساب» (زر «تعديل» في «الحسابات والخزائن»)
        const [wanted, mode] = location.hash.slice(1).split(':');
        setAcc(data.accounts.find((a) => a.id === wanted)?.id ?? data.accounts[0]?.id ?? '');
        if (mode === 'edit') setXtab('acc');
        setCur('');
      })
      .catch((caught) => {
        if (!cancelled) setPageErr(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [config.page, config.title, location.hash]);

  const A = accounts?.find((a) => a.id === acc);
  const currency = A?.currencies.find((c) => c.currency === cur) ?? A?.currencies[0];

  // كشف العملة المختارة للفترة المختارة
  useEffect(() => {
    if (!currency) {
      setStatement(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    api<Statement>('GET', `/api/account-currencies/${currency.id}/statement?${params}`)
      .then((data) => {
        if (!cancelled) setStatement(data);
      })
      .catch((caught) => {
        if (!cancelled) setPageErr(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [currency?.id, from, to]);

  const doCopy = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(key);
    setTimeout(() => setCopied((current) => (current === key ? '' : current)), 1600);
  };
  const side = (balance: string) => (isNegative(balance) ? 'سالب' : '');

  // تبويبات الحسابات مجمّعة حسب الجهة
  const accGroups: { name: string; items: any[] }[] = [];
  for (const account of accounts ?? []) {
    let group = accGroups.find((g) => g.name === account.provider);
    if (!group) accGroups.push((group = { name: account.provider, items: [] }));
    const on = account.id === acc;
    group.items.push({
      label: account.name, cls: `xa-acc${on ? ' on' : ''}`, sel: on ? 'true' : 'false',
      go: () => {
        setAcc(account.id);
        setCur('');
        setFrom('');
        setTo('');
        setQ('');
        setCopied('');
      },
      off: account.status !== 'ACTIVE', offTxt: STATUS_LABEL[account.status], offPill: STATUS_PILL[account.status],
    });
  }

  // أقسام الحساب. تطبيق بلا عملات لا كشف له.
  // القرار 28: تبويبان فقط، «الكشف» (الافتتاحي) و«الحساب».
  const tabs: [Tab, string][] = [...(currency ? ([['st', 'الكشف']] as [Tab, string][]) : []), ['acc', 'الحساب']];
  const tab = tabs.some(([id]) => id === xtab) ? xtab : 'acc';

  // سجل التعديلات للحساب المختار، عند فتح تبويب «الحساب»
  useEffect(() => {
    setChanges(null);
    if (!acc || tab !== 'acc') return;
    let cancelled = false;
    api<{ changes: Change[] }>('GET', `/api/accounts/${acc}/changes`)
      .then((data) => {
        if (!cancelled) setChanges(data.changes);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [acc, tab]);

  const fields = A?.fields ?? [];
  const copyKey = `${acc}*`;
  const query = q.trim().toLowerCase();
  const rows = (statement?.rows ?? []).filter((row) => !query || `${row.title} ${row.kind}`.toLowerCase().includes(query));
  const shown = desc ? [...rows].reverse() : rows;
  const [thisFrom, thisTo] = monthRange(0);
  const [lastFrom, lastTo] = monthRange(-1);
  const presets: [string, string, string][] = [['كل الفترة', '', ''], ['هذا الشهر', thisFrom, thisTo], ['الشهر الماضي', lastFrom, lastTo]];
  const docs = (A?.documents ?? []).map((d) => {
    const n = d.expiry ? daysUntil(d.expiry) : null;
    const state = n === null ? null : n < 0 ? ['منتهية', 'pill bad'] : n <= 60 ? [`تنتهي خلال ${n} يوماً`, 'pill warn'] : ['سارية', 'pill ok'];
    return {
      title: `تم استخدام ${d.type} ${d.holder}`,
      meta: [d.expiry ? `تنتهي ${showDate(d.expiry)}` : 'بدون تاريخ انتهاء', d.note ?? ''].filter(Boolean).join(' · '),
      hasSt: !!state, st: state?.[0] ?? '', pill: state?.[1] ?? '',
    };
  });
  const note = (A?.notes ?? []).join('\n');

  // وصف سطر الكشف كما في اللوحات (قرار 05/12/2026 رقم 20): السطر الأول نوع الحركة والطرف، والثاني رقم العملية،
  // والثالث (كهرماني) عند الدين أو الخصم أو الربح. غير الحوالات يبقى بوصف القيد.
  const describe = (row: Statement['rows'][number]) => {
    const t = row.transfer;
    if (!t) return { l1: row.title, l2: row.kind === row.title ? '' : row.kind, l3: '', hasL3: false };
    const out = isNegative(row.amount);
    const l1 = t.type === 'INTERNAL' ? `نقل داخلي ${out ? 'إلى' : 'من'} ${t.party ?? ''}` : `${t.type === 'IN' ? 'استلام' : 'تسليم'} حوالة · ${t.party ?? ''}`;
    const l2 = [`رقم العملية ${t.number}`, t.fromOffice ? 'من رصيد المكتب' : '', t.gross ? `قبل الخصم ${money(t.gross)}` : ''].filter(Boolean).join(' · ');
    const l3 = t.discount ? `خصم ${money(t.discount)} · ليس ربحاً` : t.hasDebt ? 'عليها دين' : t.profit ? `ربح ${money(t.profit)} ${t.profitCurrency ?? ''}`.trim() : '';
    return { l1, l2, l3, hasL3: !!l3 };
  };
  const summary = config.totals;

  // كارد «حدود الحساب» كما في اللوحة: المتبقي من كل فترة، وزر «تعديل» يفتح الحساب في شاشة الحدود.
  const sup = A?.supports ?? { documents: true, limits: true, cards: false };
  const L = sup.limits ? limits?.accounts.find((a) => a.id === acc) : undefined;
  const lc = (() => {
    if (!L) return null;
    const unk = L.state === 'unknown';
    const rows = L.state === 'has' ? L.limits : [];
    const anyUnk = rows.some((l) => l.max === null);
    const worst = rows.reduce((top, l) => Math.max(top, levelOf(l, L.threshold)), 0);
    const cur = limitCurrencyOf(L);
    const RESET: Record<string, Record<string, string>> = {
      cal: { d: 'يتجدد منتصف الليل', w: `يتجدد يوم ${WSN[L.weekStart]}`, m: 'يتجدد أول الشهر' },
      roll: { d: 'آخر 24 ساعة', w: 'آخر 7 أيام', m: 'آخر 30 يوماً' },
    };
    const cols = ['d', 'w', 'm'].map((p) => {
      // إن وُجد للفترة حدّان يظهر الأقرب للحد، كما في شاشة الحدود
      const inPeriod = rows.filter((x) => x.period === p);
      const l = [...inPeriod].sort((x, y) => (y.max ? Number(y.used) / Number(y.max) : -1) - (x.max ? Number(x.used) / Number(x.max) : -1))[0];
      if (!l) return { label: PN[p], has: false, none: true, noneTxt: 'لا يوجد حد' };
      if (l.max === null) return { label: PN[p], has: false, none: true, noneTxt: 'غير معرّف' };
      const pc = (Number(l.used) / Number(l.max)) * 100;
      const cl = levelOf(l, L.threshold);
      return {
        label: PN[p], has: true, none: false, noneTxt: '',
        left: `${l.approximate ? '≈ ' : ''}${m0(Math.max(0, Number(l.max) - Number(l.used)))}`, max: m0(l.max),
        reset: [RESET[L.mode]![p], inPeriod.length > 1 ? KN[l.direction] : ''].filter(Boolean).join(' · '),
        leftStyle: { color: ['#142B4A', '#7A5200', '#A3291D'][cl] },
        bar: { width: `${Math.min(100, pc).toFixed(1)}%`, background: ['#16B8A6', '#F2B84B', '#D9534A'][cl] },
      };
    });
    const calc = L.mode === 'roll' ? 'متحرك' : `تقويمي${rows.some((x) => x.period === 'w') ? ` · الأسبوع يبدأ ${WSN[L.weekStart]}` : ''}`;
    return {
      sub: [rows.length ? KN[rows[0]!.direction] : '', cur, calc].filter(Boolean).join(' · '),
      cols, some: rows.length > 0, none: rows.length === 0, href: `/limits#${L.id}`,
      noneText: unk ? 'الليميت غير معروف بعد' : 'لا يوجد ليميت لهذا الحساب',
      state: unk ? 'غير معرّف' : !rows.length ? 'بدون ليميت' : worst === 2 ? 'وصل للحد' : worst === 1 ? 'قريب من الحد' : anyUnk ? 'معرّف جزئياً' : 'ضمن الحد',
      statePill: unk || !rows.length ? 'pill neutral' : worst === 2 ? 'pill bad' : worst === 1 ? 'pill warn' : anyUnk ? 'pill neutral' : 'pill ok',
    };
  })();

  const vm: any = {
    title: config.title, sub: config.sub, tabsLabel: config.tabsLabel, pageErr,
    hasTotals: !!summary && totals.length > 0, totalsLabel: summary?.label ?? '',
    totals: totals.map((t) => ({ label: summary?.currencies[t.currency] ?? `مجموع ${t.currency}`, value: `${money(t.total)} ${t.currency}` })),
    isEmpty: accounts !== null && accounts.length === 0, emptyText: config.emptyText, hasAccounts: !!A,
    accGroups,
    hasLc: !!lc, lc: lc ?? {},
    supLim: sup.limits, noLim: !sup.limits, supDocs: sup.documents, noDocs: !sup.documents, supCards: sup.cards, noCards: !sup.cards,
    cardsCls: sup.cards ? '' : ' ns',
    hasCards: (A?.cards ?? 0) > 0,
    cardsText: ((n: number) => (n === 1 ? 'بطاقة واحدة مسجّلة لهذا الحساب.' : n === 2 ? 'بطاقتان مسجّلتان لهذا الحساب.' : n <= 10 ? `${n} بطاقات مسجّلة لهذا الحساب.` : `${n} بطاقة مسجّلة لهذا الحساب.`))(A?.cards ?? 0),
    props: PROPS.map(([key, name, hint]) => ({ name, hint, txt: sup[key] ? 'يدعم' : 'لا يدعم', pill: sup[key] ? 'pill ok' : 'pill neutral' })),
    audit: (changes ?? []).map((c) => ({ d: c.date, t: c.time, what: c.what, det: c.detail, by: c.by })),
    noAudit: changes !== null && changes.length === 0,
    auditCount: ((n: number) => (n === 0 ? 'لا تعديلات' : n === 1 ? 'تعديل واحد' : n === 2 ? 'تعديلان' : n <= 10 ? `${n} تعديلات` : `${n} تعديلاً`))(changes?.length ?? 0),
    xTabs: tabs.map(([id, label]) => ({ label, cls: id === tab ? 'on' : '', sel: id === tab ? 'true' : 'false', go: () => setXtab(id) })),
    xt_st: tab === 'st' && !!statement, xt_acc: tab === 'acc',
    stTxt: A ? STATUS_LABEL[A.status] : '', stPill: A ? STATUS_PILL[A.status] : '',
    fields: fields.map((f, index) => {
      const done = copied === `${acc}:${index}`;
      return { label: f.label, val: f.value || '—', vcls: f.en ? 'en' : '', share: f.copy && !!f.value, bcls: `cpy${done ? ' ok2' : ''}`, btn: done ? '✓ نُسخ' : 'نسخ', aria: `نسخ ${f.label}`, copy: () => doCopy(`${acc}:${index}`, f.value) };
    }),
    copyAllCls: `btn mb${copied === copyKey ? ' cdone' : ''}`, copyAllTxt: copied === copyKey ? '✓ نُسخت' : 'نسخ الكل',
    copyAll: () => doCopy(copyKey, fields.filter((f) => f.copy && f.value).map((f) => `${f.label}: ${f.value}`).join('\n')),
    showCurBar: (A?.currencies.length ?? 0) > 1,
    curTabs: (A?.currencies ?? []).map((c) => {
      const on = c.id === currency?.id;
      return { code: c.currency, label: `رصيد ${c.currency}`, bal: `${money(c.balance)} ${c.currency}`, cls: on ? 'on' : '', sel: on ? 'true' : 'false', go: () => setCur(c.currency) };
    }),
    hasFlash: false, flash: '',
    bsName: A ? `${A.provider} – ${A.name}` : '', bsCur: currency?.currency ?? '',
    bsRange: `${from ? showDate(from) : 'بداية الحساب'} – ${to ? showDate(to) : 'اليوم'}`,
    bsFrom: from, bsTo: to, bsQ: q,
    bsOnFrom: (e: { target: { value: string } }) => setFrom(e.target.value),
    bsOnTo: (e: { target: { value: string } }) => setTo(e.target.value),
    bsOnQ: (e: { target: { value: string } }) => setQ(e.target.value),
    bsPresets: presets.map(([label, f, t]) => {
      const on = from === f && to === t;
      return { label, cls: `chipf${on ? ' on' : ''}`, pressed: on ? 'true' : 'false', go: () => { setFrom(f); setTo(t); } };
    }),
    bsSortLabel: desc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً', bsToggleSort: () => setDesc(!desc),
    bsSearching: !!query,
    bsOpenDate: showDate(statement?.opening.date ?? ''), bsOpenBal: statement ? money(statement.opening.balance) : '', bsOpenSide: statement ? side(statement.opening.balance) : '',
    bsRows: shown.map((row) => ({
      d: showDate(row.date), ...describe(row),
      dr: isNegative(row.amount) ? money(row.amount) : '', cr: isNegative(row.amount) ? '' : money(row.amount),
      bal: money(row.balance), side: side(row.balance),
    })),
    bsEmpty: shown.length === 0,
    // عند البحث: المجاميع والعدد للسطور الظاهرة فقط، كما في اللوحة
    bsDr: statement ? money(query ? sumAmounts(rows.filter((r) => isNegative(r.amount)).map((r) => r.amount)) : statement.totals.debit) : '',
    bsCr: statement ? money(query ? sumAmounts(rows.filter((r) => !isNegative(r.amount)).map((r) => r.amount)) : statement.totals.credit) : '',
    bsCount: statement ? (rows.length === 0 ? 'لا حركات' : rows.length === 1 ? 'حركة واحدة' : rows.length === 2 ? 'حركتان' : rows.length <= 10 ? `${rows.length} حركات` : `${rows.length} حركة`) : '',
    bsClose: statement ? money(statement.closing.balance) : '', bsCloseSide: statement ? side(statement.closing.balance) : '',
    bsCloseDate: showDate(statement?.closing.date ?? ''),
    xd: { none: docs.length === 0, list: docs, count: docs.length === 0 ? 'لا توجد وثائق' : docs.length === 1 ? 'وثيقة واحدة' : docs.length === 2 ? 'وثيقتان' : `${docs.length} وثائق`, pill: docs.length ? 'pill info' : 'pill neutral' },
    xn: { has: !!note, none: !note, text: note },
  };
  return <AccountPagesView vm={vm} />;
}

/** مفاتيح «خصائص الحساب» بنصوص اللوحات (القرار 27). */
const PROPS: ['documents' | 'limits' | 'cards', string, string][] = [
  ['documents', 'الوثائق', 'تُدار وثائق الحساب من صفحة الحساب'],
  ['limits', 'الليميت', 'يظهر ليميت الحساب في صفحة «حدود الحسابات» وفي صفحة الحساب'],
  ['cards', 'البطاقات والربط', 'يظهر الحساب للربط في صفحة «البطاقات والربط»، ويظهر قسمها في صفحة الحساب'],
];

/** الصفحات الأربع بعناوينها ونصوصها من لوحاتها. */
export const ACCOUNT_PAGES: Record<string, PageConfig> = {
  '/banks': {
    page: 'banks', title: 'البنوك', sub: 'بيانات كل حساب جاهزة للنسخ والمشاركة · رصيد كل عملة وكشفها',
    tabsLabel: 'الحسابات البنكية', emptyText: 'لا توجد حسابات بنكية بعد.',
  },
  '/egyptian-wallets': {
    page: 'egyptian-wallets', title: 'المحافظ المصرية', sub: 'فودافون كاش وإنستاباي · بيانات كل محفظة جاهزة للنسخ، مع رصيدها وحدودها وكشفها',
    tabsLabel: 'المحافظ', emptyText: 'لا توجد محافظ مصرية بعد.',
    totals: { label: 'ملخص الجنيه', currencies: { EGP: 'مجموع الجنيه في المحافظ' } },
  },
  '/palestinian-wallets': {
    page: 'palestinian-wallets', title: 'المحافظ الفلسطينية', sub: 'JAWWAL Pay وPalPay وMaalchat · بيانات كل محفظة جاهزة للنسخ، مع رصيدها بكل عملة وحدودها وكشفها',
    tabsLabel: 'المحافظ', emptyText: 'لا توجد محافظ فلسطينية بعد.',
    totals: { label: 'مجموع المحافظ', currencies: { ILS: 'مجموع الشيكل في المحافظ', USD: 'مجموع الدولار في المحافظ', JOD: 'مجموع الدينار في المحافظ' } },
  },
  '/usdt-platforms': {
    page: 'usdt-platforms', title: 'منصات USDT', sub: 'Binance وBybit وKraken وCash Plus · بيانات كل حساب وعناوين الإيداع جاهزة للنسخ، مع رصيده وكشفه',
    tabsLabel: 'حسابات المنصات', emptyText: 'لا توجد حسابات في منصات USDT بعد.',
    totals: { label: 'ملخص USDT', currencies: { USDT: 'مجموع USDT في المنصات' } },
  },
};
