-- 0023: حركات المكاتب في الحوالات (المرحلة 4د-2).
--   transfers.office_id: طرف الحوالة مكتب (اسمه وجواله يُنسخان مع الحركة).
--   office_movements:    أثر الحوالة على رصيد المكتب، برقم الحوالة نفسه:
--     IN  «حوّل لنا مبلغاً»: يُضاف لرصيده الصافي بعد العمولة.
--     OUT «سلّمناه»: يُخصم من رصيده ما سلّمناه له، أو ما سلّمناه عنه من رصيده.
--
-- القواعد (قرارات 01/12 و02/12/2026):
--   • العمولة نسبة المكتب السارية في تاريخ الحوالة، وتُحتسب فقط إذا كان الحساب المستلِم PayPal،
--     من المبلغ المستلَم كله وبعملته. القاعدة هي التي تحسبها، لا التطبيق.
--   • إذا اختلفت عملة الحساب عن عملة المكتب: سعر صرف يُكتب يدوياً ويُحفظ (عملة الحساب لكل 1 من عملة المكتب)،
--     والمبلغ بعملة المكتب = المبلغ ÷ السعر.
--   • رصيد المكتب يمكن أن يصير «عليه»: لا منع.
--   • الحوالة بين مكتبين ممنوعة. المكتب نفسه في الطرفين مسموح: حوّل لنا ونسلّمه، أو يسحب من رصيده.
--   • الإلغاء على الحوالة كلها، ويعكس أثرها على رصيد المكتب.

-- ───────────── طرف الحوالة مكتب ─────────────
ALTER TABLE transfers ADD COLUMN office_id uuid REFERENCES offices (id);
ALTER TABLE transfers ADD CONSTRAINT transfers_office_not_internal CHECK (type <> 'INTERNAL' OR office_id IS NULL);
ALTER TABLE transfers ADD CONSTRAINT transfers_one_party CHECK (num_nonnulls(customer_id, office_id) <= 1);
CREATE INDEX transfers_office_idx ON transfers (office_id) WHERE office_id IS NOT NULL;

