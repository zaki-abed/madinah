/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { api } from '../../api';
import { formatAmount } from '../../money';
import '../../styles/funds.css';
import '../../styles/funds-extra.css';
import { errorMessage } from '../accounts/data';
import { EgpFundView } from './EgpFundView';
import { UsdtFundView } from './UsdtFundView';

// صفحتا «صندوق USDT» و«صندوق الجنيه» (لوحتا WeightedAvg.dc.html و Egp.dc.html). المنطق منقول من اللوحتين بنفس الأسماء.
// الصندوق دفتر يدوي: الحساب كله في القاعدة (fund_replay) ويأتي جاهزاً من الخادم، ولا يُعاد حسابه هنا.
// قرارات 03/12/2026: الصفقة المحفوظة لا تُعدَّل (إلغاء مع سبب ثم إدخال جديد)، والمسودة في الواجهة فقط حتى التأكيد.

type FundKey = 'usdt' | 'egp';
interface Deal {
  id: string; date: string; type: 'BUY' | 'SELL'; party: string; amount: string; rate: string; cancelled: boolean; reason: string | null;
  usd: string | null; sale: string | null; costSold: string | null; pnl: string | null; avg: string | null; stockAfter: string | null;
}
interface FundData {
  today: string;
  summary: { stock: string; avg: string; cost: string; perUnit: string; pnl: string };
  deals: Deal[];
  accounts: { name: string; balance: string }[];
  diff: string;
}
interface Draft { id: string; f: { date: string; type: 'BUY' | 'SELL'; party: string; amount: string; rate: string } }

const m2 = (value: string | null) => formatAmount(value ?? '0');
const abs = (value: string) => value.replace(/^-/, '');
const negative = (value: string | null) => !!value && value.startsWith('-') && Number(value) !== 0;
/** يحذف الأصفار الزائدة بعد الفاصلة، ويُبقي عدداً أدنى من الخانات. */
const trimZeros = (value: string, min = 0) => {
  const [whole = '0', fraction = ''] = value.split('.');
  const kept = fraction.replace(/0+$/, '').padEnd(min, '0');
  return kept ? `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${kept}` : whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};
const pct = (value: string | null) => `${trimZeros(value ?? '0')}%`;
const dmy = (date: string) => date.split('-').reverse().join('/');

/** معاينة «المبلغ بالدولار» في مسودة الجنيه: الكمية ÷ السعر بخانتين، بأعداد صحيحة بلا float. */
function previewUsd(amount: string, rate: string): string {
  const units = (text: string): bigint | null => {
    const clean = text.replace(/[,\s]/g, '');
    if (!/^\d+(\.\d{1,4})?$/.test(clean)) return null;
    const [whole = '0', fraction = ''] = clean.split('.');
    return BigInt(whole + fraction.padEnd(4, '0'));
  };
  const a = units(amount);
  const r = units(rate);
  if (a === null || r === null || a <= 0n || r <= 0n) return '0.00';
  const cents = (a * 200n + r) / (r * 2n);
  return formatAmount(`${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`);
}

const STRIKE = { textDecoration: 'line-through', color: '#4A5A70' };

