-- 0016: الزبائن (المرحلة 4أ).
--   customers:               بيانات الزبون. الذمم لا تُخزَّن هنا، بل تُحسب.
--   customer_opening_debts:  «دين افتتاحي» لكل عملة مع تاريخه (قرار 01/12/2026): ديون ما قبل النظام.
--                            بنفس أسلوب الرصيد الافتتاحي للحساب: يُقفل بعد أول حركة دين على العملة.
--   transfers.customer_id:   ربط طرف الحوالة بزبون مسجّل. الاسم والجوال يُنسخان مع الحركة كما كانا وقتها.
-- الدين من الحوالة وسداده وكشف الزبون تُضاف في 4ب.

-- ───────────── الزبون ─────────────
CREATE TABLE customers (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  full_name  text NOT NULL CHECK (btrim(full_name) <> ''),
  phone      text NOT NULL CHECK (btrim(phone) <> ''),
  work       text,
  address    text,
  notes      text,
  -- بدل الحذف إذا كانت عليه حركة
  is_active  boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_name_unique UNIQUE (full_name)
);

-- الاسم والجوال بلا فراغات زائدة، والحقول الاختيارية الفارغة تُحفظ NULL.
CREATE FUNCTION customers_normalize() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.full_name := regexp_replace(btrim(NEW.full_name), '\s+', ' ', 'g');
  NEW.phone     := btrim(NEW.phone);
  NEW.work      := NULLIF(btrim(COALESCE(NEW.work, '')), '');
  NEW.address   := NULLIF(btrim(COALESCE(NEW.address, '')), '');
  NEW.notes     := NULLIF(btrim(COALESCE(NEW.notes, '')), '');
  RETURN NEW;
END;
$$;

CREATE TRIGGER customers_normalize BEFORE INSERT OR UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION customers_normalize();
CREATE TRIGGER customers_touch BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── ربط الحوالة بالزبون ─────────────
ALTER TABLE transfers ADD COLUMN customer_id uuid REFERENCES customers (id);
ALTER TABLE transfers ADD CONSTRAINT transfers_customer_not_internal CHECK (type <> 'INTERNAL' OR customer_id IS NULL);
CREATE INDEX transfers_customer_idx ON transfers (customer_id) WHERE customer_id IS NOT NULL;

-- الزبون عليه حركة؟ (تُوسَّع في 4ب لتشمل الديون والتسديدات.)
CREATE FUNCTION customer_has_movements(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM transfers t WHERE t.customer_id = p_customer_id)
$$;

-- على عملة الزبون حركة دين؟ قبل 4ب لا توجد حركات دين، فالدين الافتتاحي مفتوح للتصحيح.
CREATE FUNCTION customer_currency_has_movements(p_customer_id uuid, p_currency text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT false
$$;

-- القاعدة العامة: الزبون يُحذف فقط إذا لم تكن عليه أي حركة، وإلا يُوقَف.
CREATE FUNCTION customers_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF customer_has_movements(OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD024',
      MESSAGE = 'لا يمكن حذف زبون عليه حركات. يمكن إيقافه بدلاً من الحذف.';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER customers_guard BEFORE DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION customers_guard();

-- حركة جديدة على زبون مسجّل: الزبون نشط، واسمه وجواله يُنسخان مع الحركة.
CREATE FUNCTION transfers_customer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  IF NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- قفل مشاركة: لا يُحذف الزبون ولا يُوقَف أثناء تسجيل الحركة
  SELECT * INTO v_customer FROM customers c WHERE c.id = NEW.customer_id FOR SHARE;
  IF NOT v_customer.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD024',
      MESSAGE = 'الزبون «' || v_customer.full_name || '» موقوف، فلا تُسجَّل عليه حركة جديدة.';
  END IF;
  NEW.party_name  := v_customer.full_name;
  NEW.party_phone := v_customer.phone;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transfers_customer BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_customer();

-- ───────────── الدين الافتتاحي ─────────────
-- عملات الدين: الدولار والشيكل والدينار واليورو (دين الجنيه يُسجَّل بالدولار).
CREATE TABLE customer_opening_debts (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  customer_id  uuid NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  currency     text NOT NULL REFERENCES currencies (code),
  amount       numeric(18,4) NOT NULL CHECK (amount > 0),
  opening_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jerusalem')::date),
  created_by   uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_opening_debts_one_per_currency UNIQUE (customer_id, currency),
  CONSTRAINT customer_opening_debts_currency CHECK (currency IN ('USD', 'ILS', 'JOD', 'EUR'))
);

CREATE FUNCTION customer_opening_debts_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND customer_currency_has_movements(OLD.customer_id, OLD.currency) THEN
    -- حذف الزبون نفسه يمنعه customers_guard قبل الوصول إلى هنا
    RAISE EXCEPTION USING ERRCODE = 'MD025',
      MESSAGE = 'الدين الافتتاحي مقفل بعد أول حركة على العملة. التصحيح يكون بحركة تسوية مع سبب.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.customer_id <> OLD.customer_id OR NEW.currency <> OLD.currency) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD025', MESSAGE = 'عملة الدين الافتتاحي لا تتغير. يُحذف ويُضاف من جديد.';
  END IF;
  IF TG_OP = 'INSERT' AND customer_currency_has_movements(NEW.customer_id, NEW.currency) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD025',
      MESSAGE = 'الدين الافتتاحي مقفل بعد أول حركة على العملة. التصحيح يكون بحركة تسوية مع سبب.';
  END IF;
  IF NEW.opening_date > (now() AT TIME ZONE 'Asia/Jerusalem')::date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD025', MESSAGE = 'تاريخ الدين الافتتاحي لا يكون في المستقبل.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER customer_opening_debts_guard BEFORE INSERT OR UPDATE OR DELETE ON customer_opening_debts
  FOR EACH ROW EXECUTE FUNCTION customer_opening_debts_guard();
CREATE TRIGGER customer_opening_debts_touch BEFORE UPDATE ON customer_opening_debts
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── ذمم الزبائن ─────────────
-- دين الزبون بكل عملة. الآن = الدين الافتتاحي فقط، وفي 4ب يُضاف إليه مجموع قيود الديون والتسديدات.
CREATE VIEW v_customer_balances AS
SELECT d.customer_id, d.currency, d.amount AS balance, d.opening_date AS oldest_date
FROM customer_opening_debts d;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER customers_audit AFTER INSERT OR UPDATE OR DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER customer_opening_debts_audit AFTER INSERT OR UPDATE OR DELETE ON customer_opening_debts
  FOR EACH ROW EXECUTE FUNCTION audit_row();

GRANT SELECT, INSERT, UPDATE, DELETE ON customers TO madinah_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON customer_opening_debts TO madinah_app;
GRANT SELECT ON v_customer_balances TO madinah_app;
