import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** جذر المستودع (المجلد الذي فيه db/ و server/ و web/). */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** مسار ملف البيئة. الافتراضي ‎.env في جذر المستودع. */
export const envFilePath = process.env.MADINAH_ENV_FILE ?? path.join(repoRoot, '.env');

let loaded = false;

/** يحمّل ‎.env مرة واحدة. المتغيرات المعرّفة مسبقاً في البيئة لها الأولوية. */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  if (existsSync(envFilePath)) process.loadEnvFile(envFilePath);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Run: npm run db:setup (creates the .env file automatically).`,
    );
  }
  return value;
}

export interface DbUrls {
  /** دور التطبيق: صلاحيات محدودة. يستعمله الخادم. */
  app: string;
  /** دور المالك: للـ migrations وأوامر الإدارة فقط. */
  owner: string;
}

export function devDbUrls(): DbUrls {
  loadEnv();
  return { app: required('DATABASE_URL'), owner: required('MIGRATION_DATABASE_URL') };
}

export function testDbUrls(): DbUrls {
  loadEnv();
  return { app: required('TEST_DATABASE_URL'), owner: required('TEST_MIGRATION_DATABASE_URL') };
}

export interface ServerConfig {
  databaseUrl: string;
  host: string;
  port: number;
  cookieSecure: boolean;
  /** الخادم خلف موزّع يُنهي HTTPS (مثل Render): عنوان الزائر يُقرأ من ترويسات الموزّع. */
  trustProxy: boolean;
  /** مجلد الواجهة المبنية (web/dist) ليقدّمها الخادم نفسه، أو null في التطوير (Vite يقدّمها). */
  webDir: string | null;
  /** في الاستضافة: تجهيز القاعدة قبل بدء الخادم (الدور، الـ migrations، العضو الأول). */
  prepare: { ownerUrl: string; appRole: string | null } | null;
}

export function serverConfig(): ServerConfig {
  loadEnv();
  const databaseUrl = required('DATABASE_URL');
  const webDir = path.join(repoRoot, 'web', 'dist');
  return {
    databaseUrl,
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3001),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    trustProxy: process.env.TRUST_PROXY === 'true',
    webDir: process.env.SERVE_WEB === 'true' && existsSync(path.join(webDir, 'index.html')) ? webDir : null,
    prepare:
      process.env.RUN_MIGRATIONS === 'true'
        ? { ownerUrl: process.env.MIGRATION_DATABASE_URL || databaseUrl, appRole: process.env.DB_APP_ROLE || null }
        : null,
  };
}
