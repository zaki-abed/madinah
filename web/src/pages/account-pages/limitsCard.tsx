/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { KN, PN, levelOf, limitCurrencyOf, m0, type LimitsData } from '../limits/shared';
import { Cur } from '../../components/Cur';

// كارد «حدود الحساب» في تبويب «الحساب» (لوحة BankAccounts.dc.html)، مشترك بين صفحات الحسابات و«البطاقات والربط».
// للعرض فقط: المتبقي من كل فترة. الحساب الذي لا يدعم الليميت يظهر مكانه سطر «لا يدعم» (القرار 27).

const WSN: Record<string, string> = { sat: 'السبت', sun: 'الأحد', mon: 'الاثنين' };

export function useLimitsCard(accountId: string, supports: boolean) {
  const [limits, setLimits] = useState<LimitsData | null>(null);
  useEffect(() => {
    let cancelled = false;
    api<LimitsData>('GET', '/api/limits')
      .then((data) => {
        if (!cancelled) setLimits(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accountId, supports]);

  // كارد «حدود الحساب» كما في اللوحة: المتبقي من كل فترة، وزر «تعديل» يفتح الحساب في شاشة الحدود.
  const L = supports ? limits?.accounts.find((a) => a.id === accountId) : undefined;
  return (() => {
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
        leftStyle: { color: ['var(--c-brand)', 'var(--c-warn)', 'var(--c-out)'][cl] },
        bar: { width: `${Math.min(100, pc).toFixed(1)}%`, background: ['var(--c-in)', 'var(--dot-warn)', 'var(--c-out)'][cl] },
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
}

export function LimitsCard({ lc, supports }: { lc: any | null; supports: boolean }) {
  if (!supports) {
    return (<div className="card sp ns"><h3>حدود الحساب</h3><span className="cap">هذا الحساب لا يدعم الليميت، ولا يظهر في صفحة «حدود الحسابات». يمكن تفعيله من «خصائص الحساب».</span></div>);
  }
  if (!lc) return null;
  return (<div className="card sp" aria-label="حدود الحساب">
  <div className="sp-h"><div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><h3>حدود الحساب</h3><span className={lc.statePill}>{lc.state}</span></div><Link className="cl2" to={lc.href}>تعديل</Link></div>
  <span className="cap" style={{ paddingBottom: '10px' }}>{lc.sub}</span>
  {lc.none && (<div className="cap" style={{ padding: '12px 0', borderTop: '1px solid var(--c-head-bg)' }}>{lc.noneText}</div>)}
  {lc.some && (<div className="lg">
   {lc.cols.map((x: any, x_i: number) => (<div className="lg-c" key={x_i}>
    <span className="cap" style={{ fontWeight: '500' }}>{x.label}</span>
    {x.has && (<><div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }}><b className="amt" style={x.leftStyle}><Cur>{x.left}</Cur></b><span className="cap">من <span className="amt">{x.max}</span></span></div><span className="sbar" style={{ marginTop: '2px' }}><span style={x.bar}></span></span><span className="cap">{x.reset}</span></>)}
    {x.none && (<span className="cap">{x.noneTxt}</span>)}
   </div>))}
  </div>)}
 </div>);
}
