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

const CONFIRM = 'reset';

try {
  const url = devDbUrls().owner;
  assertDevDatabase(url);

  console.log(`Everything in the dev database "${DEV_DATABASE}" will be erased: team members, accounts, movements, and everything else. This cannot be undone.`);
  const answer = (await ask(`Type "${CONFIRM}" to confirm: `)).trim();
  if (answer !== CONFIRM) {
    console.log('Nothing changed.');
  } else {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      // فحص ثانٍ على الاتصال الفعلي نفسه قبل المسح
      const current = await client.query<{ name: string }>('SELECT current_database() AS name');
      if (current.rows[0]!.name !== DEV_DATABASE) throw new NotDevDatabaseError(`Refused: the connected database is "${current.rows[0]!.name}".`);
      await client.query('DROP SCHEMA IF EXISTS public CASCADE');
      await client.query('CREATE SCHEMA public');
    } finally {
      await client.end();
    }
    const applied = await runMigrations(url);
    console.log(`✓ Database erased and rebuilt (${applied.length} migrations).`);
    console.log('The database is empty now. To log in: npm run db:seed-demo (demo data) or npm run create-admin (one member).');
  }
} catch (error) {
  console.error(error instanceof NotDevDatabaseError ? error.message : `Command failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