CREATE FUNCTION transfers_office() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_office offices%ROWTYPE;
BEGIN
  IF NEW.office_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- قفل مشاركة: لا يُحذف المكتب ولا يُوقَف أثناء تسجيل الحركة
  SELECT * INTO v_office FROM offices o WHERE o.id = NEW.office_id FOR SHARE;
  IF NOT v_office.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028',
      MESSAGE = 'المكتب «' || v_office.name || '» موقوف، فلا تُسجَّل عليه حركة جديدة.';
  END IF;
  -- المكتب نفسه في الطرفين مسموح (حوّل لنا ونسلّمه، أو يسحب من رصيده). مكتبان مختلفان: ممنوع.
  IF EXISTS (SELECT 1 FROM transfers t WHERE t.group_id = NEW.group_id AND t.office_id <> NEW.office_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'الحوالة بين مكتبين غير متاحة حالياً.';
  END IF;
  NEW.party_name  := v_office.name;
  NEW.party_phone := v_office.phone;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transfers_office BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_office();

-- ───────────── حركات المكتب ─────────────
CREATE TYPE office_movement_kind AS ENUM ('IN', 'OUT');

CREATE TABLE office_movements (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  group_id        uuid NOT NULL REFERENCES operation_groups (id),
  office_id       uuid NOT NULL REFERENCES offices (id),
  kind            office_movement_kind NOT NULL,
  -- أثر الحركة على رصيد المكتب، بعملة المكتب (IN يُضاف، OUT يُخصم). تحسبه القاعدة.
  currency        text NOT NULL REFERENCES currencies (code),
  amount          numeric(18,4) NOT NULL CHECK (amount > 0),
  -- وقت العملية نفسه (يُنسخ من operation_groups)
  movement_at     timestamptz NOT NULL DEFAULT now(),
  business_date   date GENERATED ALWAYS AS ((movement_at AT TIME ZONE 'Asia/Jerusalem')::date) STORED,
  -- حركة الحساب المقابلة: المبلغ المستلَم (IN) أو المسلَّم (OUT) بعملة الحساب. تُنسخ من الحوالة.
  source_amount   numeric(18,4) NOT NULL CHECK (source_amount > 0),
  source_currency text NOT NULL REFERENCES currencies (code),
  -- العمولة (IN فقط): النسبة السارية وقتها ومبلغها بعملة الحساب المستلِم. تبقى مع الحوالة ولا تتغير بتغيّر النسبة.
  commission_rate numeric(5,2)  NOT NULL DEFAULT 0 CHECK (commission_rate BETWEEN 0 AND 100),
  commission      numeric(18,4) NOT NULL DEFAULT 0 CHECK (commission >= 0),
  -- سعر الصرف: عملة الحساب لكل 1 من عملة المكتب. فارغ إذا كانت العملة واحدة.
  rate            numeric(18,8) CHECK (rate IS NULL OR rate > 0),
  cancelled_at    timestamptz,
  cancelled_by    uuid REFERENCES users (id),
  cancel_reason   text,
  created_by      uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- في الحوالة الواحدة: إضافة واحدة وخصم واحد على الأكثر
  CONSTRAINT office_movements_one_per_kind UNIQUE (group_id, kind),
  CONSTRAINT office_movements_rate CHECK ((rate IS NULL) = (source_currency = currency)),
  CONSTRAINT office_movements_commission_in CHECK (kind = 'IN' OR (commission = 0 AND commission_rate = 0))
);

CREATE INDEX office_movements_office_idx ON office_movements (office_id, movement_at);

CREATE FUNCTION office_movements_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_group  operation_groups%ROWTYPE;
  v_office offices%ROWTYPE;
  v_in     transfers%ROWTYPE;
  v_out    transfers%ROWTYPE;
  v_day    date;
  v_paypal boolean;
  v_net    numeric(18,4);
BEGIN
  SELECT * INTO v_group FROM operation_groups g WHERE g.id = NEW.group_id;
  IF v_group.kind <> 'TRANSFER' OR v_group.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'حركة المكتب تُسجَّل مع حوالة سارية فقط.';
  END IF;
  NEW.movement_at := v_group.operation_at;
  v_day := (NEW.movement_at AT TIME ZONE 'Asia/Jerusalem')::date;

  SELECT * INTO v_office FROM offices o WHERE o.id = NEW.office_id FOR SHARE;
  IF NOT v_office.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028',
      MESSAGE = 'المكتب «' || v_office.name || '» موقوف، فلا تُسجَّل عليه حركة جديدة.';
  END IF;
  IF v_day < v_office.opening_date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD022',
      MESSAGE = 'تاريخ العملية قبل تاريخ الرصيد الافتتاحي للمكتب «' || v_office.name || '» ('
                || to_char(v_office.opening_date, 'DD/MM/YYYY') || ').';
  END IF;
  NEW.currency := v_office.currency;

  -- مكتب واحد في الحوالة
  IF EXISTS (SELECT 1 FROM office_movements m WHERE m.group_id = NEW.group_id AND m.office_id <> NEW.office_id)
     OR EXISTS (SELECT 1 FROM transfers t WHERE t.group_id = NEW.group_id AND t.office_id <> NEW.office_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'الحوالة بين مكتبين غير متاحة حالياً.';
  END IF;

  SELECT * INTO v_in  FROM transfers t WHERE t.group_id = NEW.group_id AND t.type = 'IN'  ORDER BY t.id LIMIT 1;
  SELECT * INTO v_out FROM transfers t WHERE t.group_id = NEW.group_id AND t.type = 'OUT' ORDER BY t.id LIMIT 1;

  IF NEW.kind = 'IN' THEN
    -- «حوّل لنا مبلغاً»: دخول إلى حسابنا من المكتب نفسه
    IF v_in.id IS NULL OR v_in.office_id IS DISTINCT FROM NEW.office_id THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'الإضافة لرصيد المكتب تحتاج مبلغاً مستلماً من المكتب نفسه.';
    END IF;
    NEW.source_amount   := v_in.amount;
    NEW.source_currency := v_in.currency;
    -- العمولة فقط إذا كان الحساب المستلِم PayPal، بنسبة المكتب السارية في تاريخ الحوالة
    SELECT p.type = 'PAYPAL' INTO v_paypal
    FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE ac.id = v_in.destination_account_currency_id;
    NEW.commission_rate := CASE WHEN v_paypal THEN office_rate_at(NEW.office_id, v_day) ELSE 0 END;
    NEW.commission      := round(NEW.source_amount * NEW.commission_rate / 100, 2);
    v_net := NEW.source_amount - NEW.commission;
  ELSE
    -- «سلّمناه»: خروج من حسابنا للمكتب نفسه، أو لغيره من مبلغه المحوَّل، أو خصماً من رصيده (بلا استلام)
    IF v_out.id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'الخصم من رصيد المكتب يحتاج مبلغاً مسلَّماً.';
    END IF;
    IF NOT (v_out.office_id IS NOT DISTINCT FROM NEW.office_id
            OR (v_out.office_id IS NULL AND (v_in.id IS NULL OR v_in.office_id IS NOT DISTINCT FROM NEW.office_id))) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'حركة المكتب لا تطابق طرفي الحوالة.';
    END IF;
    NEW.source_amount   := v_out.amount;
    NEW.source_currency := v_out.currency;
    NEW.commission_rate := 0;
    NEW.commission      := 0;
    v_net := NEW.source_amount;
  END IF;

  -- بعملة المكتب
  IF NEW.source_currency = NEW.currency THEN
    IF NEW.rate IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'لا سعر صرف عندما تكون عملة الحساب هي عملة المكتب.';
    END IF;
    NEW.amount := v_net;
  ELSE
    IF NEW.rate IS NULL OR NEW.rate <= 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'MD028',
        MESSAGE = 'أدخل سعر الصرف (' || NEW.source_currency || ' لكل 1 ' || NEW.currency || ').';
    END IF;
    NEW.amount := round(v_net / NEW.rate, 2);
  END IF;
  IF NEW.amount IS NULL OR NEW.amount <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'المبلغ بعملة المكتب يجب أن يكون أكبر من صفر.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER office_movements_validate BEFORE INSERT ON office_movements
  FOR EACH ROW EXECUTE FUNCTION office_movements_validate();

SELECT enable_cancel_rules('office_movements');
CREATE TRIGGER b_no_edit BEFORE UPDATE ON office_movements
  FOR EACH ROW EXECUTE FUNCTION operations_no_edit();
CREATE TRIGGER c_cancel_with_group BEFORE UPDATE ON office_movements
  FOR EACH ROW EXECUTE FUNCTION transfers_cancel_with_group();

-- الحوالة التي طرفها مكتب لا تُحفظ بلا أثرها على رصيده.
CREATE FUNCTION transfers_office_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM office_movements m
                 WHERE m.group_id = NEW.group_id AND m.office_id = NEW.office_id AND m.kind::text = NEW.type::text) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'الحوالة ناقصة: لا يوجد أثرها على رصيد المكتب.';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER transfers_office_complete AFTER INSERT ON transfers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.office_id IS NOT NULL) EXECUTE FUNCTION transfers_office_complete();

