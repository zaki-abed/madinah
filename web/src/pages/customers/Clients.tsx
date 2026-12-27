/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import '../../styles/clients.css';
import '../../styles/customers-extra.css';
import { errorMessage } from '../accounts/data';
import { ClientsView } from './ClientsView';
import { CustomerDialog, DEBT_CURRENCIES, fmtD, lastWhatOf, type Customer } from './shared';

// شاشة «الزبائن» (لوحة Clients.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.

type View = 'all' | 'debt' | 'clear';

export function Clients() {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<Customer[]>([]);
  const [today, setToday] = useState('');
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('all');
  // «+ إضافة زبون جديد» من نموذج الحوالة يفتح النافذة مباشرة
  const [modal, setModal] = useState(params.get('add') === '1');
  const [flash, setFlash] = useState('');
  const [pageErr, setPageErr] = useState('');

  const reload = useCallback(async () => {
    try {
      const data = await api<{ today: string; customers: Customer[] }>('GET', '/api/customers');
      setList(data.customers);
      setToday(data.today);
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    document.title = 'الزبائن · مكتب المدينة';
    void reload();
  }, [reload]);

  const query = q.trim();
  const digits = query.replace(/\s/g, '');
  // «عليه دين»: مؤقت أو قديم (القاعدة 48)، والعملات من النوعين بلا جمع للمبالغ
  const owes = (c: Customer) => c.debts.length > 0 || c.legacy.length > 0;
  const withDebt = list.filter(owes).length;
  const noDebt = list.length - withDebt;
  const rows = list
    .filter((c) => {
      const has = owes(c);
      if (view === 'debt' && !has) return false;
      if (view === 'clear' && has) return false;
      if (query && !c.name.includes(query) && !(c.address ?? '').includes(query) && !c.phone.replace(/\s/g, '').includes(digits)) return false;
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
    .map((c) => {
      const currencies = DEBT_CURRENCIES.filter((k) => c.debts.some((d) => d.currency === k) || c.legacy.some((d) => d.currency === k));
      return {
        id: c.id, to: `/clients/${c.id}`, name: c.name, addr: c.address ?? '—', phone: c.phone, work: c.work ?? '—', stopped: !c.active,
        debt: currencies.length ? 'عليه دين' : 'لا يوجد دين', hasCurs: currencies.length > 0, curs: currencies.join(' · '),
        debtCls: `age${currencies.length ? ' a-d' : ' a-z'}`,
        last: fmtD(c.lastDate ?? c.createdAt), lastWhat: lastWhatOf(c),
      };
    });
  const V = (k: View, label: string, n: number) => ({
    label, n: String(n), cls: view === k ? 'on' : '', pressed: view === k ? 'true' : 'false', go: () => setView(k),
  });
  const close = () => {
    setModal(false);
    if (params.has('add')) setParams({}, { replace: true });
  };

  const vm: any = {
    stats: [
      { label: 'كل الزبائن', n: String(list.length), sub: 'المسجّلون في النظام', css: { '--c': 'var(--c-brand)' }, go: () => setView('all') },
      { label: 'عليهم دين', n: String(withDebt), sub: 'تفاصيل الأرصدة في صفحة الديون', css: { '--c': '#D9826F' }, go: () => setView('debt') },
      { label: 'بدون دين', n: String(noDebt), sub: 'لا يوجد عليهم رصيد مفتوح', css: { '--c': 'var(--c-in)' }, go: () => setView('clear') },
    ],
    views: [V('all', 'الكل', list.length), V('debt', 'عليهم دين', withDebt), V('clear', 'بدون دين', noDebt)],
    q, onQ: (e: { target: { value: string } }) => setQ(e.target.value),
    rows, noRows: !rows.length, countText: `${rows.length} من ${list.length} زبائن`,
    flash, pageErr,
    openAdd: () => {
      setModal(true);
      setFlash('');
    },
    dialog: modal && today ? (
      <CustomerDialog
        customer={null}
        today={today}
        onClose={close}
        onSaved={async (name) => {
          close();
          setView('all');
          await reload();
          setFlash(`تمت إضافة «${name}» إلى قائمة الزبائن.`);
        }}
      />
    ) : null,
  };
  return <ClientsView vm={vm} />;
}
