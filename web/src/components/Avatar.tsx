/** ألوان الصور الرمزية: خلفية فاتحة والحرف بدرجة أغمق من اللون نفسه (نمط الحضور). */
const TONES = [
  { background: '#e5e9f4', color: '#273c75' },
  { background: '#cbf2dc', color: '#0c6d37' },
  { background: '#fccbda', color: '#b91e46' },
  { background: '#ece4fb', color: '#5b3a9e' },
  { background: '#fcebcf', color: '#875a1f' },
  { background: '#d5effe', color: '#135482' },
];

/** اللون ثابت للاسم نفسه في كل الصفحات. */
function toneOf(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return TONES[hash % TONES.length]!;
}

/** دائرة بأول حرف من الاسم. */
export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  const letter = name.trim().replace(/^مكتب\s+/, '').charAt(0) || '؟';
  return (
    <span className="avatar" aria-hidden="true" style={{ ...toneOf(name.trim()), width: size, height: size }}>
      {letter}
    </span>
  );
}
