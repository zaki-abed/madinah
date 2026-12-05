-- 0030: المصاريف (المرحلة B6، لوحة Expenses.dc.html، قرارات 05/12/2026).
-- كل مصروف: تاريخ، بند، نوع، حساب وعملته، مبلغ، وملاحظة اختيارية. يُخصم من الحساب ويظهر في كشفه. رقمه EX-0001.
-- البنود والأنواع تُدار من الشاشة على مستويين. مكافآت فريق العمل مصروف عادي تحت بند «المكافآت» بخانة «المستفيد» إلزامية.
-- قواعد المصروف كبقية العمليات: لا خروج بأكثر من الرصيد، لا تاريخ في المستقبل، لا تعديل بعد الحفظ،
-- الإلغاء بسبب إلزامي ويعيد المبلغ للحساب، ولا حذف. رسوم المنصات والبنوك تبقى داخل الحوالة ولا تُسجَّل هنا.

-- ───────────── البنود والأنواع ─────────────
CREATE TABLE expense_categories (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  seq        integer GENERATED ALWAYS AS IDENTITY,
  name       text NOT NULL UNIQUE,
  -- بند المكافآت: مصروفه له «مستفيد» إلزامي من فريق العمل. بند واحد أساسي لا يُحذف.
  is_bonus   boolean NOT NULL DEFAULT false,
  is_active  boolean NOT NULL DEFAULT true,
  -- لون البند في الملخص والسجل (للعرض فقط).
  tone       text NOT NULL DEFAULT 'slate' CHECK (tone IN ('navy', 'teal', 'amber', 'slate')),
  created_by uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX expense_categories_one_bonus ON expense_categories (is_bonus) WHERE is_bonus;

CREATE TABLE expense_types (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  seq         integer GENERATED ALWAYS AS IDENTITY,
  category_id uuid NOT NULL REFERENCES expense_categories (id) ON DELETE CASCADE,
  name        text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, name)
);

-- ───────────── المصاريف ─────────────
CREATE SEQUENCE expense_number_seq START 1;

