/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { TEMPLATES, linkedIds, type Field, type FormValues, type TemplateKey } from '@shared/accountTemplates';
import { api } from '../../api';
import { STATUS_LABEL, type AccountStatus } from '../../accountTypes';
import { DateCell, officeToday } from '../../components/DateCell';
import { formatAmount } from '../../money';
import '../../styles/account-tab.css';
import { errorMessage, movementsText } from '../accounts/data';
import { Cur } from '../../components/Cur';

// تبويب «الحساب» المشترك (القرارات 27–30 في 05/12/2026، من لوحة BankAccounts.dc.html):
// الخصائص، والتعديل لكل قسم (البيانات، الخصائص، كل وثيقة، الملاحظات)، وعملات الحساب، وحذفه، وسجل التعديلات.
// تستعمله صفحات الحسابات الأربع وصفحة «البطاقات والربط» بالمنطق نفسه والأجزاء نفسها.

export type Supports = { documents: boolean; limits: boolean; cards: boolean };
export interface TabDocument { id: string; type: string; holder: string; expiry: string | null; note: string | null }
export interface TabAccount {
  id: string;
  provider: string;
  name: string;
  status: AccountStatus;
  template: TemplateKey;
  details: FormValues;
  responsibleId: string | null;
  currencies: { id: string; currency: string; balance: string }[];
  documents: TabDocument[];
  notes: string[];
  supports: Supports;
  cards: number;
  addable: string[];
  hasMovements: boolean;
  movementsCount: number;
}
interface Change { date: string; time: string; what: string; detail: string; by: string }
interface DocVals { type: string; holder: string; expiry: string; note: string }
type Ed =
  | null
  | { sec: 'data'; name: string; status: AccountStatus; owner: string; vals: FormValues }
  | { sec: 'props'; vals: Supports }
  | { sec: 'note'; text: string }
  | { sec: 'doc'; id: string; vals: DocVals }
  | { sec: 'docnew'; vals: DocVals };

