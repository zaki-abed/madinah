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
    throw new NotDevDatabaseError('Invalid database connection URL.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== DEV_DATABASE) {
    throw new NotDevDatabaseError(
      `Refused: this command only runs on the dev database "${DEV_DATABASE}", but the current connection is to "${database}".`,
    );
  }
  if (!LOCAL_HOSTS.includes(url.hostname)) {
    throw new NotDevDatabaseError(
      `Refused: this command only runs on a local database on this machine, but the current connection is to "${url.hostname}".`,
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new NotDevDatabaseError('Refused: this command does not run in production.');
  }
}
