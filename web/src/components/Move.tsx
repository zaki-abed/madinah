/**
 * رقم حركة في جدول (قاعدة الألوان): الداخل أخضر بإشارة +، والخارج أحمر بإشارة −،
 * والصفر أو الفارغ شَرطة رمادية «—». القيمة تصل مُنسّقة بلا إشارة.
 * الأرقام المخفية (إخفاء الأرصدة) تظهر كما هي بلا لون ولا إشارة.
 */
export function Move({ value, dir }: { value: string | null | undefined; dir: 'in' | 'out' }) {
  const v = (value ?? '').replace(/^[−-]/, '');
  if (v && !/\d/.test(v)) return <>{v}</>;
  if (!/[1-9]/.test(v)) return <span className="nil">—</span>;
  return dir === 'in' ? <span className="mv-in">+{v}</span> : <span className="mv-out">−{v}</span>;
}

/** لون رقم حركة في شريط ملخص: ملوّن فقط إذا بدأ بإشارته، وإلا رمادي (الشَرطة) أو غامق (مخفي). */
export function mvColor(text: string | null | undefined, dir: 'in' | 'out') {
  const t = text ?? '';
  if (t.startsWith('+') || t.startsWith('−')) return dir === 'in' ? 'var(--c-in)' : 'var(--c-out)';
  return t.startsWith('—') ? 'var(--c-text-2)' : undefined;
}
