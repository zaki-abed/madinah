-- 0021: المكاتب (المرحلة 4د-1، لوحة Office.dc.html).
--   offices:                  بيانات المكتب، وعملة حسابه (لا تتغير)، ورصيده الافتتاحي بتاريخه.
--   office_commission_rates:  نسبة العمولة بتاريخ سريان وسجل. تغييرها لا يمس الحوالات السابقة.
--   ledger_entries.office_id: قيود المكتب في دفتر القيود. موجب = له (مستحق للمكتب)، سالب = عليه (مستحق لنا).
-- رصيد المكتب = الرصيد الافتتاحي + مجموع قيوده. حركات المكتب في الحوالة تُضاف في 4د-2.

-- ───────────── المكتب ─────────────
CREATE TABLE offices (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  name            text NOT NULL CHECK (btrim(name) <> ''),
  phone           text,
  -- عملة حساب المكتب: كشفه كله بها، ولا تتغير بعد الإنشاء
  currency        text NOT NULL REFERENCES currencies (code),
  -- الرصيد الافتتاحي: موجب = له، سالب = عليه. يُقفل مع تاريخه بعد أول حركة (مثل الزبون والحساب).
  opening_balance numeric(18,4) NOT NULL DEFAULT 0,
  opening_date    date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jerusalem')::date),
  -- بدل الحذف إذا كانت عليه حركة: الموقوف لا يظهر في قوائم المكاتب عند تسجيل الحوالات
  is_active       boolean NOT NULL DEFAULT true,
  created_by      uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT offices_name_unique UNIQUE (name),
  CONSTRAINT offices_currency CHECK (currency IN ('USD', 'USDT', 'ILS', 'EUR'))
);

CREATE FUNCTION offices_normalize() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.name  := regexp_replace(btrim(NEW.name), '\s+', ' ', 'g');
  NEW.phone := NULLIF(btrim(COALESCE(NEW.phone, '')), '');
  RETURN NEW;
END;
$$;

CREATE TRIGGER offices_normalize BEFORE INSERT OR UPDATE ON offices
  FOR EACH ROW EXECUTE FUNCTION offices_normalize();
CREATE TRIGGER offices_touch BEFORE UPDATE ON offices
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ───────────── دفتر القيود: القيد على حساب أو زبون أو مكتب، واحد فقط ─────────────
ALTER TABLE ledger_entries ADD COLUMN office_id uuid REFERENCES offices (id);
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_one_owner;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_one_owner
  CHECK (num_nonnulls(account_currency_id, customer_id, office_id) = 1);
CREATE INDEX ledger_entries_office_idx ON ledger_entries (office_id, entry_at) WHERE office_id IS NOT NULL;

