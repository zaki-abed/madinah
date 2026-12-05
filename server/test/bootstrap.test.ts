import type { FastifyInstance } from 'fastify';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { ensureAppRole, ensureFirstAdmin } from '../src/bootstrap.js';
import { createPool } from '../src/db.js';
import { testDbUrls } from '../src/env.js';
import { createUser, openTestDb, type TestDb } from './helpers.js';

// تجهيز الاستضافة: العضو الأول يُنشأ من متغيرات البيئة فقط إذا كان فريق العمل فارغاً،
// ولا يحدث شيء بعدها ولو بقيت المتغيرات. والخادم يقدّم الواجهة المبنية بإعدادات الإنتاج.

let db: TestDb;
beforeAll(() => {
  db = openTestDb();
});
afterAll(async () => {
  await db.close();
});

/** قاعدة وهمية: تسجّل الاستعلامات وتجيب عن عدد الأعضاء. لاختبار «الفريق فارغ» بلا تفريغ قاعدة الاختبار. */
function fakeDb(users: number) {
  const calls: { text: string; values?: unknown[] }[] = [];
  return {
    calls,
    async query(text: string, values?: unknown[]) {
      calls.push({ text, values });
      return { rows: text.includes('count(*)') ? [{ n: users }] : [], rowCount: 0 } as never;
    },
  };
}
const created = (calls: { text: string }[]) => calls.filter((c) => c.text.includes('auth_create_user'));
const ENV = { ADMIN_USERNAME: 'Ahmad', ADMIN_NAME: ' أحمد ', ADMIN_PASSWORD: 'first-pass-123' };

describe('العضو الأول من متغيرات البيئة', () => {
  it('فريق فارغ ومتغيرات صحيحة: يُنشأ عضو واحد، وكلمة المرور لا تُكتب في السجل', async () => {
    const fake = fakeDb(0);
    const logs: string[] = [];
    expect(await ensureFirstAdmin(fake, ENV, (m) => logs.push(m))).toBe('created');
    expect(created(fake.calls)).toEqual([{ text: 'SELECT auth_create_user($1, $2, $3)', values: ['ahmad', 'first-pass-123', 'أحمد'] }]);
    expect(logs.join(' ')).not.toContain('first-pass-123');
    // القفل يُفتح في النهاية
    expect(fake.calls.at(-1)!.text).toContain('pg_advisory_unlock');
  });

  it('يوجد عضو: لا يحدث شيء ولو بقيت المتغيرات', async () => {
    const fake = fakeDb(1);
    expect(await ensureFirstAdmin(fake, ENV, () => undefined)).toBe('exists');
    expect(created(fake.calls)).toEqual([]);
    // ولا أي كتابة أخرى: قفل، عدّ، فتح القفل فقط
    expect(fake.calls.map((c) => c.text.includes('auth_') || /\b(INSERT|UPDATE|DELETE)\b/.test(c.text))).not.toContain(true);
  });

  it('فريق فارغ بلا متغيرات: لا إنشاء، مع تنبيه في السجل', async () => {
    const fake = fakeDb(0);
    const logs: string[] = [];
    expect(await ensureFirstAdmin(fake, {}, (m) => logs.push(m))).toBe('missing');
    expect(created(fake.calls)).toEqual([]);
    expect(logs.join(' ')).toContain('ADMIN_USERNAME');
  });

  it('متغيرات ناقصة أو ضعيفة: يُرفض التشغيل برسالة واضحة ولا يُنشأ شيء', async () => {
    for (const [env, text] of [
      [{ ...ENV, ADMIN_PASSWORD: 'short' }, 'ADMIN_PASSWORD must be at least 8 characters.'],
      [{ ...ENV, ADMIN_PASSWORD: undefined }, 'ADMIN_PASSWORD must be at least 8 characters.'],
      [{ ...ENV, ADMIN_USERNAME: 'أحمد' }, 'ADMIN_USERNAME must be at least 3 lowercase English letters or digits.'],
      [{ ...ENV, ADMIN_NAME: '  ' }, 'ADMIN_NAME is required (the display name shown in the app).'],
    ] as const) {
      const fake = fakeDb(0);
      await expect(ensureFirstAdmin(fake, env, () => undefined)).rejects.toThrow(text);
      expect(created(fake.calls)).toEqual([]);
      expect(fake.calls.at(-1)!.text).toContain('pg_advisory_unlock');
    }
  });

  it('على القاعدة الفعلية: مع وجود أعضاء لا يُضاف عضو ولا تتغير كلمة مرور العضو نفسه', async () => {
    const existing = await createUser(db, { name: 'المدير الأول', password: 'changed-by-admin-9' });
    const before = await db.owner.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    // المتغيرات باقية في لوحة الاستضافة باسم العضو نفسه وبكلمة المرور القديمة
    const result = await ensureFirstAdmin(db.owner, { ADMIN_USERNAME: existing.username, ADMIN_NAME: 'اسم آخر', ADMIN_PASSWORD: 'old-env-password-1' }, () => undefined);
    expect(result).toBe('exists');
    const after = await db.owner.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    const app = await buildApp({ pool: db.app, cookieSecure: false });
    try {
      const login = (password: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: existing.username, password } });
      expect((await login('changed-by-admin-9')).statusCode).toBe(200);
      expect((await login('old-env-password-1')).statusCode).toBe(401);
      const name = await db.owner.query<{ full_name: string }>('SELECT full_name FROM users WHERE id = $1', [existing.id]);
      expect(name.rows[0]!.full_name).toBe('المدير الأول');
    } finally {
      await app.close();
    }
  });
});

