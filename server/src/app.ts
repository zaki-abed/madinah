import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerAccountChanges } from './account-changes.js';
import { registerAccountEdit } from './account-edit.js';
import { registerAccountPages } from './account-pages.js';
import { registerAccounts } from './accounts.js';
import { registerAuth } from './auth.js';
import { registerCards } from './cards.js';
import { registerCustomers } from './customers.js';
import { registerDashboard } from './dashboard.js';
import { registerDebts } from './debts.js';
import { registerExpenses } from './expenses.js';
import { registerFunds } from './funds.js';
import { registerLimits } from './limits.js';
import { registerOffices } from './offices.js';
import { businessRuleMessage, type Pool } from './db.js';
import { registerTeam } from './team.js';
import { registerTransfers } from './transfers.js';

export interface AppOptions {
  pool: Pool;
  cookieSecure: boolean;
  logger?: boolean;
  /** خلف موزّع يُنهي HTTPS: عنوان الزائر من ترويسات الموزّع (لحدّ المحاولات). */
  trustProxy?: boolean;
  /** مجلد الواجهة المبنية ليقدّمها الخادم نفسه (الإنتاج). */
  webDir?: string | null;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger
      ? { redact: ['req.headers.cookie', 'req.headers.authorization'] }
      : false,
    trustProxy: options.trustProxy ?? false,
  });

  await app.register(cookie);

  // ترويسات الأمان. HSTS فقط عند التشغيل على HTTPS (الكوكي الآمنة).
  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'same-origin');
    if (options.cookieSecure) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  });

  // الواجهة المبنية من الخادم نفسه: نفس النطاق، فلا حاجة لأي CORS.
  const webDir = options.webDir ?? null;
  if (webDir) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      cacheControl: false,
      setHeaders(response, filePath) {
        // ملفات Vite في assets/ بأسماء فيها بصمة المحتوى: تُحفظ طويلاً. الباقي يُتحقق منه كل مرة.
        void response.header('Cache-Control', filePath.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  app.setErrorHandler((error, request, reply) => {
    // قاعدة مالية رفضتها القاعدة: رسالتها عربية وتُعرض كما هي.
    const ruleMessage = businessRuleMessage(error);
    if (ruleMessage) {
      return reply.code(422).send({ error: { code: 'RULE_VIOLATION', message: ruleMessage } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: 'BAD_REQUEST', message: 'الطلب غير صالح.' } });
    }
    request.log.error(error);
    return reply
      .code(500)
      .send({ error: { code: 'INTERNAL', message: 'حدث خطأ غير متوقع. تُعاد المحاولة لاحقاً.' } });
  });

  app.setNotFoundHandler((request, reply) => {
    // مسارات الواجهة (مثل /transfers و /o/الرمز) تفتح الصفحة نفسها، والتوجيه داخل الواجهة.
    const isPage = webDir && request.method === 'GET' && !request.url.startsWith('/api/') && request.url !== '/api';
    if (isPage) return reply.sendFile('index.html');
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'المسار غير موجود.' } });
  });

  registerAuth(app, options.pool, options.cookieSecure);
  registerAccounts(app, options.pool);
  registerAccountPages(app, options.pool);
  registerAccountChanges(app, options.pool);
  registerAccountEdit(app, options.pool);
  registerTeam(app, options.pool, options.cookieSecure);
  registerTransfers(app, options.pool);
  registerCustomers(app, options.pool);
  registerDebts(app, options.pool);
  registerOffices(app, options.pool);
  registerLimits(app, options.pool);
  registerCards(app, options.pool);
  registerFunds(app, options.pool);
  registerDashboard(app, options.pool);
  registerExpenses(app, options.pool);

  app.get('/api/health', async () => {
    await options.pool.query('SELECT 1');
    return { ok: true };
  });

  return app;
}