CREATE TABLE expenses (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  number              text NOT NULL UNIQUE DEFAULT ('EX-' || lpad(nextval('expense_number_seq')::text, 4, '0')),
  expense_date        date NOT NULL,
  -- وقت القيد في كشف الحساب: الآن لمصروف اليوم، ومنتصف نهار تاريخه للتاريخ السابق. يُملأ تلقائياً.
  expense_at          timestamptz NOT NULL,
  category_id         uuid NOT NULL REFERENCES expense_categories (id),
  type_id             uuid NOT NULL REFERENCES expense_types (id),
  -- المستفيد: لبند المكافآت فقط، من فريق العمل.
  beneficiary_id      uuid REFERENCES users (id),
  account_currency_id uuid NOT NULL REFERENCES account_currencies (id),
  currency            text NOT NULL REFERENCES currencies (code),
  amount              numeric(18,4) NOT NULL CHECK (amount > 0),
  notes               text,
  cancelled_at        timestamptz,
  cancelled_by        uuid REFERENCES users (id),
  cancel_reason       text,
  created_by          uuid NOT NULL REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX expenses_date_idx ON expenses (expense_date DESC, number DESC);
CREATE INDEX expenses_account_idx ON expenses (account_currency_id);
CREATE INDEX expenses_type_idx ON expenses (type_id);

-- ───────────── قواعد البنود والأنواع ─────────────
CREATE FUNCTION expense_categories_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_bonus THEN
      RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'بند «المكافآت» أساسي ولا يُحذف.';
    END IF;
    IF EXISTS (SELECT 1 FROM expenses e WHERE e.category_id = OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'البند عليه مصاريف، فلا يُحذف بل يُوقَف.';
    END IF;
    RETURN OLD;
  END IF;
  NEW.name := btrim(regexp_replace(COALESCE(NEW.name, ''), '\s+', ' ', 'g'));
  IF NEW.name = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'الاسم لا يكون فارغاً.';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.is_bonus <> OLD.is_bonus THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'بند «المكافآت» أساسي ولا يتغير نوعه.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expense_categories_guard BEFORE INSERT OR UPDATE OR DELETE ON expense_categories
  FOR EACH ROW EXECUTE FUNCTION expense_categories_guard();

CREATE FUNCTION expense_types_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM expenses e WHERE e.type_id = OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'النوع عليه مصاريف، فلا يُحذف بل يُوقَف.';
    END IF;
    RETURN OLD;
  END IF;
  NEW.name := btrim(regexp_replace(COALESCE(NEW.name, ''), '\s+', ' ', 'g'));
  IF NEW.name = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'الاسم لا يكون فارغاً.';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.category_id <> OLD.category_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'النوع لا يُنقل إلى بند آخر.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expense_types_guard BEFORE INSERT OR UPDATE OR DELETE ON expense_types
  FOR EACH ROW EXECUTE FUNCTION expense_types_guard();

-- ───────────── التحقق قبل حفظ المصروف ─────────────
CREATE FUNCTION expenses_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_today   date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_cat     record;
  v_type    record;
  v_acc     record;
  v_balance numeric(18,4);
BEGIN
  IF NEW.expense_date > v_today THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'لا يمكن أن يكون تاريخ المصروف في المستقبل.';
  END IF;
  NEW.expense_at := CASE WHEN NEW.expense_date = v_today THEN now()
                         ELSE (NEW.expense_date + time '12:00') AT TIME ZONE 'Asia/Jerusalem' END;
  NEW.notes := NULLIF(btrim(COALESCE(NEW.notes, '')), '');

  -- البند والنوع: النوع من البند نفسه، وكلاهما فعّال
  SELECT c.name, c.is_bonus, c.is_active INTO v_cat FROM expense_categories c WHERE c.id = NEW.category_id;
  SELECT t.name, t.category_id, t.is_active INTO v_type FROM expense_types t WHERE t.id = NEW.type_id;
  IF v_type.category_id IS DISTINCT FROM NEW.category_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'النوع ليس من أنواع هذا البند.';
  END IF;
  IF NOT v_cat.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'البند «' || v_cat.name || '» موقوف، فلا يُسجَّل عليه مصروف جديد.';
  END IF;
  IF NOT v_type.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'النوع «' || v_type.name || '» موقوف، فلا يُسجَّل عليه مصروف جديد.';
  END IF;

  -- المستفيد: إلزامي لبند المكافآت فقط، ومن الأعضاء النشطين
  IF v_cat.is_bonus THEN
    IF NEW.beneficiary_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.beneficiary_id AND u.is_active) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'اختر المستفيد من فريق العمل.';
    END IF;
  ELSIF NEW.beneficiary_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD032', MESSAGE = 'المستفيد لبند «المكافآت» فقط.';
  END IF;

  -- الحساب بقفل الصف (نفس قفل الحوالات)، حتى لا يتجاوز مصروف وحوالة متزامنان الرصيد
  SELECT ac.currency, ac.opening_date, a.status, p.name || ' – ' || a.name AS title INTO v_acc
  FROM account_currencies ac
  JOIN accounts a ON a.id = ac.account_id
  JOIN providers p ON p.id = a.provider_id
  WHERE ac.id = NEW.account_currency_id
  FOR UPDATE OF ac;
  NEW.currency := v_acc.currency;
  IF v_acc.status <> 'ACTIVE' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD020',
      MESSAGE = 'الحساب «' || v_acc.title || '» غير نشط، فلا تُسجَّل عليه حركة جديدة.';
  END IF;
  IF NEW.expense_date < v_acc.opening_date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD022',
      MESSAGE = 'تاريخ المصروف قبل تاريخ الرصيد الافتتاحي للحساب «' || v_acc.title || '» ('
                || to_char(v_acc.opening_date, 'DD/MM/YYYY') || ').';
  END IF;
  SELECT b.balance INTO v_balance FROM v_account_currency_balances b WHERE b.account_currency_id = NEW.account_currency_id;
  IF NEW.amount > v_balance THEN
    RAISE EXCEPTION USING ERRCODE = 'MD021',
      MESSAGE = 'المبلغ أكبر من رصيد الحساب المتاح ('
                || btrim(to_char(v_balance, '999,999,999,999,990.00')) || ' ' || NEW.currency || ').';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expenses_validate BEFORE INSERT ON expenses
  FOR EACH ROW EXECUTE FUNCTION expenses_validate();

-- لا حذف، والإلغاء بسبب إلزامي، ولا تعديل بعد الحفظ (التحديث الوحيد هو الإلغاء).
SELECT enable_cancel_rules('expenses');
CREATE TRIGGER b_no_edit BEFORE UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION operations_no_edit();

-- ───────────── القيد: المبلغ يخرج من الحساب، والإلغاء يعيده ─────────────
CREATE FUNCTION expenses_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM ledger_clear('EXPENSE', NEW.id);
  IF NEW.cancelled_at IS NULL THEN
    PERFORM ledger_post(NEW.account_currency_id, -NEW.amount, 'EXPENSE', NEW.id, NEW.expense_at, 'مصروف ' || NEW.number);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER expenses_ledger AFTER INSERT OR UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION expenses_ledger();

-- ───────────── «هل عليه حركات؟» تشمل المصاريف حتى الملغاة ─────────────
CREATE OR REPLACE FUNCTION account_currency_has_movements(p_account_currency_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.account_currency_id = p_account_currency_id)
      OR EXISTS (SELECT 1 FROM transfers t
                 WHERE p_account_currency_id IN (t.source_account_currency_id, t.destination_account_currency_id))
      OR EXISTS (SELECT 1 FROM expenses e WHERE e.account_currency_id = p_account_currency_id)
$$;

-- العضو المستفيد من مكافأة مسجّلة لا يُحذف بل يُوقَف (مثل من له حسابات أو أثر في سجل التدقيق).
CREATE OR REPLACE FUNCTION users_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.id = app_current_user_id() THEN
      RAISE EXCEPTION USING ERRCODE = 'MD013', MESSAGE = 'لا يمكن حذف العضو الحالي.';
    END IF;
    IF EXISTS (SELECT 1 FROM accounts a WHERE a.responsible_id = OLD.id)
       OR EXISTS (SELECT 1 FROM audit_logs g WHERE g.user_id = OLD.id)
       OR EXISTS (SELECT 1 FROM expenses e WHERE e.beneficiary_id = OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD013',
        MESSAGE = 'لا يمكن حذف عضو له حسابات أو حركات في النظام. يمكن إيقافه بدلاً من الحذف.';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.is_active AND NOT NEW.is_active AND OLD.id = app_current_user_id() THEN
    RAISE EXCEPTION USING ERRCODE = 'MD013', MESSAGE = 'لا يمكن إيقاف العضو الحالي.';
  END IF;
  RETURN NEW;
END;
$$;

-- ───────────── البدء بالموجود في اللوحة ─────────────
WITH cats AS (
  INSERT INTO expense_categories (name, is_bonus, tone) VALUES
    ('البيت', false, 'navy'),
    ('المصاريف التشغيلية', false, 'teal'),
    ('المكافآت', true, 'amber')
  RETURNING id, name
)
INSERT INTO expense_types (category_id, name)
SELECT c.id, t.name
FROM (VALUES
  (1, 'البيت', 'مصروف البيت'), (2, 'البيت', 'كهرباء'), (3, 'البيت', 'إنترنت'), (4, 'البيت', 'مياه'),
  (5, 'المصاريف التشغيلية', 'اشتراكات'),
  (6, 'المكافآت', 'مكافأة')
) AS t (ord, category, name)
JOIN cats c ON c.name = t.category
ORDER BY t.ord;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER expense_categories_audit AFTER INSERT OR UPDATE OR DELETE ON expense_categories
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER expense_types_audit AFTER INSERT OR UPDATE OR DELETE ON expense_types
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER expenses_audit AFTER INSERT OR UPDATE OR DELETE ON expenses
  FOR EACH ROW EXECUTE FUNCTION audit_row();

GRANT SELECT, INSERT, UPDATE, DELETE ON expense_categories, expense_types TO madinah_app;
-- المصروف: إضافة وإلغاء فقط، لا حذف.
GRANT SELECT, INSERT, UPDATE ON expenses TO madinah_app;
GRANT USAGE, SELECT ON SEQUENCE expense_number_seq TO madinah_app;
