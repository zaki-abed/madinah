import pg from 'pg';
import { testDbUrls } from '../src/env.js';
import { runMigrations } from '../src/migrations.js';

/**
 * قبل الاختبارات: تُفرَّغ قاعدة الاختبار وتُبنى من الـ migrations من الصفر،
 * ثم يُضاف جدول حركات تجريبي تُختبر عليه قواعد القيود والإلغاء.
 * (جداول الحركات الحقيقية تأتي في المراحل القادمة وتُربط بنفس القواعد.)
 */
export default async function setup(): Promise<void> {
  const { owner } = testDbUrls();
  const dbName = new URL(owner).pathname.slice(1);
  if (!dbName.endsWith('_test')) {
    throw new Error(`رفض تفريغ القاعدة «${dbName}»: الاختبارات تعمل فقط على قاعدة ينتهي اسمها بـ _test.`);
  }

  const client = new pg.Client({ connectionString: owner });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }

  // حتى 0012 أولاً، ثم بيانات بالنموذج القديم (مستخدم + قائمة أسماء فريق العمل)،
  // ثم الباقي: يُختبر دمج المستخدمين مع فريق العمل في 0013 على بيانات حقيقية الشكل.
  await runMigrations(owner, undefined, '0012');
  const legacy = new pg.Client({ connectionString: owner });
  await legacy.connect();
  try {
    await legacy.query(`
      SELECT auth_create_user('Legacy.Admin', 'legacy-pass-1', 'كرم القديم', 'ADMIN');
      INSERT INTO staff_members (name) VALUES ('كرم القديم'), ('هبة القديمة');
      INSERT INTO accounts (provider_id, name, responsible_id)
        SELECT p.id, 'حساب قديم لكرم', s.id FROM providers p, staff_members s WHERE p.name = 'KAST' AND s.name = 'كرم القديم';
      INSERT INTO accounts (provider_id, name, responsible_id)
        SELECT p.id, 'حساب قديم لهبة', s.id FROM providers p, staff_members s WHERE p.name = 'KAST' AND s.name = 'هبة القديمة';
    `);
  } finally {
    await legacy.end();
  }

  // حتى 0031، ثم حسابات بلا خصائص (واحد لكل نوع جهة) مع وثيقة على محفظة وثلاث ملاحظات على حساب:
  // تُختبر عليها تعبئة الخصائص ودمج الملاحظات في 0032.
  await runMigrations(owner, undefined, '0031');
  const features = new pg.Client({ connectionString: owner });
  await features.connect();
  try {
    await features.query(`
      INSERT INTO accounts (provider_id, name)
        SELECT DISTINCT ON (p.type) p.id, 'خصائص قديم ' || p.type FROM providers p ORDER BY p.type, p.is_builtin DESC, p.created_at, p.name;
      INSERT INTO accounts (provider_id, name)
        SELECT p.id, 'محفظة قديمة بوثيقة' FROM providers p WHERE p.type = 'EG_WALLET' ORDER BY p.created_at, p.name LIMIT 1;
      INSERT INTO account_documents (account_id, doc_type, holder_name)
        SELECT id, 'هوية', 'أحمد' FROM accounts WHERE name = 'محفظة قديمة بوثيقة';
      INSERT INTO account_notes (account_id, body, created_at)
        SELECT a.id, n.body, n.at::timestamptz
        FROM accounts a, (VALUES ('الملاحظة الثانية', '2026-02-01'), ('الملاحظة الأولى
بسطرين', '2026-01-01'), ('الملاحظة الثالثة', '2026-03-01')) AS n (body, at)
        WHERE a.name = 'خصائص قديم BANK';
      INSERT INTO account_notes (account_id, body)
        SELECT id, 'ملاحظة وحيدة' FROM accounts WHERE name = 'محفظة قديمة بوثيقة';
    `);
  } finally {
    await features.end();
  }
  await runMigrations(owner);

  const fixture = new pg.Client({ connectionString: owner });
  await fixture.connect();
  try {
    await fixture.query(`
      CREATE TABLE test_movements (
        id            uuid PRIMARY KEY DEFAULT uuidv7(),
        account_currency_id uuid NOT NULL REFERENCES account_currencies (id),
        amount        numeric(18,4) NOT NULL CHECK (amount <> 0),
        moved_at      timestamptz NOT NULL DEFAULT now(),
        notes         text,
        cancelled_at  timestamptz,
        cancelled_by  uuid REFERENCES users (id),
        cancel_reason text,
        created_by    uuid REFERENCES users (id) DEFAULT app_current_user_id()
      );

      SELECT enable_cancel_rules('test_movements');

      CREATE FUNCTION test_movements_ledger() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
      AS $$
      BEGIN
        PERFORM ledger_clear('TRANSFER', NEW.id);
        IF NEW.cancelled_at IS NULL THEN
          PERFORM ledger_post(NEW.account_currency_id, NEW.amount, 'TRANSFER', NEW.id, NEW.moved_at, 'حركة اختبار');
        END IF;
        RETURN NULL;
      END;
      $$;

      CREATE TRIGGER test_movements_ledger AFTER INSERT OR UPDATE ON test_movements
        FOR EACH ROW EXECUTE FUNCTION test_movements_ledger();

      -- DELETE ممنوح عمداً: الاختبار يثبت أن القاعدة ترفضه حتى مع وجود الصلاحية.
      GRANT SELECT, INSERT, UPDATE, DELETE ON test_movements TO madinah_app;
    `);
  } finally {
    await fixture.end();
  }
}