function Fund({ fund }: { fund: FundKey }) {
  const isUsdt = fund === 'usdt';
  const U = isUsdt ? 'USDT' : 'ج.م';
  const [data, setData] = useState<FundData | null>(null);
  const [pageErr, setPageErr] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [showCancelled, setShowCancelled] = useState(false);
  const [fType, setFType] = useState('all');
  const [fMonth, setFMonth] = useState('all');
  const [error, setError] = useState('');
  const [cxId, setCxId] = useState<string | null>(null);
  const [cxReason, setCxReason] = useState('');
  const [cxErr, setCxErr] = useState('');
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    try {
      setData(await api<FundData>('GET', `/api/funds/${fund}`));
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, [fund]);
  useEffect(() => {
    document.title = `${isUsdt ? 'صندوق USDT' : 'صندوق الجنيه'} · مكتب المدينة`;
    void reload();
  }, [reload, isUsdt]);

  const deals = data?.deals ?? [];
  const live = deals.filter((d) => !d.cancelled);
  const S = data?.summary ?? { stock: '0', avg: '0', cost: '0', perUnit: '0.0000', pnl: '0' };

  const upd = (id: string, change: Partial<Draft['f']>) => {
    setError('');
    setDrafts((list) => list.map((d) => (d.id === id ? { ...d, f: { ...d.f, ...change } } : d)));
  };
  const setF = (id: string, key: keyof Draft['f']) => (event: ChangeEvent<HTMLInputElement>) => upd(id, { [key]: event.target.value });

  const draftRows = drafts.map((r) => ({
    key: r.id, cls: 'tx draft', editable: true, readOnly: false, f: r.f,
    liveUsd: previewUsd(r.f.amount, r.f.rate),
    qtyLabel: r.f.type === 'BUY' ? 'كمية الجنيه' : 'الكمية المباعة',
    buyCls: r.f.type === 'BUY' ? 'buy' : '', sellCls: r.f.type === 'SELL' ? 'sell' : '',
    setBuy: () => upd(r.id, { type: 'BUY' }), setSell: () => upd(r.id, { type: 'SELL' }),
    onDate: setF(r.id, 'date'), onParty: setF(r.id, 'party'), onAmount: setF(r.id, 'amount'), onRate: setF(r.id, 'rate'),
    modePill: 'pill warn',
    modeLabel: isUsdt ? 'مسودة · لا تدخل في أي حساب حتى التأكيد' : 'مسودة غير محفوظة · لا تؤثر إطلاقاً على المخزون أو الأرباح',
    confirmLabel: 'تأكيد وإضافة العملية',
    discard: () => { setError(''); setDrafts((list) => list.filter((d) => d.id !== r.id)); },
    confirm: async () => {
      if (saving) return;
      setSaving(true);
      try {
        await api('POST', `/api/funds/${fund}/deals`, r.f);
        setDrafts((list) => list.filter((d) => d.id !== r.id));
        setError('');
        await reload();
      } catch (caught) {
        setError(errorMessage(caught));
      } finally {
        setSaving(false);
      }
    },
  }));

  const shown = deals.filter((r) => (showCancelled || !r.cancelled) && (fType === 'all' || r.type === fType) && (fMonth === 'all' || r.date.slice(0, 7) === fMonth));
  const savedRows = shown.map((r) => {
    const buy = r.type === 'BUY';
    const strike = r.cancelled ? STRIKE : {};
    const o: any = {
      key: r.id, cls: `tx${r.cancelled ? ' cancel' : ''}`, editable: false, readOnly: true,
      date: dmy(r.date), typeLabel: buy ? 'شراء' : 'بيع', typePill: buy ? 'pill info' : 'pill bad',
      party: r.party || '—', active: !r.cancelled, isCancelled: r.cancelled,
      dateStyle: r.cancelled ? { color: '#4A5A70' } : {}, strike,
      amtStyle: r.cancelled ? strike : { color: buy ? '#136A43' : '#A3291D' },
      cancel: () => { setError(''); setCxId(r.id); setCxReason(''); setCxErr(''); },
    };
    if (isUsdt) {
      o.amount = m2(r.amount); o.rate = `${trimZeros(r.rate)}%`; o.pnl = ''; o.pnlStyle = {};
      if (r.cancelled) o.note = `ملغاة · السبب: ${r.reason || '—'}`;
      else if (buy) o.note = `متوسط التكلفة بعد الشراء: ${pct(r.avg)}`;
      else {
        o.note = `متوسط التكلفة عند البيع: ${pct(r.avg)}`;
        const loss = negative(r.pnl);
        o.pnl = `${loss ? 'خسارة: −' : 'ربح: +'}${m2(abs(r.pnl ?? '0'))} USDT`;
        o.pnlStyle = { color: loss ? '#A3291D' : '#136A43' };
      }
    } else {
      o.qtyLabel = buy ? 'كمية الجنيه' : 'الكمية المباعة';
      o.partyRole = buy ? 'الجهة' : 'العميل';
      o.amount = `${m2(r.amount)} ج.م`; o.rate = trimZeros(r.rate); o.usd = `$${m2(r.usd)}`;
      o.hasPnl = false; o.pnl = ''; o.pnlStyle = {};
      if (r.cancelled) o.details = [{ k: 'الحالة', v: 'ملغاة · لا تدخل في الحساب' }, { k: 'سبب الإلغاء', v: r.reason || '—' }];
      else if (buy) o.details = [
        { k: 'إضافة للمخزون', v: `+${m2(r.amount)} ج.م` },
        { k: 'التكلفة', v: `$${m2(r.usd)}` },
        { k: 'المخزون بعد الشراء', v: `${m2(r.stockAfter)} ج.م` }];
      else {
        o.details = [
          { k: 'قيمة البيع', v: `$${m2(r.sale)}` },
          { k: 'تكلفة المخزون', v: `$${m2(r.costSold)}` },
          { k: 'المتبقي', v: `${m2(r.stockAfter)} ج.م` }];
        const loss = negative(r.pnl);
        o.hasPnl = true;
        o.pnl = `${loss ? 'خسارة: −$' : 'ربح: +$'}${m2(abs(r.pnl ?? '0'))}`;
        o.pnlStyle = loss ? { background: '#FBE7E5', color: '#A3291D' } : { background: '#E2F4EC', color: '#136A43' };
      }
    }
    return o;
  });

  const cxRow = cxId ? deals.find((d) => d.id === cxId) : undefined;
  const matched = Number(data?.diff ?? '0') === 0;
  const pnlLoss = negative(S.pnl);
  const accountRows = (data?.accounts ?? []).map((w) => ({ name: w.name, bal: m2(w.balance) }));
  const months = [...new Set(deals.map((d) => d.date.slice(0, 7)))].sort().reverse();

  const vm: any = {
    pageErr, today: data?.today ?? '', saving,
    cxOpen: !!cxRow, cxReason, cxErr,
    cxDesc: cxRow ? `${cxRow.type === 'BUY' ? 'شراء' : 'بيع'} · ${cxRow.party || '—'} · ${dmy(cxRow.date)} · ${m2(cxRow.amount)} ${U}` : '',
    cxClose: () => { setCxId(null); setCxReason(''); setCxErr(''); },
    cxOnReason: (event: ChangeEvent<HTMLTextAreaElement>) => { setCxReason(event.target.value); setCxErr(''); },
    cxSave: async () => {
      const reason = cxReason.trim();
      if (!reason) { setCxErr('اكتب سبب الإلغاء.'); return; }
      if (!cxId || saving) return;
      setSaving(true);
      try {
        await api('POST', `/api/funds/deals/${cxId}/cancel`, { reason });
        setError('');
      } catch (caught) {
        // مثل اللوحة: رفض الإلغاء (مبيعات لاحقة تعتمد على هذا الشراء) يظهر تنبيهاً فوق السجل
        setError(errorMessage(caught));
      } finally {
        setCxId(null); setCxReason(''); setCxErr('');
        setSaving(false);
      }
      await reload();
    },
    platRows: accountRows, walRows: accountRows,
    matchPill: matched ? 'pill ok' : 'pill warn',
    matchTxt: isUsdt
      ? (matched ? '✓ مطابق لرصيد الصندوق' : `فرق ${m2(abs(data?.diff ?? '0'))} USDT عن رصيد الصندوق`)
      : (matched ? '✓ مطابق لمخزون الصندوق' : `فرق ${m2(abs(data?.diff ?? '0'))} ج.م عن مخزون الصندوق`),
    isUsdt, unit: 'USDT', amtLbl: 'الكمية (USDT)',
    balance: m2(S.stock), stock: m2(S.stock), stockUsd: `USD $${m2(S.cost)}`,
    avg: isUsdt ? pct(S.avg) : trimZeros(S.avg, 2),
    perEgp: `$${S.perUnit}`,
    pnl: `${pnlLoss ? '−$' : '+$'}${m2(abs(S.pnl))}`,
    pnlLabel: pnlLoss ? 'خسارة الفترة الحالية' : 'أرباح الفترة الحالية',
    pnlColor: { color: pnlLoss ? '#A3291D' : '#136A43' },
    savedCount: live.length, draftCount: drafts.length, hasDrafts: drafts.length > 0,
    // المسودات تبقى ظاهرة دائماً أعلى السجل، ولا تمسّها الفلاتر
    rows: [...draftRows, ...savedRows],
    error, clearError: () => setError(''),
    showCancelled, toggleCancelled: () => setShowCancelled((v) => !v),
    typeChips: ([['all', 'الكل'], ['BUY', 'شراء'], ['SELL', 'بيع']] as const).map(([key, label]) => ({
      label, on: fType === key ? 'true' : 'false', cls: fType === key ? 'on' : '', go: () => setFType(key),
    })),
    fMonth, onMonth: (event: ChangeEvent<HTMLSelectElement>) => setFMonth(event.target.value),
    monthOpts: [{ v: 'all', label: 'كل الأشهر' }, ...months.map((m) => ({ v: m, label: `${m.slice(5, 7)}/${m.slice(0, 4)}` }))],
    addDraft: () => {
      seq.current += 1;
      setError('');
      setDrafts((list) => [{ id: `d${seq.current}`, f: { date: data?.today ?? '', type: 'BUY', party: '', amount: '', rate: '' } }, ...list]);
    },
  };
  return isUsdt ? <UsdtFundView vm={vm} /> : <EgpFundView vm={vm} />;
}

export const UsdtFund = () => <Fund fund="usdt" />;
export const EgpFund = () => <Fund fund="egp" />;
