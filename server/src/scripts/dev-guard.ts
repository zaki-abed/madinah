// حارس أوامر التطوير (db:seed-demo و db:reset-dev):
// تعمل فقط على قاعدة التطوير المحلية madinah_dev، وترفض أي قاعدة غيرها قبل أي كتابة.

export const DEV_DATABASE = 'madinah_dev';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

export class NotDevDatabaseError extends Error {}

/** يرمي خطأ إن لم يكن الاتصال إلى madinah_dev على هذا الجهاز. */
export function assertDevDatabase(connectionString: string): void {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new NotDevDatabaseError('عنوان الاتصال بالقاعدة غير صالح.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== DEV_DATABASE) {
    throw new NotDevDatabaseError(
      `رفض التشغيل: هذا الأمر يعمل فقط على قاعدة التطوير «${DEV_DATABASE}»، والاتصال الحالي إلى «${database}».`,
    );
  }
  if (!LOCAL_HOSTS.includes(url.hostname)) {
    throw new NotDevDatabaseError(
      `رفض التشغيل: هذا الأمر يعمل فقط على قاعدة محلية على هذا الجهاز، والاتصال الحالي إلى «${url.hostname}».`,
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new NotDevDatabaseError('رفض التشغيل: هذا الأمر لا يعمل في بيئة الإنتاج.');
  }
}