describe('دور التطبيق في الاستضافة', () => {
  it('يرفض اسم دور غير سليم، ولا يحوّل إذا كان الاتصال بدور التطبيق نفسه', async () => {
    await expect(ensureAppRole(db.owner, 'bad role; drop', () => undefined)).rejects.toThrow('Invalid DB_APP_ROLE');
    expect(await ensureAppRole(db.app, 'madinah_app', () => undefined)).toBe(false);
    expect(() => createPool(testDbUrls().app, 'x; DROP')).toThrow('Invalid database role');
  });
});

describe('إعدادات الإنتاج', () => {
  let app: FastifyInstance;
  let webDir: string;
  beforeAll(async () => {
    webDir = mkdtempSync(path.join(tmpdir(), 'madinah-web-'));
    mkdirSync(path.join(webDir, 'assets'));
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>madinah</title>');
    writeFileSync(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log(1)');
    app = await buildApp({ pool: db.app, cookieSecure: true, trustProxy: true, webDir });
  });
  afterAll(async () => {
    await app.close();
  });

  it('الخادم يقدّم الواجهة، ومسارات الصفحات تفتح الصفحة نفسها', async () => {
    const home = await app.inject({ method: 'GET', url: '/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('madinah');
    for (const url of ['/transfers', '/o/0123456789abcdef0123456789abcdef', '/clients/123']) {
      const page = await app.inject({ method: 'GET', url });
      expect(page.statusCode, url).toBe(200);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.headers['cache-control']).toBe('no-cache');
    }
    const asset = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('مسار API غير موجود يبقى 404 بصيغة JSON، وغير GET لا يفتح الصفحة', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
    expect((await app.inject({ method: 'POST', url: '/transfers' })).statusCode).toBe(404);
    // لا خروج من مجلد الواجهة
    const escape = await app.inject({ method: 'GET', url: '/../package.json' });
    expect(escape.body).not.toContain('"workspaces"');
  });

  it('ترويسات الأمان، والكوكي آمنة، ولا ترويسة CORS', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } });
    expect(health.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['access-control-allow-origin']).toBeUndefined();
    const user = await createUser(db, { name: 'عضو الإنتاج' });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: user.username, password: user.password } });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('خلف الموزّع: عنوان الزائر من ترويسة الموزّع', async () => {
    const proxied = await buildApp({ pool: db.app, cookieSecure: true, trustProxy: true });
    proxied.get('/api/__ip', async (request) => ({ ip: request.ip }));
    try {
      const response = await proxied.inject({ method: 'GET', url: '/api/__ip', headers: { 'x-forwarded-for': '203.0.113.7' } });
      expect(response.json().ip).toBe('203.0.113.7');
    } finally {
      await proxied.close();
    }
  });

  it('بلا مجلد الواجهة (التطوير): لا صفحات من الخادم', async () => {
    const dev = await buildApp({ pool: db.app, cookieSecure: false });
    try {
      const page = await dev.inject({ method: 'GET', url: '/transfers' });
      expect(page.statusCode).toBe(404);
      expect(page.headers['strict-transport-security']).toBeUndefined();
    } finally {
      await dev.close();
    }
  });
});
