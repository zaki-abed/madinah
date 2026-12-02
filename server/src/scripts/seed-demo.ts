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
    const first = await ask('كلمة مرور الأعضاء التجريبيين الجدد (8 أحرف على الأقل): ', { hidden: true });
    if (first.length < 8) {
      console.log('كلمة المرور قصيرة.');
      continue;
    }
    if (first === (await ask('تأكيد كلمة المرور: ', { hidden: true }))) return first;
    console.log('الكلمتان غير متطابقتين.');
  }
}

try {
  const url = devDbUrls().owner;
  assertDevDatabase(url);
  const pool = createPool(url);
  try {
    const missing = await missingDemoMembers(pool);
    if (missing.length) console.log(`سيُضاف إلى فريق العمل: ${missing.join('، ')}`);
    // تُطلب في الطرفية. للتشغيل غير التفاعلي تُعطى في متغير البيئة MADINAH_DEMO_PASSWORD (لا تُكتب في أي ملف).
    const password = !missing.length ? '' : (process.env.MADINAH_DEMO_PASSWORD ?? (await askPassword()));
    if (missing.length && password.length < 8) throw new Error('كلمة المرور يجب ألا تقل عن 8 أحرف.');
    const report = await seedDemo(pool, { password, log: console.log });
    const nothing = !report.members && !report.providers && !report.accounts && !report.operations && !report.customers && !report.offices && !report.officeOps;
    console.log(nothing ? 'لا جديد: البيانات التجريبية موجودة.' : 'تمت التعبئة.');
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error(error instanceof NotDevDatabaseError ? error.message : `فشلت التعبئة: ${(error as Error).message}`);
  process.exitCode = 1;
}