-- القيود: IN +المبلغ لرصيد المكتب (له)، و OUT −المبلغ. الإلغاء يحذف القيد فينعكس الأثر، ويبقى الصف في السجل.
CREATE FUNCTION office_movements_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
BEGIN
  PERFORM ledger_clear('OFFICE_MOVEMENT', NEW.id);
  IF NEW.cancelled_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT g.number INTO v_number FROM operation_groups g WHERE g.id = NEW.group_id;
  IF NEW.kind = 'IN' THEN
    PERFORM ledger_post_office(NEW.office_id, NEW.amount, 'OFFICE_MOVEMENT', NEW.id, NEW.movement_at,
                               'حوالة واردة من المكتب ' || v_number);
  ELSE
    PERFORM ledger_post_office(NEW.office_id, -NEW.amount, 'OFFICE_MOVEMENT', NEW.id, NEW.movement_at,
                               'حوالة صادرة للمكتب ' || v_number);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER office_movements_ledger AFTER INSERT OR UPDATE ON office_movements
  FOR EACH ROW EXECUTE FUNCTION office_movements_ledger();

-- ───────────── «هل على المكتب حركات؟» تشمل حركات الحوالات، حتى الملغاة ─────────────
CREATE OR REPLACE FUNCTION office_has_movements(p_office_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM office_movements m WHERE m.office_id = p_office_id)
      OR EXISTS (SELECT 1 FROM transfers t WHERE t.office_id = p_office_id)
      OR EXISTS (SELECT 1 FROM ledger_entries l WHERE l.office_id = p_office_id)
