/**
 * إضافة أول عضو في فريق العمل على قاعدة فارغة، أو إعادة تعيين كلمة مرور عضو إذا لم يستطع أحد الدخول:
 *   npm run create-admin
 * باقي الأعضاء يُضافون من شاشة «فريق العمل».
 * كلمة المرور تُطلب في الطرفية وتُشفَّر داخل القاعدة (bcrypt). لا تُكتب في أي ملف.
 */
import pg from 'pg';
import { businessRuleMessage } from '../db.js';
import { devDbUrls } from '../env.js';
import { ask } from './prompt.js';

async function askPassword(): Promise<string> {
  for (;;) {
    const first = await ask('Password (at least 8 characters): ', { hidden: true });
    if (first.length < 8) {
      console.log('Password is too short.');
      continue;
    }
    const second = await ask('Confirm password: ', { hidden: true });
    if (first === second) return first;
    console.log('Passwords do not match.');
  }
}

const client = new pg.Client({ connectionString: devDbUrls().owner });
await client.connect();
try {
  const username = (await ask('Username (lowercase English letters and digits, e.g. ahmad): ')).trim();
  if (!username) throw new Error('Username is required.');

  const existing = await client.query<{ id: string; full_name: string }>(
    'SELECT id, full_name FROM users WHERE username = $1',
    [username],
  );
  const user = existing.rows[0];

  if (user) {
    const answer = (await ask(`User "${user.full_name}" already exists. Set a new password? (yes/no): `)).trim();
    if (answer.toLowerCase() !== 'yes') {
      console.log('Nothing changed.');
    } else {
      await client.query('SELECT auth_set_password($1, $2)', [user.id, await askPassword()]);
      console.log('✓ New password set, and this user\'s open sessions were ended.');
    }
  } else {
    const fullName = (await ask('Display name (as shown in the app, in Arabic): ')).trim();
    if (!fullName) throw new Error('Name is required.');
    await client.query('SELECT auth_create_user($1, $2, $3)', [
      username,
      await askPassword(),
      fullName,
    ]);
    console.log(`✓ Added "${fullName}" to the team with username ${username}.`);
  }
} catch (error) {
  console.error(businessRuleMessage(error) ?? (error as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
