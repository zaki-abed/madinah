/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import '../../styles/cards.css';
import '../../styles/cards-extra.css';
import type { FormValues, TemplateKey } from '@shared/accountTemplates';
import type { AccountStatus } from '../../accountTypes';
import { useLimitsCard } from '../account-pages/limitsCard';
import { useStatement } from '../account-pages/statement';
import { useAccountTab, type Supports, type TabAccount, type TabDocument } from '../account-pages/accountTab';
import { errorMessage } from '../accounts/data';
import { CardsView } from './CardsView';

// شاشة «البطاقات والربط» (لوحة CardsLinks.dc.html). المنطق منقول من منطق اللوحة بنفس الأسماء.
// حسابات KAST و nsave ببياناتها وبطاقاتها وربطها مع حسابات PayPal. آخر 4 أرقام فقط.
// إضافة على اللوحة بقرار 03/12/2026: «إضافة بطاقة» و«تعديل بطاقة». البطاقة لا تُحذف، تُجعل «ملغاة».

interface Link { id: string; name: string }
interface Card {
  id: string;
  kind: 'VIRTUAL' | 'PHYSICAL';
  network: string;
  holder: string;
  last4: string;
  expiry: string;
  status: 'ACTIVE' | 'FROZEN' | 'CANCELLED';
  links: Link[];
}
interface CardAccount {
  id: string;
  provider: string;
  name: string;
  status: string;
  responsible: string | null;
  details: Record<string, unknown>;
  cards: Card[];
  receiveLinks: Link[];
  documents: TabDocument[];
  notes: string[];
  // ما يحتاجه تبويب «الحساب» المشترك للتعديل (القرار 28)
  template: TemplateKey;
  responsibleId: string | null;
  supports: Supports;
  currencies: { id: string; currency: string; balance: string }[];
  addable: string[];
  hasMovements: boolean;
  movementsCount: number;
}
interface CardsData { today: string; accounts: CardAccount[]; paypal: Link[] }
type Form = Record<string, string>;

const XST: Record<string, [string, string]> = { ACTIVE: ['نشط', 'pill ok'], RESTRICTED: ['مقيّد', 'pill warn'], FROZEN: ['مجمّد', 'pill warn'], CLOSED: ['مغلق', 'pill neutral'] };
const CST: Record<string, [string, string]> = { ACTIVE: ['فعّالة', 'pill ok'], FROZEN: ['مجمّدة', 'pill warn'], CANCELLED: ['ملغاة', 'pill neutral'] };
const KIND: Record<string, string> = { VIRTUAL: 'افتراضية', PHYSICAL: 'فعلية' };
// القراران 28 و31: ثلاثة تبويبات، «الكشف» (الافتتاحي، باختيار العملة) و«البطاقات» و«الحساب».
// الحساب الذي لم تُضف له عملة بعد لا كشف له، فيفتح على «البطاقات».
const TABS: [string, string][] = [['st', 'الكشف'], ['cards', 'البطاقات'], ['acc', 'الحساب']];
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const many = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const EMPTY_CARD: Form = { kind: 'افتراضية', network: 'Visa', holder: '', last4: '', expiry: '', state: 'فعّالة' };

