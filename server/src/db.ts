import pg from 'pg';

// المبالغ numeric تبقى نصوصاً (السلوك الافتراضي لـ pg) ولا تُحوَّل إلى float أبداً.

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;

/**
 * role: دور محدود الصلاحيات يتحوّل إليه كل اتصال جديد (SET ROLE). يُستعمل في الاستضافة،
 * حيث يتصل الخادم بمستخدم مالك القاعدة ويعمل بصلاحيات دور التطبيق. محلياً الاتصال بدور التطبيق مباشرة.
 */
export function createPool(connectionString: string, role: string | null = null): Pool {
  if (!role) return new pg.Pool({ connectionString, max: 10 });
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error(`Invalid database role: ${role}`);
  // الدور يُضبط مع بدء كل اتصال (إعداد role في PostgreSQL)، فلا استعلام يسبقه.
  return new pg.Pool({ connectionString, max: 10, options: `-c role=${role}` });
}

/**
 * ينفّذ العمل داخل transaction واحدة مع ضبط هوية المستخدم (app.user_id)،
 * فتُملأ created_by و cancelled_by وسجل التدقيق تلقائياً داخل القاعدة.
 * كل كتابة مالية يجب أن تمر من هنا.
 */
export async function withTransaction<T>(
  pool: Pool,
  userId: string | null,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId ?? '']);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** أخطاء القواعد المالية التي ترفعها القاعدة (SQLSTATE يبدأ بـ MD) ورسالتها عربية جاهزة للعرض. */
export function businessRuleMessage(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    const { code, message } = error as { code: unknown; message: unknown };
    if (typeof code === 'string' && code.startsWith('MD') && typeof message === 'string') {
      return message;
    }
  }
  return null;
}
