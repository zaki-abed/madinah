import pg from 'pg';
import { runMigrations } from './migrations.js';

// تجهيز القاعدة عند تشغيل الخادم في الاستضافة (Render)، حيث لا توجد طرفية:
//   1. دور التطبيق المحدود (madinah_app) يُنشأ إن لم يوجد، لأن الـ migrations تمنحه صلاحياته.
//   2. الـ migrations الجديدة تُنفَّذ قبل أن يبدأ الخادم.
//   3. أول عضو في فريق العمل يُنشأ من متغيرات البيئة، فقط إذا لم يوجد أي عضو.
// محلياً لا يُستعمل هذا الملف: هناك npm run db:setup و db:migrate و create-admin.

/** أسماء الأدوار بأحرف إنجليزية صغيرة وأرقام وشرطة سفلية فقط، لأنها تدخل في نص الأمر. */
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

/**
 * ينشئ دور التطبيق (بلا دخول) إن لم يوجد، ويسمح للمستخدم الحالي بالتحوّل إليه.
 * يعيد true إذا أمكن التحوّل إليه (SET ROLE)، فيعمل الخادم بصلاحياته المحدودة.
 */
export async function ensureAppRole(client: Queryable, role: string, log: (message: string) => void): Promise<boolean> {
  if (!ROLE_NAME.test(role)) throw new Error(`Invalid DB_APP_ROLE: ${role}`);
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  if (!exists.rowCount) {
    try {
      await client.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE`);
    } catch (error) {
      throw new Error(
        `The database user cannot create the role ${role} (${(error as Error).message}). ` +
          'The migrations grant privileges to this role, so it must exist. See docs/deploy.md.',
      );
    }
    log(`Created database role ${role}.`);
  }
  const same = await client.query<{ same: boolean }>('SELECT current_user = $1 AS same', [role]);
  if (same.rows[0]!.same) return false; // المستخدم الحالي هو دور التطبيق نفسه: لا تحويل
  try {
    await client.query(`SET ROLE ${role}`);
    await client.query('RESET ROLE');
    return true;
  } catch {
    // ليس عضواً فيه بعد
  }
  try {
    await client.query(`GRANT ${role} TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`);
    await client.query(`SET ROLE ${role}`);
    await client.query('RESET ROLE');
    return true;
  } catch (error) {
    log(`Could not switch to role ${role} (${(error as Error).message}). The server will use the database owner role.`);
    return false;
  }
}

export interface FirstAdminEnv {
  ADMIN_USERNAME?: string;
  ADMIN_NAME?: string;
  ADMIN_PASSWORD?: string;
}

export type FirstAdminResult = 'exists' | 'created' | 'missing';

/**
 * ينشئ أول عضو في فريق العمل من متغيرات البيئة، فقط إذا كان فريق العمل فارغاً تماماً.
 * إذا وُجد أي عضو لا يفعل شيئاً أبداً، حتى لو بقيت المتغيرات: لا عضو جديد ولا تغيير لكلمة مرور.
 * كلمة المرور تُشفَّر داخل القاعدة (bcrypt) ولا تُكتب في السجل.
 */
export async function ensureFirstAdmin(client: Queryable, env: FirstAdminEnv, log: (message: string) => void): Promise<FirstAdminResult> {
  // قفل استشاري: لا يُنشأ العضو مرتين إذا بدأت نسختان من الخادم معاً
  await client.query('SELECT pg_advisory_lock(7243002)');
  try {
    const count = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    if (count.rows[0]!.n > 0) return 'exists';

    const username = (env.ADMIN_USERNAME ?? '').trim().toLowerCase();
    const name = (env.ADMIN_NAME ?? '').trim();
    const password = env.ADMIN_PASSWORD ?? '';
    if (!username && !name && !password) {
      log('No team members yet. Set ADMIN_USERNAME, ADMIN_NAME and ADMIN_PASSWORD to create the first one.');
      return 'missing';
    }
    if (!/^[a-z0-9._]{3,}$/.test(username)) {
      throw new Error('ADMIN_USERNAME must be at least 3 lowercase English letters or digits.');
    }
    if (!name) throw new Error('ADMIN_NAME is required (the display name shown in the app).');
    if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');

    await client.query('SELECT auth_create_user($1, $2, $3)', [username, password, name]);
    log(`Created the first team member "${username}". Sign in, change the password, then remove ADMIN_PASSWORD.`);
    return 'created';
  } finally {
    await client.query('SELECT pg_advisory_unlock(7243002)');
  }
}

export interface PrepareOptions {
  /** رابط مالك القاعدة (في Render: رابط القاعدة نفسه). */
  ownerUrl: string;
  /** دور التطبيق المحدود، أو فارغ إذا كان الخادم يتصل به مباشرة. */
  appRole: string | null;
  env: FirstAdminEnv;
  log: (message: string) => void;
}

/** يجهّز القاعدة قبل بدء الخادم. يعيد الدور الذي يتحوّل إليه الخادم في كل اتصال، أو null. */
export async function prepareDatabase(options: PrepareOptions): Promise<string | null> {
  const { ownerUrl, appRole, env, log } = options;
  let switchRole = false;
  if (appRole) {
    const client = new pg.Client({ connectionString: ownerUrl });
    await client.connect();
    try {
      switchRole = await ensureAppRole(client, appRole, log);
    } finally {
      await client.end();
    }
  }

  const applied = await runMigrations(ownerUrl, log);
  log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await ensureFirstAdmin(client, env, log);
  } finally {
    await client.end();
  }
  return switchRole ? appRole : null;
}