export function Cards() {
  const [data, setData] = useState<CardsData | null>(null);
  const [pageErr, setPageErr] = useState('');
  // «#المعرّف» يفتح الحساب، و«#المعرّف:edit» يفتحه على تبويب «الحساب» بوضع التعديل (زر «تعديل» في «الحسابات والخزائن»)
  const [hashId, hashMode] = window.location.hash.replace('#', '').split(':');
  const [sel, setSel] = useState(hashId ?? '');
  const [xtab, setXtab] = useState(hashMode === 'edit' ? 'acc' : 'st');
  const [editOnOpen, setEditOnOpen] = useState(hashMode === 'edit');
  const [copied, setCopied] = useState('');
  // تعديل الربط: card:<id> أو receive:<accountId>
  const [edit, setEdit] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  // نافذة البطاقة: 'new' أو معرّف البطاقة
  const [cardEdit, setCardEdit] = useState<string | null>(null);
  const [m, setM] = useState<Form>(EMPTY_CARD);
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState('');
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      setData(await api<CardsData>('GET', '/api/cards'));
      setPageErr('');
    } catch (caught) {
      setPageErr(errorMessage(caught));
    }
  }, []);
  useEffect(() => {
    document.title = 'البطاقات والربط · مكتب المدينة';
    void reload();
  }, [reload]);

  const ACCS = data?.accounts ?? [];
  const A = ACCS.find((a) => a.id === sel) ?? ACCS[0];
  const doCopy = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopied(key);
    window.setTimeout(() => setCopied((current) => (current === key ? '' : current)), 1600);
  };
  const fld = (key: string, label: string, val: string, en: boolean, share: boolean) => {
    const done = copied === key + label;
    return { label, val: val || '—', vcls: en ? 'sv en' : 'sv', share: share && !!val, btn: done ? '✓ نُسخ' : 'نسخ', aria: `نسخ ${label}`, copy: () => doCopy(key + label, val) };
  };
  type Def = [label: string, value: string, en: boolean, share: boolean];
  const copyAllOf = (key: string, defs: Def[]) => {
    const done = copied === `${key}*`;
    return { txt: done ? '✓ نُسخت' : 'نسخ الكل', go: () => doCopy(`${key}*`, defs.filter((d) => d[3] && d[1]).map((d) => `${d[0]}: ${d[1]}`).join('\n')) };
  };

  const D = A?.details ?? {};
  const DEFS: Def[] = [
    ['البريد الإلكتروني', text(D.email), true, true], ['رقم الجوال المسجل', text(D.phone), true, true],
    ['اسم صاحب الحساب', text(D.holder), true, true], ['دولة التسجيل', text(D.country), false, true],
    ['المسؤول عنه في المكتب', A?.responsible ?? '', false, false],
  ];
  const receiveOf = (a: CardAccount) => {
    const methods = many(a.details.rcvM);
    return methods.length && text(a.details.rAcc) ? { m: methods, bank: text(a.details.rBank), acc: text(a.details.rAcc) } : null;
  };
  const rcvM = A ? many(D.rcvM) : [];
  const hasRcv = rcvM.length > 0;
  const RDEFS: Def[] = hasRcv
    ? ([
        ['اسم البنك', text(D.rBank), true, true], ['عنوان البنك', text(D.rBankAddr), true, true], ['دولة البنك', text(D.rBankCountry), true, true],
        ['رقم الحساب', text(D.rAcc), true, true],
        ...(rcvM.includes('ACH') ? [['Routing number', text(D.rRouting), true, true] as Def] : []),
        ...(rcvM.includes('SWIFT') ? [['SWIFT / BIC', text(D.rSwift), true, true] as Def] : []),
        ['اسم المستفيد', text(D.rBen), true, true], ['عنوان المستفيد', text(D.rBenAddr), true, true],
      ] as Def[]).filter((d) => d[1])
    : [];
  const DDEFS: Def[] = many(D.nets).map((n) => [`عنوان ${n}`, text(D[`addr_${n}`]), true, true] as Def).filter((d) => d[1]);
  const CA = copyAllOf(A?.id ?? '', DEFS);
  const RC = copyAllOf(`${A?.id ?? ''}r`, RDEFS);

  const lk = (links: Link[]) => links.map((l) => ({ n: l.name }));
  const openEdit = (key: string, links: Link[]) => { setEdit(key); setDraft(links.map((l) => l.id)); setErr(''); setFlash(''); };
  const map: any[] = [];
  // جدول «الربط مع PayPal» للحساب المختار فقط (طلب 09/12/2026): بطاقاته وحساب استلامه
  for (const a of ACCS.filter((x) => x.id === A?.id)) {
    const an = `${a.provider} · ${a.name}`;
    for (const c of a.cards) {
      map.push({ id: `card:${c.id}`, acc: an, item: `${c.network} •• ${c.last4}`, kind: `بطاقة ${KIND[c.kind]}`, links: lk(c.links), none: !c.links.length, pill: CST[c.status]![1], state: CST[c.status]![0], edit: () => openEdit(`card:${c.id}`, c.links) });
    }
    const r = receiveOf(a);
    if (r) {
      map.push({ id: `receive:${a.id}`, acc: an, item: `${r.m.join(' · ')} •• ${r.acc.slice(-4)}`, kind: `حساب استلام دولار${r.bank ? ` · ${r.bank}` : ''}`, links: lk(a.receiveLinks), none: !a.receiveLinks.length, pill: (XST[a.status] ?? XST.ACTIVE)![1], state: `الحساب ${(XST[a.status] ?? XST.ACTIVE)![0]}`, edit: () => openEdit(`receive:${a.id}`, a.receiveLinks) });
    }
  }
  const E = edit ? map.find((x) => x.id === edit) : null;

  const st = useStatement(A);
  const tabs = TABS.filter(([id]) => id !== 'st' || st.has);
  const cur = tabs.some((t) => t[0] === xtab) ? xtab : 'cards';
  const lc = useLimitsCard(A?.id ?? '', !!A?.supports.limits);
  // تبويب «الحساب»: التعديل وسجل التعديلات بالمنطق المشترك مع صفحات الحسابات
  const tabAccount: TabAccount | undefined = A && { ...A, status: A.status as AccountStatus, details: A.details as FormValues, cards: A.cards.length };
  const t = useAccountTab(tabAccount, { active: cur === 'acc', reload, editOnOpen, onEditOpened: () => setEditOnOpen(false) });

  /** ينفّذ طلب الحفظ، ويعرض رسالة الخادم داخل النافذة إن رُفض. */
  async function submit(work: () => Promise<string>) {
    if (saving) return;
    setSaving(true);
    try {
      const message = await work();
      await reload();
      setEdit(null); setCardEdit(null); setErr('');
      setFlash(message);
    } catch (caught) {
      setErr(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }
  const setField = (k: string) => (e: { target: { value: string } }) => { setM((old) => ({ ...old, [k]: e.target.value })); setErr(''); };
  const openCard = (c?: Card) => {
    setCardEdit(c ? c.id : 'new'); setErr(''); setFlash('');
    setM(c ? { kind: KIND[c.kind]!, network: c.network, holder: c.holder, last4: c.last4, expiry: c.expiry, state: CST[c.status]![0] } : EMPTY_CARD);
  };

  const vm: any = {
    pageErr, flash, hasFlash: !!flash, saving, hasErr: !!err, err,
    noAccounts: data !== null && !ACCS.length, ready: !!A, crumb: A ? `${A.provider} – ${A.name}` : '',
    accts: ACCS.map((a) => {
      const on = a.id === A?.id;
      const n = a.cards.length;
      const kast = a.provider.toLowerCase() === 'kast';
      return {
        name: `${a.provider} · ${a.name}`, ini: a.provider.slice(0, 1),
        iniStyle: { width: '34px', height: '34px', borderRadius: '10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, flex: 'none', fontFamily: 'var(--ds-f-en)', ...(kast ? { background: 'var(--c-teal-bg)', color: 'var(--c-teal)' } : { background: 'var(--c-info-bg)', color: 'var(--c-info)' }) },
        meta: [n ? (n === 1 ? 'بطاقة واحدة' : n === 2 ? 'بطاقتان' : n <= 10 ? `${n} بطاقات` : `${n} بطاقة`) : 'بدون بطاقات', receiveOf(a) ? 'استلام دولار' : ''].filter(Boolean).join(' · ') + (a.status !== 'ACTIVE' ? ` · ${(XST[a.status] ?? XST.ACTIVE)![0]}` : ''),
        cls: `acct${on ? ' on' : ''}`, sel: on ? 'true' : 'false', go: () => { setSel(a.id); setFlash(''); },
      };
    }),
    // اختيار الحساب مثل صفحات الحسابات: الجهة ثم حساباتها (طلب 09/12/2026)
    accGroups: [...new Set(ACCS.map((a) => a.provider))].map((provider) => ({
      name: provider,
      items: ACCS.filter((a) => a.provider === provider).map((a) => {
        const on = a.id === A?.id;
        const off = a.status !== 'ACTIVE';
        return { label: a.name, cls: `xa-acc${on ? ' on' : ''}`, sel: on ? 'true' : 'false', go: () => { setSel(a.id); setFlash(''); }, off, offTxt: (XST[a.status] ?? XST.ACTIVE)![0], offPill: (XST[a.status] ?? XST.ACTIVE)![1] };
      }),
    })),
    xTabs: tabs.map(([id, label]) => ({ label: id === 'cards' && A?.cards.length ? `${label} · ${A.cards.length}` : label, cls: id === cur ? 'on' : '', sel: id === cur ? 'true' : 'false', go: () => setXtab(id) })),
    xt_acc: cur === 'acc', xt_cards: cur === 'cards', xt_st: cur === 'st' && st.ready, st, lc, supLim: !!A?.supports.limits,
    stTxt: (XST[A?.status ?? 'ACTIVE'] ?? XST.ACTIVE)![0], stPill: (XST[A?.status ?? 'ACTIVE'] ?? XST.ACTIVE)![1],
    fields: DEFS.map((d) => fld(A?.id ?? '', ...d)), copyAllTxt: CA.txt, copyAll: CA.go,
    rcvHas: hasRcv && RDEFS.length > 0, rcvNone: !(hasRcv && RDEFS.length > 0), rcvM: hasRcv && RDEFS.length > 0 ? rcvM : [],
    rcvFields: RDEFS.map((d) => fld(`${A?.id ?? ''}r`, ...d)), rcvCopyTxt: RC.txt, rcvCopy: RC.go,
    depHas: DDEFS.length > 0, depNone: !DDEFS.length, depFields: DDEFS.map((d) => fld(`${A?.id ?? ''}d`, ...d)),
    noCards: !A?.cards.length,
    items: (A?.cards ?? []).map((c) => ({
      cls: `crd${c.status === 'ACTIVE' ? '' : ' off'}`, brand: c.network === 'Mastercard' ? 'MC' : 'VISA', title: `•• ${c.last4}`,
      meta: [KIND[c.kind], c.holder, `تنتهي ${c.expiry}`].filter(Boolean).join(' · '),
      links: lk(c.links), none: !c.links.length, pill: CST[c.status]![1], state: CST[c.status]![0],
      edit: () => openEdit(`card:${c.id}`, c.links), editCard: () => openCard(c),
    })),
    addCard: () => openCard(),
    t,
    map,
    // تعديل الربط
    isEdit: !!E, editName: E ? `${E.acc} · ${E.item}` : '', noPaypal: !data?.paypal.length,
    editOpts: (data?.paypal ?? []).map((t) => {
      const on = draft.includes(t.id);
      return { n: t.name, on, toggle: () => setDraft(on ? draft.filter((x) => x !== t.id) : [...draft, t.id]) };
    }),
    cancelEdit: () => { setEdit(null); setErr(''); },
    saveEdit: () => {
      if (!edit || !E) return undefined;
      const [side, id] = edit.split(':');
      return submit(async () => {
        await api('POST', `/api/cards/links/${side}/${id}`, { paypalIds: draft });
        return `حُفظ ربط ${E.item}`;
      });
    },
    // نافذة البطاقة
    isCard: cardEdit !== null, cardNew: cardEdit === 'new', cardTitle: cardEdit === 'new' ? 'إضافة بطاقة' : 'تعديل بطاقة',
    cardFor: A ? `${A.provider} · ${A.name}` : '', m,
    mKind: setField('kind'), mNet: setField('network'), mHolder: setField('holder'), mLast: setField('last4'), mExp: setField('expiry'), mState: setField('state'),
    closeCard: () => { setCardEdit(null); setErr(''); },
    saveCard: () => {
      if (!A || cardEdit === null) return undefined;
      if (!String(m.holder).trim()) return setErr('اكتب الاسم المكتوب على البطاقة.');
      if (!/^\d{4}$/.test(String(m.last4).trim())) return setErr('اكتب آخر 4 أرقام فقط. لا يُحفظ رقم البطاقة الكامل ولا CVV.');
      return submit(async () => {
        if (cardEdit === 'new') await api('POST', `/api/cards/accounts/${A.id}/cards`, m);
        else await api('PATCH', `/api/cards/${cardEdit}`, m);
        setXtab('cards');
        return cardEdit === 'new' ? `أُضيفت البطاقة •• ${m.last4!.trim()}` : `حُفظت البطاقة •• ${m.last4!.trim()}`;
      });
    },
  };
  return <CardsView vm={vm} />;
}
