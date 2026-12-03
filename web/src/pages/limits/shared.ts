// حدود الحسابات: الأنواع وحساب مستوى التنبيه، تستعملها شاشة الحدود ونموذجا الحوالة والنقل الداخلي.

export interface AccountLimit {
  period: 'd' | 'w' | 'm';
  direction: 'both' | 'out';
  /** الحد بعملة حد الحساب، أو null = «غير معرّف» لهذه الفترة. */
  max: string | null;
  /** المستعمل بعملة الحد الآن. */
  used: string;
  /** دخلته عملات غير عملة الحد بالسعر التقريبي. */
  approximate: boolean;
  /** عملات لها حركات في الفترة ولا سعر لها: لم تُحسب. */
  unpriced: string[];
}
export interface LimitAccount {
  id: string;
  name: string;
  providerType: string;
  currencies: { id: string; currency: string }[];
  /** عملة الحد، من عملات الحساب. null = لم يُحدَّد ليميت بعد. */
  limitCurrency: string | null;
  state: 'has' | 'unknown' | 'none';
  threshold: number;
  mode: 'cal' | 'roll';
  weekStart: 'sat' | 'sun' | 'mon';
  limits: AccountLimit[];
}
export interface LimitsData {
  accounts: LimitAccount[];
  /** كم دولاراً تساوي وحدة العملة، بالسعر التقريبي من الإنترنت. */
  rates: Record<string, string>;
  ratesDay: string | null;
}

export const PN: Record<string, string> = { d: 'يومي', w: 'أسبوعي', m: 'شهري' };
export const KN: Record<string, string> = { out: 'الخروج فقط', both: 'الدخول والخروج' };
export const m0 = (value: string | number) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** عملة حد الحساب: المحفوظة، وإلا الدولار إن كان من عملاته، وإلا أول عملة فيه. */
export const limitCurrencyOf = (a: LimitAccount) =>
  a.limitCurrency ?? (a.currencies.some((c) => c.currency === 'USD') ? 'USD' : a.currencies[0]?.currency ?? 'USD');

/** 0 ضمن الحد · 1 وصل لنسبة التنبيه · 2 وصل للحد. extra: مبلغ بعملة الحد يُضاف للمستعمل (معاينة قبل الحفظ). */
export function levelOf(limit: AccountLimit, threshold: number, extra = 0): 0 | 1 | 2 {
  if (limit.max === null) return 0;
  const pct = ((Number(limit.used) + extra) / Number(limit.max)) * 100;
  return pct >= 100 ? 2 : pct >= threshold ? 1 : 0;
}

/**
 * تنبيهات الحد لحركة قبل حفظها (تنبيه فقط، بلا منع): الحساب صاحب عملة الحساب المختارة،
 * واتجاه الحركة، ومبلغها بعملتها. مبلغ بعملة الحد يُحسب كما هو، وبغيرها يُحوَّل لعملة الحد بالسعر التقريبي.
 */
export function limitWarnings(data: LimitsData | null, accountCurrencyId: string, direction: 'in' | 'out', amount: string): string[] {
  const account = data?.accounts.find((a) => a.currencies.some((c) => c.id === accountCurrencyId));
  if (!data || !account || account.state !== 'has') return [];
  const currency = account.currencies.find((c) => c.id === accountCurrencyId)!.currency;
  const limitCur = limitCurrencyOf(account);
  const usd = (code: string) => (code === 'USD' ? 1 : Number(data.rates[code] ?? 0));
  const rate = currency === limitCur ? 1 : usd(limitCur) > 0 ? usd(currency) / usd(limitCur) : 0;
  const value = Number(amount.replace(/[,\s]/g, ''));
  const extra = Number.isFinite(value) && value > 0 ? value * rate : 0;
  const approx = currency !== limitCur;
  return account.limits
    .filter((l) => l.max !== null && (l.direction === 'both' || direction === 'out'))
    .map((l) => ({ l, level: levelOf(l, account.threshold, extra) }))
    .filter((x) => x.level > 0)
    .sort((x, y) => y.level - x.level)
    .map(({ l, level }) => {
      const after = Number(l.used) + extra;
      const mark = approx || l.approximate ? '≈ ' : '';
      return `تنبيه ليميت «${account.name}» · ${KN[l.direction]} · ${PN[l.period]}: ${level === 2 ? 'يتجاوز الحد' : `يصل إلى ${account.threshold}% من الحد أو أكثر`} (${mark}${m0(after)} من ${m0(l.max!)} ${limitCur} بعد هذه الحركة). تنبيه فقط، والحفظ متاح.`;
    });
}
