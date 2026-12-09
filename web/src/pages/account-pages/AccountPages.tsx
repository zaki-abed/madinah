/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../../api';
import { STATUS_LABEL, STATUS_PILL, type AccountStatus } from '../../accountTypes';
import { useBalances } from '../../balances';
import { formatAmount, isNegative, sumAmounts } from '../../money';
import '../../styles/account-pages.css';
import { errorMessage } from '../accounts/data';
import { AccountPagesView } from './AccountPagesView';
import { useAccountTab, type TabAccount } from './accountTab';
import { useLimitsCard } from './limitsCard';
import { useStatement } from './statement';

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

/** الحساب كما تعيده الصفحة: حقول العرض، ومعها ما يحتاجه تبويب «الحساب» للتعديل. */
interface AccountView extends TabAccount {
  fields: { label: string; value: string; en: boolean; copy: boolean }[];
}
type Tab = 'st' | 'acc';

const HIDDEN = '••••••';
const showDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

export function AccountPages({ config }: { config: PageConfig }) {
  const location = useLocation();
  const balances = useBalances();
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [totals, setTotals] = useState<{ currency: string; total: string }[]>([]);
  const [acc, setAcc] = useState('');
  // صفحات الحسابات تفتح على «الكشف» (قرار 05/12/2026 رقم 14)
  const [xtab, setXtab] = useState<Tab>('st');
  const [copied, setCopied] = useState('');
  const [pageErr, setPageErr] = useState('');
  const [editOnOpen, setEditOnOpen] = useState(false);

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
        if (mode === 'edit') {
          setXtab('acc');
          setEditOnOpen(true);
        }
      })
      .catch((caught) => {
        if (!cancelled) setPageErr(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [config.page, config.title, location.hash]);

  const A = accounts?.find((a) => a.id === acc);
  // الكشف بمنطقه المشترك مع «البطاقات والربط»
  const st = useStatement(A);

  const doCopy = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(key);
    setTimeout(() => setCopied((current) => (current === key ? '' : current)), 1600);
  };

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
        setCopied('');
      },
      off: account.status !== 'ACTIVE', offTxt: STATUS_LABEL[account.status], offPill: STATUS_PILL[account.status],
    });
  }

  // أقسام الحساب. تطبيق بلا عملات لا كشف له.
  // القرار 28: تبويبان فقط، «الكشف» (الافتتاحي) و«الحساب».
  const tabs: [Tab, string][] = [...(st.has ? ([['st', 'الكشف']] as [Tab, string][]) : []), ['acc', 'الحساب']];
  const tab = tabs.some(([id]) => id === xtab) ? xtab : 'acc';

  // بعد كل حفظ: تُعاد قراءة الحسابات، ويبقى الحساب المختار مفتوحاً (أو الأول إن حُذف)
  const reload = async () => {
    const data = await api<{ accounts: AccountView[]; totals: { currency: string; total: string }[] }>('GET', `/api/account-pages/${config.page}`);
    setAccounts(data.accounts);
    setTotals(data.totals);
    setAcc((current) => (data.accounts.some((a) => a.id === current) ? current : data.accounts[0]?.id ?? ''));
  };
  const t = useAccountTab(A, { active: tab === 'acc', reload, editOnOpen, onEditOpened: () => setEditOnOpen(false) });

  const fields = A?.fields ?? [];
  const copyKey = `${acc}*`;
  const summary = config.totals;

  const sup = A?.supports ?? { documents: true, limits: true, cards: false };
  const lc = useLimitsCard(acc, sup.limits);

  const vm: any = {
    title: config.title, crumb: A ? `${A.provider} – ${A.name}` : '', sub: config.sub, tabsLabel: config.tabsLabel, pageErr: pageErr || st.err,
    hasTotals: !!summary && totals.length > 0, totalsLabel: summary?.label ?? '',
    totals: totals.map((t) => ({ label: summary?.currencies[t.currency] ?? `مجموع ${t.currency}`, value: `${money(t.total)} ${t.currency}` })),
    isEmpty: accounts !== null && accounts.length === 0, emptyText: config.emptyText, hasAccounts: !!A,
    accGroups,
    lc, t, supLim: sup.limits,
    xTabs: tabs.map(([id, label]) => ({ label, cls: id === tab ? 'on' : '', sel: id === tab ? 'true' : 'false', go: () => setXtab(id) })),
    st, xt_st: tab === 'st' && st.ready, xt_acc: tab === 'acc',
    stTxt: A ? STATUS_LABEL[A.status] : '', stPill: A ? STATUS_PILL[A.status] : '',
    fields: fields.map((f, index) => {
      const done = copied === `${acc}:${index}`;
      return { label: f.label, val: f.value || '—', vcls: f.en ? 'en' : '', share: f.copy && !!f.value, bcls: `cpy${done ? ' ok2' : ''}`, btn: done ? '✓ نُسخ' : 'نسخ', aria: `نسخ ${f.label}`, copy: () => doCopy(`${acc}:${index}`, f.value) };
    }),
    copyAllCls: `btn mb${copied === copyKey ? ' cdone' : ''}`, copyAllTxt: copied === copyKey ? '✓ نُسخت' : 'نسخ الكل',
    copyAll: () => doCopy(copyKey, fields.filter((f) => f.copy && f.value).map((f) => `${f.label}: ${f.value}`).join('\n')),
  };
  return <AccountPagesView vm={vm} />;
}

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
