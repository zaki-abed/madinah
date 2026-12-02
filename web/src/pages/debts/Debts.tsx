/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/debts.css';
import '../../styles/customers-extra.css';
import { errorMessage } from '../accounts/data';
import { ageStr, CURRENCY_NAMES, daysBetween, DEBT_CURRENCIES, fmtD, sortedDebts, type Customer } from '../customers/shared';
import { DebtsView } from './DebtsView';

// شاشة «الديون» (لوحة Customers.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// الدين والسداد يُسجَّلان من نموذج الحوالة، وإضافة الزبون من صفحة «الزبائن».

type Age = 'all' | '30' | '60';
const m2 = (value: string) => formatAmount(value);

export function Debts() {
  const [list, setList] = useState<Customer[]>([]);
  const [today, setToday] = useState('');
  const [q, setQ] = useState('');
  const [cur, setCur] = useState('all');
  const [age, setAge] = useState<Age>('all');
  const [showPaid, setShowPaid] = useState(false);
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
    document.title = 'الديون · مكتب المدينة';
    void reload();
  }, [reload]);

  /** تاريخ أقدم دين مفتوح على الزبون بين كل عملاته. */
  const oldestOf = (c: Customer) => c.debts.reduce<string | null>((min, d) => (min === null || d.oldest < min ? d.oldest : min), null);
  const daysOf = (c: Customer) => {
    const oldest = oldestOf(c);
    return oldest && today ? daysBetween(oldest, today) : 0;
  };

  const totals = DEBT_CURRENCIES.map((k) => {
    const amounts = list.flatMap((c) => c.debts.filter((d) => d.currency === k).map((d) => d.amount));
    return { cur: k, name: CURRENCY_NAMES[k], amt: m2(sumAmounts(amounts)), people: `${amounts.length}${amounts.length === 1 ? ' زبون' : ' زبائن'}`, n: amounts.length };
  }).filter((t) => t.n > 0);
  const debtors = list.filter((c) => c.debts.length > 0);
  const late = debtors.filter((c) => daysOf(c) > 60).length;
  const query = q.trim();
  const digits = query.replace(/\s/g, '');

  const rows = list
    .filter((c) => {
      const open = c.debts.length > 0;
      const a = daysOf(c);
      if (!showPaid && !open) return false;
      if (cur !== 'all' && !c.debts.some((d) => d.currency === cur)) return false;
      if (age === '30' && !(open && a > 30)) return false;
      if (age === '60' && !(open && a > 60)) return false;
      if (query && !c.name.includes(query) && !(digits !== '' && c.phone.replace(/\s/g, '').includes(digits))) return false;
      return true;
    })
    .sort((a, b) => ((oldestOf(a) ?? '9') < (oldestOf(b) ?? '9') ? -1 : 1))
    .map((c) => {
      const open = sortedDebts(c);
      const oldest = oldestOf(c);
      const a = daysOf(c);
      const last = c.lastDebt;
      const lastWhat = !last ? (c.openings.length ? 'دين افتتاحي' : c.lastNumber ? `حوالة ${c.lastNumber}` : 'زبون جديد')
        : last.kind === 'unify' ? 'توحيد بالدولار'
        : last.kind === 'pay' ? `سدّد ${m2(last.amount)} ${last.currency}`
          : last.sourceAmount ? `أخذ ${m2(last.sourceAmount)} ج.م (${m2(last.amount)} ${last.currency})`
            : `أخذ ${m2(last.amount)} ${last.currency}`;
      const lastDate = last?.date ?? c.openings.reduce<string | null>((max, o) => (max === null || o.date > max ? o.date : max), null) ?? c.lastDate ?? c.createdAt;
      return {
        id: c.id, to: `/clients/${c.id}`, name: c.name, addr: c.address ?? '—', phone: c.phone, work: c.work ?? '—', stopped: !c.active,
        bals: open.map((d) => ({ amt: m2(d.amount), cur: d.currency })), paid: !open.length,
        age: oldest && today ? ageStr(oldest, today) : '—',
        ageCls: `age${!open.length ? ' a-x' : a > 60 ? ' a-b' : a > 30 ? ' a-w' : ' a-n'}`,
        last: fmtD(lastDate), lastWhat,
      };
    });

  const chip = <T extends string>(current: T, value: T, label: string, pick: (value: T) => void) => ({
    label, cls: current === value ? 'on' : '', pressed: current === value ? 'true' : 'false', go: () => pick(value),
  });
  const vm: any = {
    pageErr, totals, debtors: String(debtors.length),
    lateText: late ? `${late} عليهم دين أقدم من 60 يوماً` : 'لا يوجد دين أقدم من 60 يوماً', lateCls: late ? 'late' : 'cap',
    q, onQ: (e: { target: { value: string } }) => setQ(e.target.value),
    curChips: [chip(cur, 'all', 'الكل', setCur), ...DEBT_CURRENCIES.map((k) => chip(cur, k, k, setCur))],
    ageChips: [chip(age, 'all', 'الكل', setAge), chip(age, '30', 'أكثر من 30 يوماً', setAge), chip(age, '60', 'أكثر من 60 يوماً', setAge)],
    showPaid, togglePaid: () => setShowPaid((value) => !value),
    rows, noRows: !rows.length,
    countText: `${rows.length} من ${list.length} زبائن${showPaid ? '' : ' · المسدَّدون مخفيون'}`,
  };
  return <DebtsView vm={vm} />;
}
