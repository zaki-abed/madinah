import { serverNow } from '../api';
import '../styles/datecell.css';

// التاريخ والوقت في الجداول (قرار 05/12/2026 رقم 11): سطر أول للتاريخ، وسطر ثانٍ رمادي:
// «اليوم» أو «أمس» أو اسم اليوم، ثم الوقت إن وُجد (مثل «اليوم · 13:40»). مكوّن واحد لكل الشاشات.

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** تاريخ اليوم في توقيت المكتب (القدس) بصيغة YYYY-MM-DD، بساعة الخادم لا بساعة الجهاز. */
export function officeToday(offsetDays = 0): string {
  const at = new Date(serverNow() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** «اليوم» أو «أمس» أو اسم اليوم لتاريخ بصيغة YYYY-MM-DD أو DD/MM/YYYY. نص فارغ إن لم يكن تاريخاً. */
export function dayLabel(date: string | null | undefined): string {
  let iso = String(date ?? '').trim().slice(0, 10);
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(iso)) iso = iso.split('/').reverse().join('-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  if (iso === officeToday()) return 'اليوم';
  if (iso === officeToday(-1)) return 'أمس';
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return DAYS[day] ?? '';
}

interface Props {
  /** التاريخ كما يُعرض (DD/MM/YYYY) أو بصيغة YYYY-MM-DD. */
  date: string;
  /** الوقت (HH:MM) إن وُجد. */
  time?: string | null;
}

export function DateCell({ date, time }: Props) {
  const label = dayLabel(date);
  return (
    <div className="dtm">
      <span className="d">{date}</span>
      {(label || time) && (
        <span className="w">
          {label}
          {label && time ? ' · ' : ''}
          {time && <span className="amt">{time}</span>}
        </span>
      )}
    </div>
  );
}