const PROPS: [keyof Supports, string, string][] = [
  ['documents', 'الوثائق', 'تُدار وثائق الحساب من صفحة الحساب'],
  ['limits', 'الليميت', 'يظهر ليميت الحساب في صفحة «حدود الحسابات» وفي صفحة الحساب'],
  ['cards', 'البطاقات والربط', 'يظهر الحساب للربط في صفحة «البطاقات والربط»، ويظهر قسمها في صفحة الحساب'],
];
const STATUSES: AccountStatus[] = ['ACTIVE', 'RESTRICTED', 'FROZEN', 'CLOSED'];
const count = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
const showDate = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const daysUntil = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${officeToday()}T00:00:00Z`)) / 86_400_000);
/** تسمية الحقل كما في صفحة الحساب (تطابق detailLabel في الخادم). */
const labelOf = (field: Field, suffix: string) =>
  field.k === 'iban_JOD' ? 'IBAN الدينار' : field.k.startsWith('addr_') ? `عنوان الإيداع USDT · ${field.k.slice(5)}` : field.label + suffix;
/** اسم سطر الجهة المقفل حسب قالبها. */
const PROVIDER_LABEL: Partial<Record<TemplateKey, string>> = { bank: 'البنك', crypto: 'المنصة' };

export function useAccountTab(
  A: TabAccount | undefined,
  opts: { active: boolean; reload: () => Promise<unknown> | void; editOnOpen?: boolean; onEditOpened?: () => void },
) {
  const [ed, setEd] = useState<Ed>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [tick, setTick] = useState(0);
  const [staff, setStaff] = useState<{ id: string; name: string; isActive: boolean }[]>([]);
  const [addCur, setAddCur] = useState({ currency: '', amount: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = A?.id ?? '';

  // الانتقال لحساب آخر يغلق أي تعديل مفتوح
  useEffect(() => {
    setEd(null);
    setErr('');
    setSaved('');
    setConfirmDelete(false);
    setAddCur({ currency: '', amount: '' });
  }, [id]);

  useEffect(() => {
    setChanges(null);
    if (!id || !opts.active) return;
    let cancelled = false;
    api<{ changes: Change[] }>('GET', `/api/accounts/${id}/changes`)
      .then((data) => {
        if (!cancelled) setChanges(data.changes);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, opts.active, tick]);

  useEffect(() => {
    if (!opts.active || staff.length) return;
    api<{ members: { id: string; name: string; isActive: boolean }[] }>('GET', '/api/team')
      .then((data) => setStaff(data.members))
      .catch(() => undefined);
  }, [opts.active, staff.length]);

  const open = (next: Ed) => {
    setEd(next);
    setErr('');
    setSaved('');
  };
  const startData = useCallback(() => {
    if (!A) return;
    setEd({ sec: 'data', name: A.name, status: A.status, owner: A.responsibleId ?? '', vals: { ...A.details } });
    setErr('');
    setSaved('');
  }, [A]);

  // «#المعرّف:edit» من «الحسابات والخزائن»: يفتح بيانات الحساب بوضع التعديل مرة واحدة
  useEffect(() => {
    if (!opts.editOnOpen || !A || !opts.active) return;
    startData();
    opts.onEditOpened?.();
  }, [opts.editOnOpen, opts.active, A, startData]); // eslint-disable-line react-hooks/exhaustive-deps

  /** ينفّذ الحفظ، ثم يغلق التعديل ويحدّث الصفحة والسجل. الخطأ يبقى ظاهراً في القسم نفسه. */
  const act = async <T,>(work: () => Promise<T>, message: (result: T) => string) => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const result = await work();
      setEd(null);
      setSaved(message(result));
      await opts.reload();
      setTick((n) => n + 1);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    setEd(null);
    setErr('');
  };

  // ───────────── بيانات الحساب ─────────────
  const dataEd = ed?.sec === 'data' ? ed : null;
  const currencies = (A?.currencies ?? []).map((c) => c.currency);
  const efields = dataEd && A
    ? (() => {
        const linked = A.template === 'ip' ? linkedIds(dataEd.vals) : [];
        return TEMPLATES[A.template].ident(dataEd.vals, currencies, linked).flatMap((group, groupIndex) => {
          const index = group.title ? /(\d+)$/.exec(group.title)?.[1] : undefined;
          const suffix = index && linked.length > 1 ? ` ${index}` : '';
          return group.fields.map((field, fieldIndex) => {
            const raw = dataEd.vals[field.k];
            const set = (value: string | string[]) => setEd({ ...dataEd, vals: { ...dataEd.vals, [field.k]: value } });
            const chosen = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
            return {
              // أول حقل في مجموعة لها عنوان يحمل العنوان وشرحه، فتظهر المجموعة قسماً واضحاً في نموذج التعديل
              groupTitle: fieldIndex === 0 && groupIndex > 0 ? (group.title ?? '') : '', groupHelp: fieldIndex === 0 ? (group.help ?? '') : '',
              id: `ef-${field.k}`, label: labelOf(field, suffix), req: !!field.req, cls: field.en ? 'en' : '', ph: field.ph ?? '',
              isText: field.t !== 'chips', isOne: field.t === 'chips' && !field.multi, isMulti: field.t === 'chips' && !!field.multi,
              val: Array.isArray(raw) ? '' : String(raw ?? ''), on: (e: { target: { value: string } }) => set(e.target.value),
              opts: (field.opts ?? []).map((option) => ({
                label: option, on: chosen.includes(option),
                toggle: () => set(chosen.includes(option) ? chosen.filter((x) => x !== option) : [...chosen, option]),
              })),
            };
          });
        });
      })()
    : [];
  const saveData = () => {
    if (!dataEd || !A) return;
    void act(
      () => api<{ changed: number }>('PATCH', `/api/accounts/${A.id}/data`, { name: dataEd.name.trim(), status: dataEd.status, responsibleId: dataEd.owner || null, details: dataEd.vals }),
      (r) => (r.changed ? `حُفظ التعديل · ${count(r.changed, 'حقل واحد', 'حقلان', 'حقول', 'حقلاً')}` : ''),
    );
  };

  // ───────────── الخصائص ─────────────
  const sup = A?.supports ?? { documents: true, limits: true, cards: false };
  const propsEd = ed?.sec === 'props' ? ed : null;
  const noCurrencies = currencies.length === 0;
  const saveProps = () => {
    if (!propsEd || !A) return;
    void act(() => api<{ changed: number }>('PATCH', `/api/accounts/${A.id}/features`, propsEd.vals), (r) => (r.changed ? 'حُفظت خصائص الحساب' : ''));
  };

  // ───────────── الوثائق ─────────────
  const docEd = ed?.sec === 'doc' ? ed : null;
  const newEd = ed?.sec === 'docnew' ? ed : null;
  const docPayload = (v: DocVals) => ({ type: v.type.trim(), holder: v.holder.trim(), expiry: v.expiry || null, note: v.note.trim() || null });
  const docForm = (v: DocVals, write: (next: DocVals) => void) => ({
    type: v.type, holder: v.holder, expiry: v.expiry, note: v.note,
    on: (key: keyof DocVals) => (e: { target: { value: string } }) => write({ ...v, [key]: e.target.value }),
  });
  const docs = (A?.documents ?? []).map((d) => {
    const n = d.expiry ? daysUntil(d.expiry) : null;
    const state = n === null ? null : n < 0 ? ['منتهية', 'pill bad'] : n <= 60 ? [`تنتهي خلال ${n} يوماً`, 'pill warn'] : ['سارية', 'pill ok'];
    const editing = docEd?.id === d.id;
    return {
      key: d.id, title: `تم استخدام ${d.type} ${d.holder}`,
      meta: [d.expiry ? `تنتهي ${showDate(d.expiry)}` : 'بدون تاريخ انتهاء', d.note ?? ''].filter(Boolean).join(' · '),
      hasSt: !!state, st: state?.[0] ?? '', pill: state?.[1] ?? '',
      editing, form: editing ? docForm(docEd.vals, (vals) => setEd({ ...docEd, vals })) : null,
      edit: () => open({ sec: 'doc', id: d.id, vals: { type: d.type, holder: d.holder, expiry: d.expiry ?? '', note: d.note ?? '' } }),
      save: () => {
        if (!docEd || !A) return;
        if (!docEd.vals.type.trim() || !docEd.vals.holder.trim()) return setErr('نوع الوثيقة وصاحبها مطلوبان.');
        void act(() => api<{ changed: number }>('PATCH', `/api/accounts/${A.id}/documents/${d.id}`, docPayload(docEd.vals)), (r) => (r.changed ? 'حُفظ تعديل الوثيقة' : ''));
      },
    };
  });
  const saveNewDoc = () => {
    if (!newEd || !A) return;
    if (!newEd.vals.type.trim() || !newEd.vals.holder.trim()) return setErr('نوع الوثيقة وصاحبها مطلوبان.');
    void act(() => api('POST', `/api/accounts/${A.id}/documents`, docPayload(newEd.vals)), () => 'أُضيفت الوثيقة');
  };

  // ───────────── الملاحظات ─────────────
  const note = (A?.notes ?? []).join('\n');
  const noteEd = ed?.sec === 'note' ? ed : null;
  const saveNote = () => {
    if (!noteEd || !A) return;
    if (noteEd.text.trim() === note) return cancel();
    void act(() => api('PUT', `/api/accounts/${A.id}/note`, { body: noteEd.text.trim() }), () => (noteEd.text.trim() ? 'حُفظت الملاحظة' : 'حُذفت الملاحظة'));
  };

  // ───────────── عملات الحساب وحذفه ─────────────
  const addable = A?.addable ?? [];
  const pick = addable.includes(addCur.currency) ? addCur.currency : (addable[0] ?? '');
  const addCurrency = () => {
    if (!A || !pick) return;
    void act(
      () => api('POST', `/api/accounts/${A.id}/currencies`, { currency: pick, initialBalance: addCur.amount }),
      () => {
        setAddCur({ currency: '', amount: '' });
        return `أُضيفت العملة ${pick}`;
      },
    );
  };
  const remove = () => {
    if (!A) return;
    void act(() => api('DELETE', `/api/accounts/${A.id}`), () => 'حُذف الحساب');
  };

  const n = changes?.length ?? 0;
  return {
    has: !!A, busy, err, hasErr: (sec: NonNullable<Ed>['sec'] | 'cur' | 'del') => !!err && (ed ? ed.sec === sec : sec === 'cur' || sec === 'del'),
    saved, hasSaved: !!saved, cancel,
    // البيانات
    dView: !dataEd, dEdit: !!dataEd, editData: startData, saveData, efields,
    eName: dataEd?.name ?? '', onEName: (e: { target: { value: string } }) => dataEd && setEd({ ...dataEd, name: e.target.value }),
    eSt: dataEd?.status ?? 'ACTIVE', onESt: (e: { target: { value: string } }) => dataEd && setEd({ ...dataEd, status: e.target.value as AccountStatus }),
    stOpts: STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
    eOwner: dataEd?.owner ?? '', onEOwner: (e: { target: { value: string } }) => dataEd && setEd({ ...dataEd, owner: e.target.value }),
    // المسؤول من الأعضاء النشطين فقط، ويبقى الحالي ظاهراً إن كان موقوفاً
    ownerOpts: staff.filter((m) => m.isActive || m.id === A?.responsibleId).map((m) => ({ value: m.id, label: m.isActive ? m.name : `${m.name} (موقوف)` })),
    providerLabel: (A && PROVIDER_LABEL[A.template]) ?? 'الجهة', provider: A?.provider ?? '',
    // الخصائص
    sup, pView: !propsEd, pEdit: !!propsEd,
    editProps: () => open({ sec: 'props', vals: { ...sup } }), saveProps,
    props: PROPS.map(([key, name, hint]) => {
      const on = propsEd ? propsEd.vals[key] : sup[key];
      // «يدعم الليميت» مقفل على «لا» لحساب بلا عملات (القاعدة ترفضه أيضاً)
      const locked = key === 'limits' && noCurrencies;
      return {
        name, hint: locked ? 'لا يُفعَّل لحساب بلا عملات: الحد يحتاج عملة من عملات الحساب' : hint, on, locked,
        txt: on ? 'يدعم' : 'لا يدعم', pill: on ? 'pill ok' : 'pill neutral',
        toggle: () => propsEd && !locked && setEd({ ...propsEd, vals: { ...propsEd.vals, [key]: !propsEd.vals[key] } }),
      };
    }),
    // الوثائق
    docs, docsNone: docs.length === 0,
    docsCount: docs.length === 0 ? 'لا توجد وثائق' : count(docs.length, 'وثيقة واحدة', 'وثيقتان', 'وثائق', 'وثيقة'), docsPill: docs.length ? 'pill info' : 'pill neutral',
    dnView: !newEd, dnEdit: !!newEd, addDoc: () => open({ sec: 'docnew', vals: { type: '', holder: '', expiry: '', note: '' } }), saveNewDoc,
    dn: newEd ? docForm(newEd.vals, (vals) => setEd({ ...newEd, vals })) : null,
    // الملاحظات
    note, noteHas: !!note, nView: !noteEd, nEdit: !!noteEd, editNote: () => open({ sec: 'note', text: note }), saveNote,
    edNote: noteEd?.text ?? '', onNote: (e: { target: { value: string } }) => noteEd && setEd({ ...noteEd, text: e.target.value }),
    // البطاقات
    cardsHas: (A?.cards ?? 0) > 0, cardsText: `${count(A?.cards ?? 0, 'بطاقة واحدة مسجّلة', 'بطاقتان مسجّلتان', 'بطاقات مسجّلة', 'بطاقة مسجّلة')} لهذا الحساب.`,
    // العملات
    curs: (A?.currencies ?? []).map((c) => ({ code: c.currency, bal: formatAmount(c.balance) })), noCurs: noCurrencies,
    canAddCur: addable.length > 0, addable, pick, onPick: (e: { target: { value: string } }) => setAddCur({ ...addCur, currency: e.target.value }),
    addAmount: addCur.amount, onAddAmount: (e: { target: { value: string } }) => setAddCur({ ...addCur, amount: e.target.value }), addCurrency,
    // الحذف
    canDelete: !!A && !A.hasMovements, movements: A ? movementsText(A.movementsCount) : '', title: A ? `${A.provider} – ${A.name}` : '',
    confirmDelete, askDelete: () => { setConfirmDelete(true); setErr(''); setEd(null); }, cancelDelete: () => setConfirmDelete(false), remove,
    // السجل
    audit: (changes ?? []).map((c) => ({ d: c.date, t: c.time, what: c.what, det: c.detail, by: c.by })),
    noAudit: changes !== null && n === 0, auditCount: n === 0 ? 'لا تعديلات' : count(n, 'تعديل واحد', 'تعديلان', 'تعديلات', 'تعديلاً'),
  };
}
type T = ReturnType<typeof useAccountTab>;

const Foot = ({ t, hint, save, label }: { t: T; hint: string; save: () => void; label: string }) => (
  <div className="ef"><span className="cap">{hint}</span><div style={{ display: 'flex', gap: '8px' }}><button className="btn sm" type="button" onClick={t.cancel} disabled={t.busy}>تراجع</button><button className="btn sm pri" type="button" onClick={save} disabled={t.busy}>{label}</button></div></div>
);
const Err = ({ t, sec }: { t: T; sec: Parameters<T['hasErr']>[0] }) => (t.hasErr(sec) ? <div className="err" role="alert" style={{ marginTop: '8px' }}>{t.err}</div> : null);

/** رسالة نجاح آخر حفظ، أعلى التبويب. */
export const SavedNote = ({ t }: { t: T }) => (t.hasSaved ? <div className="bsnote oknote" role="status">{t.saved}</div> : null);

/** زر «تعديل» في رأس «بيانات الحساب». */
export const DataEditButton = ({ t }: { t: T }) => <button type="button" className="cl2 ed" onClick={t.editData}>تعديل</button>;

/** نموذج تعديل «بيانات الحساب»: الاسم والحالة، ثم الجهة مقفلة، ثم حقول قالب الجهة والمسؤول. */
export function DataEditForm({ t }: { t: T }) {
  return (
    <>
      <div className="er"><label className="cap" htmlFor="ef-name">اسم الحساب</label><input id="ef-name" value={t.eName} onChange={t.onEName} /></div>
      <div className="er"><label className="cap" htmlFor="ef-st">الحالة</label><select id="ef-st" value={t.eSt} onChange={t.onESt}>{t.stOpts.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}</select></div>
      <div className="er"><label className="cap" htmlFor="ef-owner">المسؤول عنه في المكتب</label><select id="ef-owner" value={t.eOwner} onChange={t.onEOwner}><option value="" disabled>اختر عضواً</option>{t.ownerOpts.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}</select></div>
      <div className="er"><span className="cap elab">{t.providerLabel}</span><span className="lk">{t.provider} <span className="cap">🔒 الجهة لا تتغير بعد الإضافة</span></span></div>
      {t.efields.map((e) => (<Fragment key={e.id}>
      {e.groupTitle && (<div className="eg"><b>{e.groupTitle}</b>{e.groupHelp && (<span className="cap">{e.groupHelp}</span>)}</div>)}
      <div className="er">
        <label className="cap" htmlFor={e.id}>{e.label}</label>
        {e.isText && (<input id={e.id} className={e.cls} value={e.val} onChange={e.on} placeholder={e.ph} />)}
        {e.isOne && (<select id={e.id} value={e.val} onChange={e.on}>{!e.req && <option value="">—</option>}{e.opts.map((o) => (<option key={o.label} value={o.label}>{o.label}</option>))}</select>)}
        {e.isMulti && (<div className="echips" role="group" aria-label={e.label}>{e.opts.map((o) => (<button type="button" key={o.label} className={`chipf${o.on ? ' on' : ''}`} aria-pressed={o.on} onClick={o.toggle}>{o.label}</button>))}</div>)}
      </div>
      </Fragment>))}
      <Err t={t} sec="data" />
      <Foot t={t} hint="يُسجَّل كل تعديل في «سجل التعديلات» مع القيمة السابقة." save={t.saveData} label="حفظ التعديل" />
    </>
  );
}

export function PropsCard({ t }: { t: T }) {
  return (
    <div className="card sp" aria-label="خصائص الحساب">
      <div className="sp-h"><h3>خصائص الحساب</h3>{t.pView && (<button type="button" className="cl2 ed" onClick={t.editProps}>تعديل</button>)}</div>
      {t.props.map((p) => (<div className="pr" key={p.name}>
        <div className="pr-t"><b>{p.name}</b><span className="cap">{p.hint}</span></div>
        {t.pView && (<span className={p.pill}>{p.txt}</span>)}
        {t.pEdit && (<label className="sw"><input type="checkbox" checked={p.on} disabled={p.locked} onChange={p.toggle} aria-label={p.name} /><span></span></label>)}
      </div>))}
      {t.pEdit && (<><Err t={t} sec="props" /><Foot t={t} hint="الإيقاف يُخفي القسم والحساب من صفحته، ولا يحذف أي بيانات مسجّلة." save={t.saveProps} label="حفظ" /></>)}
    </div>
  );
}

function DocRows({ f }: { f: NonNullable<T['dn']> }) {
  return (
    <>
      <div className="er"><label className="cap">نوع الوثيقة</label><input value={f.type} onChange={f.on('type')} placeholder="مثال: هوية، جواز سفر، عقد" aria-label="نوع الوثيقة" /></div>
      <div className="er"><label className="cap">صاحب الوثيقة</label><input value={f.holder} onChange={f.on('holder')} placeholder="مثال: أحمد" aria-label="صاحب الوثيقة" /></div>
      <div className="er"><label className="cap">تاريخ الانتهاء</label><input type="date" className="amt" value={f.expiry} onChange={f.on('expiry')} aria-label="تاريخ الانتهاء" /></div>
      <div className="er"><label className="cap">ملاحظة</label><input value={f.note} onChange={f.on('note')} placeholder="اختياري" aria-label="ملاحظة" /></div>
    </>
  );
}

export function DocsSection({ t }: { t: T }) {
  if (!t.sup.documents) {
    return (<section className="card xa-sec ns" aria-label="الوثائق"><div className="xa-h"><h2>الوثائق</h2></div><span className="cap">هذا الحساب لا يدعم الوثائق. يمكن تفعيلها من «خصائص الحساب».</span></section>);
  }
  return (
    <section className="card xa-sec" aria-label="الوثائق">
      <div className="xa-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><h2>الوثائق</h2><span className={t.docsPill}>{t.docsCount}</span></div>{t.dnView && (<button type="button" className="cl2 ed" onClick={t.addDoc}>+ إضافة وثيقة</button>)}</div>
      {t.dnEdit && t.dn && (<div className="xa-doc de">
        <b style={{ fontSize: 'var(--fs-body)', paddingTop: '8px' }}>وثيقة جديدة</b>
        <DocRows f={t.dn} />
        <Err t={t} sec="docnew" />
        <Foot t={t} hint="يُنبَّه قبل الانتهاء بـ 60 يوماً. إرفاق الملف مؤجَّل." save={t.saveNewDoc} label="إضافة" />
      </div>)}
      {t.docsNone && t.dnView && (<div className="xa-empty">لا توجد وثائق لهذا الحساب</div>)}
      {t.docs.map((d) => (d.editing && d.form
        ? (<div className="xa-doc de" key={d.key}><DocRows f={d.form} /><Err t={t} sec="doc" /><Foot t={t} hint="استبدال الملف مؤجَّل مع إرفاق الملفات." save={d.save} label="حفظ" /></div>)
        : (<div className="xa-doc" key={d.key}><span className="xa-ok" aria-hidden="true">✓</span><div className="xa-dt"><b style={{ fontSize: 'var(--fs-body)', lineHeight: '22px' }}>{d.title}</b><span className="cap">{d.meta}</span></div>{d.hasSt && (<span className={d.pill}>{d.st}</span>)}<button type="button" className="cl2 ed" onClick={d.edit}>تعديل</button></div>)))}
    </section>
  );
}

export function NotesSection({ t }: { t: T }) {
  return (
    <section className="card xa-sec" aria-label="الملاحظات">
      <div className="xa-h"><h2>الملاحظات</h2>{t.nView && (<button type="button" className="cl2 ed" onClick={t.editNote}>تعديل</button>)}</div>
      {t.nView && (t.noteHas ? <p className="xa-note">{t.note}</p> : <div className="xa-empty">لا توجد ملاحظات لهذا الحساب</div>)}
      {t.nEdit && (<><textarea className="nt" value={t.edNote} onChange={t.onNote} placeholder="ملاحظة عن الحساب" aria-label="الملاحظات" /><Err t={t} sec="note" /><Foot t={t} hint="" save={t.saveNote} label="حفظ" /></>)}
    </section>
  );
}

/** قسم «البطاقات والربط» في صفحات الحسابات (لا يُعرض داخل صفحة «البطاقات والربط» نفسها). */
export function CardsSection({ t }: { t: T }) {
  const on = t.sup.cards;
  return (
    <section className={`card xa-sec${on ? '' : ' ns'}`} style={{ flex: 'none' }} aria-label="البطاقات والربط">
      <div className="xa-h"><h2>البطاقات والربط</h2>{on && (<Link className="cl2" to="/cards">إدارة البطاقات ←</Link>)}</div>
      {on && (<div className="xa-empty">{t.cardsHas ? t.cardsText : 'لا توجد بطاقات مسجّلة لهذا الحساب. تُضاف من صفحة «البطاقات والربط».'}</div>)}
      {!on && (<span className="cap">هذا الحساب لا يدعم البطاقات، ولا يظهر في صفحة «البطاقات والربط». يمكن تفعيلها من «خصائص الحساب».</span>)}
    </section>
  );
}

/** عملات الحساب وإضافة عملة من عملات جهته (كان في نافذة «تعديل»). */
export function CurrenciesSection({ t }: { t: T }) {
  if (t.noCurs && !t.canAddCur) return null;
  return (
    <section className="card xa-sec" style={{ flex: 'none' }} aria-label="عملات الحساب">
      <div className="xa-h"><h2>عملات الحساب</h2></div>
      <div className="acurs">{t.curs.map((c) => (<span className="tot" key={c.code}><span className="code">{c.code}</span><b className="amt"><Cur>{c.bal}</Cur></b></span>))}{t.noCurs && (<span className="cap">لا عملات في هذا الحساب بعد.</span>)}</div>
      {t.canAddCur && (<div className="addcur">
        <span className="cap">إضافة عملة</span>
        <select value={t.pick} onChange={t.onPick} aria-label="العملة">{t.addable.map((c) => (<option key={c} value={c}>{c}</option>))}</select>
        <span className="cap">برصيد افتتاحي</span>
        <input className="amt" inputMode="decimal" value={t.addAmount} onChange={t.onAddAmount} placeholder="0.00" aria-label="الرصيد الافتتاحي" />
        <button className="btn sm" type="button" onClick={t.addCurrency} disabled={t.busy}>إضافة العملة</button>
      </div>)}
      {t.canAddCur && (<span className="cap">تاريخ الرصيد الافتتاحي اليوم. العملة التي عليها حركات لا تتغير.</span>)}
      <Err t={t} sec="cur" />
    </section>
  );
}

/** حذف الحساب: فقط إذا لم تكن عليه أي حركة، وإلا تُغيَّر حالته (القاعدة تفرض ذلك). */
export function DeleteSection({ t }: { t: T }) {
  if (!t.canDelete) {
    return (<p className="cap delnote">لا يمكن حذف هذا الحساب لأن عليه {t.movements}. يمكن تغيير حالته إلى «مغلق» بدلاً من الحذف.</p>);
  }
  return (
    <section className="card xa-sec delsec" style={{ flex: 'none' }} aria-label="حذف الحساب">
      <div className="xa-h"><div><h2 style={{ color: 'var(--c-out)' }}>حذف الحساب</h2><span className="cap">لم تُسجَّل على هذا الحساب أي حركة مالية، لذلك يمكن حذفه نهائياً.</span></div>{!t.confirmDelete && (<button className="btn sm" type="button" onClick={t.askDelete}>حذف الحساب</button>)}</div>
      {t.confirmDelete && (<div className="delask" role="alertdialog" aria-label="تأكيد الحذف">
        <div><b>حذف «{t.title}» نهائياً؟</b><br /><span className="cap">يُحذف الحساب من النظام ومن صفحته، ولا يمكن استرجاعه.</span></div>
        <div style={{ display: 'flex', gap: '8px' }}><button className="btn sm" type="button" onClick={t.cancelDelete} disabled={t.busy}>تراجع</button><button className="btn sm red" type="button" onClick={t.remove} disabled={t.busy}>تأكيد الحذف</button></div>
      </div>)}
      <Err t={t} sec="del" />
    </section>
  );
}

export function AuditSection({ t }: { t: T }) {
  return (
    <section className="card xa-sec" style={{ flex: 'none' }} aria-label="سجل التعديلات">
      <div className="xa-h"><h2>سجل التعديلات</h2><span className="pill neutral">{t.auditCount}</span></div>
      {t.noAudit && (<div className="xa-empty">لم يُعدَّل هذا الحساب بعد إضافته.</div>)}
      {t.audit.map((a, index) => (<div className="au" key={index}><DateCell date={a.d} time={a.t} /><div className="au-t"><b>{a.what}</b><span className="cap">{a.det}</span></div><span className="cap">{a.by}</span></div>))}
    </section>
  );
}
