import { buildApp } from './app.js';
import { prepareDatabase } from './bootstrap.js';
import { createPool } from './db.js';
import { serverConfig } from './env.js';
import { scheduleRatesRefresh } from './rates.js';

const config = serverConfig();

// في الاستضافة: الدور المحدود، الـ migrations، والعضو الأول قبل أن يبدأ الخادم. إن فشل شيء لا يبدأ.
let role: string | null = null;
if (config.prepare) {
  role = await prepareDatabase({ ...config.prepare, env: process.env, log: (message) => console.log(`[startup] ${message}`) });
}

const pool = createPool(config.databaseUrl, role);
const app = await buildApp({
  pool,
  cookieSecure: config.cookieSecure,
  logger: true,
  trustProxy: config.trustProxy,
  webDir: config.webDir,
});

const shutdown = async () => {
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });

// أسعار التحويل التقريبية (للعرض فقط): تُجلب مرة يومياً.
scheduleRatesRefresh(pool, (message) => app.log.info(message));
