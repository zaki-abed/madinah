/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { api } from '../../api';
import { formatAmount, sumAmounts } from '../../money';
import '../../styles/expenses.css';
import '../../styles/expenses-extra.css';
import { errorMessage } from '../accounts/data';
import { ExpensesView } from './ExpensesView';

// شاشة «المصاريف» (لوحة Expenses.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// كل مصروف يُخصم من حساب ويظهر في كشفه. لا تعديل بعد الحفظ: إلغاء بسبب ثم إدخال جديد.
// البنود والأنواع تُدار من «إدارة البنود». «المستفيد» إلزامي لبند «المكافآت» فقط، من فريق العمل.

interface ExpType { id: string; name: string; active: boolean; uses: number }
interface Category { id: string; name: string; active: boolean; bonus: boolean; tone: string; uses: number; types: ExpType[] }
interface Account { id: string; name: string; currency: string; balance: string; active: boolean }
interface Expense {
  id: string; number: string; date: string; categoryId: string; typeId: string; type: string; beneficiary: string | null;
  accountCurrencyId: string; account: string; currency: string; amount: string; note: string | null; by: string | null;
  cancelled: boolean; reason: string | null;
}
interface ExpData { today: string; categories: Category[]; accounts: Account[]; team: { id: string; name: string }[]; expenses: Expense[] }
interface Form { cat: string; type: string; ben: string; acc: string; amount: string; date: string; note: string }
type Edit = { k: 'cat' | 'type'; id: string; v: string } | null;

const TONE: Record<string, [color: string, pill: string]> = {
  navy: ['var(--c-brand)', 'tp tr'], teal: ['#16B8A6', 'tp ops'], amber: ['#E0A12B', 'tp dbt'], slate: ['#6E86A8', 'tp in'],
};
const m2 = (value: string) => formatAmount(value);
const dmy = (date: string) => date.split('-').reverse().join('/');
const mLbl = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const cnt = (n: number) => (n === 0 ? 'لا مصاريف' : n === 1 ? 'مصروف واحد' : n === 2 ? 'مصروفان' : n <= 10 ? `${n} مصاريف` : `${n} مصروفاً`);
/** مجموع كل عملة على حدة، بلا تحويل وبلا float. */
function sumBy(list: Expense[]): string[] {
  const order: string[] = [];
  const groups: Record<string, string[]> = {};
  for (const r of list) {
    if (!groups[r.currency]) { groups[r.currency] = []; order.push(r.currency); }
    groups[r.currency]!.push(r.amount);
  }
  return order.map((c) => `${m2(sumAmounts(groups[c]!))} ${c}`);
}
/** مبلغ أدخله المستخدم: رقم موجب بأربع خانات عشرية على الأكثر، وإلا null. */
function readAmount(text: string): string | null {
  const clean = text.replace(/[,\s]/g, '');
  return /^\d{1,14}(\.\d{1,4})?$/.test(clean) && /[1-9]/.test(clean) ? clean : null;
}
const EMPTY: Form = { cat: '', type: '', ben: '', acc: '', amount: '', date: '', note: '' };