CREATE OR REPLACE FUNCTION ledger_entries_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD005',
      MESSAGE = 'لا يمكن تفريغ دفتر القيود.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD005',
      MESSAGE = 'القيد لا يُعدَّل. أي تغيير يكون عبر الحركة المالية نفسها.';
  END IF;
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION USING ERRCODE = 'MD005',
      MESSAGE = 'لا كتابة مباشرة على دفتر القيود. القيود تولّدها الحركات المالية فقط.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.account_currency_id IS NOT NULL
     AND NEW.currency <> (SELECT ac.currency FROM account_currencies ac WHERE ac.id = NEW.account_currency_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD007',
      MESSAGE = 'عملة القيد لا تطابق عملة الحساب.';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NEW.currency NOT IN ('USD', 'ILS', 'JOD', 'EUR') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD007',
      MESSAGE = 'عملات الدين: الدولار والشيكل والدينار واليورو فقط.';
  END IF;
  IF NEW.office_id IS NOT NULL
     AND NEW.currency <> (SELECT o.currency FROM offices o WHERE o.id = NEW.office_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD007',
      MESSAGE = 'عملة القيد لا تطابق عملة حساب المكتب.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ledger_post_office(
  p_office_id   uuid,
  p_amount      numeric,
  p_source_type ledger_source,
  p_source_id   uuid,
  p_entry_at    timestamptz,
  p_description text DEFAULT NULL
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  INSERT INTO ledger_entries (entry_at, currency, office_id, amount, source_type, source_id, description)
  SELECT p_entry_at, o.currency, o.id, p_amount, p_source_type, p_source_id, p_description
  FROM offices o
  WHERE o.id = p_office_id
$$;

REVOKE ALL ON FUNCTION ledger_post_office(uuid, numeric, ledger_source, uuid, timestamptz, text) FROM PUBLIC;

-- المكتب عليه حركة؟ (يُعاد تعريفها في 4د-2 لتشمل حركات الحوالات، حتى الملغاة.)
CREATE FUNCTION office_has_movements(p_office_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.office_id = p_office_id)
$$;

-- القواعد: العملة لا تتغير، الرصيد الافتتاحي وتاريخه يُقفلان بعد أول حركة، والحذف لمكتب بلا حركات فقط.
CREATE FUNCTION offices_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF office_has_movements(OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028',
        MESSAGE = 'لا يمكن حذف مكتب عليه حركات. يمكن إيقافه بدلاً من الحذف.';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.currency <> OLD.currency THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028',
        MESSAGE = 'عملة حساب المكتب لا تتغير بعد إنشائه، لأن كشف الحساب مسجّل بها.';
    END IF;
    IF (NEW.opening_balance <> OLD.opening_balance OR NEW.opening_date <> OLD.opening_date)
       AND office_has_movements(OLD.id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028',
        MESSAGE = 'الرصيد الافتتاحي مقفل بعد أول حركة على المكتب. التصحيح يكون بحركة تسوية مع سبب.';
    END IF;
  END IF;
  IF NEW.opening_date > (now() AT TIME ZONE 'Asia/Jerusalem')::date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'تاريخ الرصيد الافتتاحي لا يكون في المستقبل.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER offices_guard BEFORE INSERT OR UPDATE OR DELETE ON offices
  FOR EACH ROW EXECUTE FUNCTION offices_guard();

-- ───────────── نسبة العمولة ─────────────
-- نسبة ثابتة لكل مكتب. كل تغيير صف جديد بتاريخ سريان، والسجل لا يُعدَّل ولا يُحذف.
CREATE TABLE office_commission_rates (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  office_id      uuid NOT NULL REFERENCES offices (id) ON DELETE CASCADE,
  rate           numeric(5,2) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  effective_from date NOT NULL,
  created_by     uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT office_commission_rates_one_per_day UNIQUE (office_id, effective_from)
);

CREATE FUNCTION office_commission_rates_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_last  date;
  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028',
      MESSAGE = 'سجل نسبة العمولة لا يُعدَّل. التغيير يكون بنسبة جديدة بتاريخ سريان.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- يُحذف السجل مع حذف المكتب نفسه فقط (مكتب بلا حركات)
    IF EXISTS (SELECT 1 FROM offices o WHERE o.id = OLD.office_id) AND pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'سجل نسبة العمولة لا يُحذف.';
    END IF;
    RETURN OLD;
  END IF;
  SELECT max(r.effective_from) INTO v_last FROM office_commission_rates r WHERE r.office_id = NEW.office_id;
  IF v_last IS NOT NULL THEN
    -- النسبة الأولى تُسجَّل مع إنشاء المكتب. ما بعدها: من اليوم أو بعده، وبعد آخر تاريخ سريان.
    IF NEW.effective_from < v_today THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'تاريخ السريان يكون اليوم أو بعده.';
    END IF;
    IF NEW.effective_from <= v_last THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028',
        MESSAGE = 'تاريخ السريان يجب أن يكون بعد ' || to_char(v_last, 'DD/MM/YYYY') || '.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER office_commission_rates_guard BEFORE INSERT OR UPDATE OR DELETE ON office_commission_rates
  FOR EACH ROW EXECUTE FUNCTION office_commission_rates_guard();

-- نسبة المكتب السارية في تاريخ. قبل أول تاريخ سريان تُستعمل النسبة الأولى.
CREATE FUNCTION office_rate_at(p_office_id uuid, p_day date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT r.rate FROM office_commission_rates r
     WHERE r.office_id = p_office_id AND r.effective_from <= p_day
     ORDER BY r.effective_from DESC LIMIT 1),
    (SELECT r.rate FROM office_commission_rates r
     WHERE r.office_id = p_office_id ORDER BY r.effective_from LIMIT 1),
    0)
$$;

-- ───────────── رصيد المكتب ─────────────
CREATE VIEW v_office_balances AS
SELECT o.id AS office_id, o.currency,
       (o.opening_balance + COALESCE(sum(l.amount), 0))::numeric(18,4) AS balance
FROM offices o
LEFT JOIN ledger_entries l ON l.office_id = o.id
GROUP BY o.id;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER offices_audit AFTER INSERT OR UPDATE OR DELETE ON offices
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER office_commission_rates_audit AFTER INSERT OR UPDATE OR DELETE ON office_commission_rates
  FOR EACH ROW EXECUTE FUNCTION audit_row();

GRANT SELECT, INSERT, UPDATE, DELETE ON offices TO madinah_app;
-- النسبة: إضافة فقط
GRANT SELECT, INSERT ON office_commission_rates TO madinah_app;
GRANT SELECT ON v_office_balances TO madinah_app;
