/** ألوان الصور الرمزية من متغيرات قاعدة الألوان (--av-N-bg / --av-N في ds-layer.css): خلفية فاتحة والحرف بدرجة غامقة من اللون نفسه. */
const TONE_COUNT = 4; // أزرق، أخضر، وردي، بيج

/** اللون ثابت للاسم نفسه في كل الصفحات. */
function toneOf(name: string) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  const i = hash % TONE_COUNT;
  return { background: `var(--av-${i}-bg)`, color: `var(--av-${i})` };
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