export function Expenses() {
  const [data, setData] = useState<ExpData | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [q, setQ] = useState('');
  const [month, setMonth] = useState('');
  const [acc, setAcc] = useState('');
  const [cat, setCat] = useState('all');
  const [showCancelled, setShowCancelled] = useState(false);
  const [modal, setModal] = useState<'' | 'add' | 'cats' | 'cancel'>('');
  const [f, setFState] = useState<Form>(EMPTY);
  const [fErr, setFErr] = useState('');
  const [ed, setEd] = useState<Edit>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newCat, setNewCat] = useState('');
  const [catErr, setCatErr] = useState('');
  const [cId, setCId] = useState<string | null>(null);
  const [cReason, setCReason] = useState('');
  const [cErr, setCErr] = useState('');
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      const loaded = await api<ExpData>('GET', '/api/expenses');
      setData(loaded);
      setMonth((current) => current || loaded.today.slice(0, 7));
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);
  useEffect(() => {
    document.title = 'المصاريف · مكتب المدينة';
    void reload();
  }, [reload]);

  const TODAY = data?.today ?? '';
  const cats = data?.categories ?? [];
  const ACCS = data?.accounts ?? [];
  const all = data?.expenses ?? [];
  const catOf = (id: string) => cats.find((c) => c.id === id);
  const accOf = (id: string) => ACCS.find((a) => a.id === id);
  const inMonth = (r: Expense) => month === 'all' || r.date.slice(0, 7) === month;
  const live = all.filter((r) => !r.cancelled);
  const period = month === 'all' ? 'كل الأشهر' : month ? mLbl(month) : '';

  // ───────────── ملخص البنود ─────────────
  const sumCards = cats.filter((c) => c.active || live.some((r) => r.categoryId === c.id)).map((c) => {
    const l = live.filter((r) => r.categoryId === c.id && inMonth(r));
    const tot = sumBy(l);
    return { key: c.id, name: c.name, period, style: { ['--c' as any]: (TONE[c.tone] ?? TONE.slate!)[0] }, tot, none: !tot.length, count: cnt(l.length) };
  });

  // ───────────── السجل ─────────────
  const needle = q.trim().toLowerCase();
  const list = all.filter((r) => {
    if (!inMonth(r)) return false;
    if (cat !== 'all' && r.categoryId !== cat) return false;
    if (acc && r.accountCurrencyId !== acc) return false;
    if (!showCancelled && r.cancelled) return false;
    if (needle && !`${r.number} ${r.type} ${r.note ?? ''} ${r.beneficiary ?? ''}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const rows = list.map((r) => {
    const c = catOf(r.categoryId);
    return {
      key: r.id, id: r.number, date: dmy(r.date), cat: c?.name ?? '', catCls: (TONE[c?.tone ?? 'slate'] ?? TONE.slate!)[1], type: r.type,
      ben: r.beneficiary || '—', acc: `${r.account} · ${r.currency}`, amt: `−${m2(r.amount)} ${r.currency}`,
      note: r.note || '—', by: r.by ?? '—', cancelled: r.cancelled, reason: r.reason ?? '', active: !r.cancelled, rowCls: r.cancelled ? 'cx' : '',
      cancel: () => { setModal('cancel'); setCId(r.id); setCReason(''); setCErr(''); },
    };
  });
  const months = [...new Set(all.map((r) => r.date.slice(0, 7)))].sort().reverse();
  if (TODAY && !months.includes(TODAY.slice(0, 7))) months.unshift(TODAY.slice(0, 7));
  const monthOpts = [...months.map((m) => ({ v: m, label: mLbl(m) })), { v: 'all', label: 'كل الأشهر' }];
  const chip = (key: string, label: string, on: boolean, go: () => void) => ({ key, label, cls: on ? 'on' : '', pressed: on ? 'true' : 'false', go });
  const catChips = [chip('all', 'الكل', cat === 'all', () => setCat('all')), ...cats.map((c) => chip(c.id, c.name, cat === c.id, () => setCat(c.id)))];
  const usedAccounts = new Set(all.map((r) => r.accountCurrencyId));
  const accOpts = ACCS.filter((a) => a.active || usedAccounts.has(a.id)).map((a) => ({ id: a.id, name: `${a.name} · ${a.currency}` }));
  const liveShown = list.filter((r) => !r.cancelled);

  // ───────────── نافذة الإضافة ─────────────
  const setF = (patch: Partial<Form>) => { setFState((current) => ({ ...current, ...patch })); setFErr(''); };
  const fCat = catOf(f.cat);
  const fAcc = accOf(f.acc);
  const amount = readAmount(f.amount);
  const fits = !!fAcc && !!amount && Number(sumAmounts([fAcc.balance, `-${amount}`])) >= 0;
  const saveAdd = async () => {
    let e = '';
    if (!fCat) e = 'اختر البند.';
    else if (!f.type) e = 'اختر النوع.';
    else if (fCat.bonus && !f.ben) e = 'اختر المستفيد من فريق العمل.';
    else if (!f.date) e = 'أدخل التاريخ.';
    else if (f.date > TODAY) e = 'لا يمكن أن يكون تاريخ المصروف في المستقبل.';
    else if (!fAcc) e = 'اختر الحساب.';
    else if (!amount) e = 'أدخل مبلغاً صحيحاً أكبر من صفر.';
    else if (!fits) e = `المبلغ أكبر من رصيد الحساب المتاح (${m2(fAcc.balance)} ${fAcc.currency}).`;
    if (e) { setFErr(e); return; }
    if (saving) return;
    setSaving(true);
    try {
      await api('POST', '/api/expenses', {
        categoryId: f.cat, typeId: f.type, beneficiaryId: fCat!.bonus ? f.ben : '', date: f.date, accountCurrencyId: f.acc, amount, note: f.note,
      });
      setModal('');
      setMonth(f.date.slice(0, 7));
      await reload();
    } catch (caught) {
      setFErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  // ───────────── نافذة البنود ─────────────
  /** ينفّذ طلب إدارة البنود ثم يعيد التحميل، وخطؤه يظهر داخل النافذة. */
  const catAction = async (work: () => Promise<unknown>, after?: () => void) => {
    if (saving) return;
    setSaving(true);
    try {
      await work();
      setCatErr('');
      after?.();
      await reload();
    } catch (caught) {
      setCatErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };
  const saveEd = () => {
    if (!ed) return;
    const v = ed.v.trim();
    if (!v) { setCatErr('الاسم لا يكون فارغاً.'); return; }
    void catAction(() => api('PATCH', ed.k === 'cat' ? `/api/expense-categories/${ed.id}` : `/api/expense-types/${ed.id}`, { name: v }), () => setEd(null));
  };
  const catBlocks = cats.map((c) => {
    const editing = ed?.k === 'cat' && ed.id === c.id;
    return {
      key: c.id, name: c.name, state: c.active ? 'فعّال' : 'موقوف', pill: c.active ? 'pill ok' : 'pill neutral',
      uses: c.uses ? `${c.uses} مصروف مسجّل` : 'لا مصاريف عليه',
      toggleLbl: c.uses ? (c.active ? 'إيقاف البند' : 'تفعيل البند') : 'حذف البند', toggleCls: c.uses ? 'tb-b' : 'tb-b del',
      editing, notEditing: !editing,
      edit: () => { setCatErr(''); setEd({ k: 'cat', id: c.id, v: c.name }); },
      toggle: () => {
        if (c.uses) void catAction(() => api('PATCH', `/api/expense-categories/${c.id}`, { active: !c.active }));
        else if (c.bonus) setCatErr('بند «المكافآت» أساسي ولا يُحذف.');
        else void catAction(() => api('DELETE', `/api/expense-categories/${c.id}`), () => setCat((current) => (current === c.id ? 'all' : current)));
      },
      types: c.types.map((t) => {
        const te = ed?.k === 'type' && ed.id === t.id;
        return {
          key: t.id, name: t.name, n: t.uses ? `· ${t.uses}` : '', cls: `tch${t.active ? '' : ' off'}`, actCls: t.uses ? 'tx' : 'tx del', editing: te, notEditing: !te,
          edit: () => { setCatErr(''); setEd({ k: 'type', id: t.id, v: t.name }); },
          actLbl: t.uses ? (t.active ? 'إيقاف النوع' : 'تفعيل النوع') : 'حذف النوع', actIcon: t.uses ? (t.active ? '⏸' : '↺') : '×',
          act: () => void catAction(() => (t.uses ? api('PATCH', `/api/expense-types/${t.id}`, { active: !t.active }) : api('DELETE', `/api/expense-types/${t.id}`))),
        };
      }),
      draft: drafts[c.id] ?? '',
      onDraft: (event: ChangeEvent<HTMLInputElement>) => setDrafts((d) => ({ ...d, [c.id]: event.target.value })),
      add: () => {
        const v = (drafts[c.id] ?? '').trim();
        if (!v) { setCatErr('اكتب اسم النوع.'); return; }
        void catAction(() => api('POST', `/api/expense-categories/${c.id}/types`, { name: v }), () => setDrafts((d) => ({ ...d, [c.id]: '' })));
      },
    };
  });
  const addCat = () => {
    const v = newCat.trim();
    if (!v) { setCatErr('اكتب اسم البند.'); return; }
    void catAction(() => api('POST', '/api/expense-categories', { name: v }), () => setNewCat(''));
  };

  // ───────────── الإلغاء ─────────────
  const cRow = all.find((r) => r.id === cId);
  const saveCancel = async () => {
    const why = cReason.trim();
    if (!why) { setCErr('سبب الإلغاء إلزامي.'); return; }
    if (!cRow || saving) return;
    setSaving(true);
    try {
      await api('POST', `/api/expenses/${cRow.id}/cancel`, { reason: why });
      setModal('');
      await reload();
    } catch (caught) {
      setCErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const vm: any = {
    pageErr, saving,
    openAdd: () => { setModal('add'); setFErr(''); setFState({ ...EMPTY, date: TODAY }); },
    openCats: () => { setModal('cats'); setCatErr(''); },
    sumCards,
    q, onQ: (event: ChangeEvent<HTMLInputElement>) => setQ(event.target.value),
    month, monthOpts, onMonth: (event: ChangeEvent<HTMLSelectElement>) => setMonth(event.target.value),
    acc, accOpts, onAcc: (event: ChangeEvent<HTMLSelectElement>) => setAcc(event.target.value),
    catChips,
    showCancelled, toggleCancelled: () => setShowCancelled((v) => !v),
    rows, empty: !!data && !rows.length,
    countText: `${cnt(liveShown.length)} · ${period}${list.length > liveShown.length ? ` · و${list.length - liveShown.length} ملغى` : ''}`,
    sumAll: sumBy(liveShown),

    isAdd: modal === 'add', closeAdd: () => setModal(''), saveAdd,
    f, today: TODAY,
    fCatChips: cats.filter((c) => c.active).map((c) => chip(c.id, c.name, f.cat === c.id, () => setF({ cat: c.id, type: '', ben: '' }))),
    fTypeOpts: fCat ? fCat.types.filter((t) => t.active).map((t) => ({ id: t.id, name: t.name })) : [],
    team: data?.team ?? [], fIsBonus: !!fCat?.bonus,
    onType: (event: ChangeEvent<HTMLSelectElement>) => setF({ type: event.target.value }),
    onDate: (event: ChangeEvent<HTMLInputElement>) => setF({ date: event.target.value }),
    onBen: (event: ChangeEvent<HTMLSelectElement>) => setF({ ben: event.target.value }),
    onFAcc: (event: ChangeEvent<HTMLSelectElement>) => setF({ acc: event.target.value }),
    onAmt: (event: ChangeEvent<HTMLInputElement>) => setF({ amount: event.target.value }),
    onNote: (event: ChangeEvent<HTMLTextAreaElement>) => setF({ note: event.target.value }),
    fAccOpts: ACCS.filter((a) => a.active).map((a) => ({ id: a.id, label: `${a.name} · ${a.currency}` })),
    fHasBal: !!fAcc, fBal: fAcc ? `${m2(fAcc.balance)} ${fAcc.currency}` : '', fCurLbl: fAcc ? `(${fAcc.currency})` : '',
    fPreview: fits, fPrevAmt: fAcc && amount ? `${m2(amount)} ${fAcc.currency}` : '', fPrevAcc: fAcc ? `${fAcc.name} · ${fAcc.currency}` : '',
    fPrevAfter: fAcc && amount ? `${m2(sumAmounts([fAcc.balance, `-${amount}`]))} ${fAcc.currency}` : '',
    fErr,

    isCats: modal === 'cats', closeCats: () => { setModal(''); setEd(null); },
    edVal: ed?.v ?? '', onEd: (event: ChangeEvent<HTMLInputElement>) => { setEd((current) => (current ? { ...current, v: event.target.value } : current)); setCatErr(''); },
    saveEd, cancelEd: () => { setEd(null); setCatErr(''); }, catBlocks,
    newCat, onNewCat: (event: ChangeEvent<HTMLInputElement>) => setNewCat(event.target.value), addCat, catErr,

    isCancel: modal === 'cancel' && !!cRow, cId: cRow?.number ?? '',
    cDesc: cRow ? `${catOf(cRow.categoryId)?.name ?? ''} · ${cRow.type} · ${dmy(cRow.date)} · ${m2(cRow.amount)} ${cRow.currency}` : '',
    cReason, onReason: (event: ChangeEvent<HTMLTextAreaElement>) => { setCReason(event.target.value); setCErr(''); }, cErr,
    closeCancel: () => setModal(''), saveCancel,
  };
  return <ExpensesView vm={vm} />;
}
