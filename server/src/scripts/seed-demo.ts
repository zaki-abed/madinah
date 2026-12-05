/**
 * بيانات تجريبية لقاعدة التطوير:  npm run db:seed-demo
 *
 * - يعمل فقط على madinah_dev المحلية، ويرفض أي قاعدة غيرها قبل أي كتابة.
 * - ليس جزءاً من الـ migrations ولا يستدعيه أي أمر آخر.
 * - يضيف فقط، ولا يعدّل ولا يحذف شيئاً موجوداً. تكراره لا يكرر البيانات.
 */
import { createPool } from '../db.js';
import { seedDemo, missingDemoMembers } from '../demo-seed.js';
import { devDbUrls } from '../env.js';
import { assertDevDatabase, NotDevDatabaseError } from './dev-guard.js';
import { ask } from './prompt.js';

async function askPassword(): Promise<string> {
  for (;;) {
    const first = await ask('Password for the new demo team members (at least 8 characters): ', { hidden: true });
    if (first.length < 8) {
      console.log('Password is too short.');
      continue;
    }
    if (first === (await ask('Confirm password: ', { hidden: true }))) return first;
    console.log('Passwords do not match.');
  }
}

try {
  const url = devDbUrls().owner;
  assertDevDatabase(url);
  const pool = createPool(url);
  try {
    const missing = await missingDemoMembers(pool);
    if (missing.length) console.log(`Will be added to the team: ${missing.join(', ')}`);
    // تُطلب في الطرفية. للتشغيل غير التفاعلي تُعطى في متغير البيئة MADINAH_DEMO_PASSWORD (لا تُكتب في أي ملف).
    const password = !missing.length ? '' : (process.env.MADINAH_DEMO_PASSWORD ?? (await askPassword()));
    if (missing.length && password.length < 8) throw new Error('Password must be at least 8 characters.');
    const report = await seedDemo(pool, { password, log: console.log });
    const nothing = !report.members && !report.providers && !report.accounts && !report.operations && !report.customers && !report.offices && !report.officeOps;
    console.log(nothing ? 'Nothing new: demo data already exists.' : 'Demo data added.');
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error(error instanceof NotDevDatabaseError ? error.message : `Seeding failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