$$;

-- ───────────── الإلغاء على العملية كلها: يشمل حركات المكتب ─────────────
CREATE OR REPLACE FUNCTION operation_groups_cascade_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_before jsonb := '{}'::jsonb;
  v_side   record;
  v_debt   record;
  v_after  numeric(18,4);
BEGIN
  IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
    -- الزبون صاحب حركة الدين: قفل صفه كما في التسجيل
    PERFORM 1 FROM customers c
    WHERE c.id IN (SELECT m.customer_id FROM customer_debt_movements m WHERE m.group_id = NEW.id AND m.cancelled_at IS NULL)
    ORDER BY c.id
    FOR UPDATE;

    -- أرصدة حسابات العملية قبل الإلغاء، مع قفل صفوفها
    FOR v_side IN
      SELECT ac.id
      FROM account_currencies ac
      WHERE ac.id IN (
        SELECT unnest(ARRAY[t.source_account_currency_id, t.destination_account_currency_id])
        FROM transfers t WHERE t.group_id = NEW.id AND t.cancelled_at IS NULL
      )
      ORDER BY ac.id
      FOR UPDATE OF ac
    LOOP
      v_before := v_before || jsonb_build_object(
        v_side.id::text,
        (SELECT b.balance FROM v_account_currency_balances b WHERE b.account_currency_id = v_side.id));
    END LOOP;

    UPDATE transfers t
    SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
    WHERE t.group_id = NEW.id AND t.cancelled_at IS NULL;

    -- حركات المكتب: يُعكس أثرها على رصيده (رصيد المكتب يمكن أن يصير «عليه»، فلا فحص هنا)
    UPDATE office_movements m
    SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
    WHERE m.group_id = NEW.id AND m.cancelled_at IS NULL;

    -- حركات الدين كلها أولاً، ثم الفحص بعد اكتمال الإلغاء
    UPDATE customer_debt_movements m
    SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
    WHERE m.group_id = NEW.id AND m.cancelled_at IS NULL;

    FOR v_debt IN
      SELECT m.customer_id, m.currency, m.kind FROM customer_debt_movements m
      WHERE m.group_id = NEW.id AND m.kind IN ('DEBT', 'UNIFY_IN')
    LOOP
      IF customer_debt_min_running(v_debt.customer_id, v_debt.currency) < 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027',
          MESSAGE = CASE WHEN v_debt.kind = 'DEBT'
            THEN 'لا يمكن إلغاء هذا الدين لأن دفعات لاحقة تعتمد عليه. ألغِ الدفعات أولاً.'
            ELSE 'لا يمكن إلغاء هذا التوحيد لأن دفعات لاحقة تعتمد عليه. ألغِ الدفعات أولاً.' END;
      END IF;
    END LOOP;

    -- بعد عكس أثر كل الحركات: لا حساب نزل رصيده بالإلغاء إلى ما تحت الصفر
    FOR v_side IN
      SELECT ac.id, ac.currency, p.name || ' – ' || a.name AS title
      FROM account_currencies ac
      JOIN accounts a ON a.id = ac.account_id
      JOIN providers p ON p.id = a.provider_id
      WHERE v_before ? ac.id::text
      ORDER BY ac.id
    LOOP
      SELECT b.balance INTO v_after FROM v_account_currency_balances b WHERE b.account_currency_id = v_side.id;
      IF v_after < 0 AND v_after < (v_before ->> v_side.id::text)::numeric THEN
        RAISE EXCEPTION USING ERRCODE = 'MD023',
          MESSAGE = 'لا يمكن إلغاء هذه العملية لأنها تجعل رصيد «' || v_side.title || '» سالباً (−'
                    || btrim(to_char(abs(v_after), '999,999,999,999,990.00')) || ' ' || v_side.currency
                    || '). سجّل أولاً الحركة الناقصة أو الحوالة الصحيحة، أو ألغِ العمليات التي خرجت من هذا الرصيد.';
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER office_movements_audit AFTER INSERT OR UPDATE OR DELETE ON office_movements
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- التطبيق يضيف فقط. الإلغاء من العملية نفسها (operation_groups)، ولا DELETE.
GRANT SELECT, INSERT ON office_movements TO madinah_app;
