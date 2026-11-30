/**
 * مسح قاعدة التطوير وإعادة بنائها من الصفر:  npm run db:reset-dev
 *
 * - يعمل فقط على madinah_dev المحلية، ويرفض أي قاعدة غيرها.
 * - يمسح كل الجداول والبيانات ثم ينفّذ الـ migrations من جديد.
 * - بعده القاعدة فارغة بلا أعضاء: يلزم npm run db:seed-demo أو npm run create-admin للدخول.
 */
import pg from 'pg';
import { devDbUrls } from '../env.js';
import { runMigrations } from '../migrations.js';
import { assertDevDatabase, DEV_DATABASE, NotDevDatabaseError } from './dev-guard.js';
import { ask } from './prompt.js';

const CONFIRM = 'امسح';

try {
  const url = devDbUrls().owner;
  assertDevDatabase(url);

  console.log(`سيُمسح كل ما في قاعدة التطوير «${DEV_DATABASE}»: الأعضاء، الحسابات، الحركات، وكل شيء آخر. لا يمكن التراجع.`);
  const answer = (await ask(`للتأكيد اكتب «${CONFIRM}»: `)).trim();
  if (answer !== CONFIRM) {
    console.log('لم يتغير شيء.');
  } else {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      // فحص ثانٍ على الاتصال الفعلي نفسه قبل المسح
      const current = await client.query<{ name: string }>('SELECT current_database() AS name');
      if (current.rows[0]!.name !== DEV_DATABASE) throw new NotDevDatabaseError(`رفض التشغيل: القاعدة المتصلة هي «${current.rows[0]!.name}».`);
      await client.query('DROP SCHEMA IF EXISTS public CASCADE');
      await client.query('CREATE SCHEMA public');
    } finally {
      await client.end();
    }
    const applied = await runMigrations(url);
    console.log(`✓ مُسحت القاعدة وأُعيد بناؤها (${applied.length} ملف migration).`);
    console.log('القاعدة فارغة الآن. للدخول: npm run db:seed-demo (بيانات تجريبية) أو npm run create-admin (عضو واحد).');
  }
} catch (error) {
  console.error(error instanceof NotDevDatabaseError ? error.message : `فشل الأمر: ${(error as Error).message}`);
  process.exitCode = 1;
}
