-- 0020: «توحيد الديون بالدولار» من ملف الزبون (المرحلة 4ج، لوحة Customer.dc.html).
-- عملية واحدة برقم UN-0001 فيها:
--   UNIFY_OUT لكل عملة مختارة (ILS · JOD · EUR): −رصيدها كله، مع سعر الصرف (العملة لكل 1 دولار).
--   UNIFY_IN  واحدة بالدولار: +(المجموع المتفق عليه − دين الدولار الحالي).
-- فيصير رصيد العملات المختارة صفراً، ودين الدولار = المجموع المتفق عليه.
-- إلغاء التوحيد يلغي حركاته كلها معاً (الإلغاء على العملية)، ويُرفض إذا اعتمدت عليه دفعات لاحقة.

CREATE SEQUENCE unify_number_seq START 1;

CREATE OR REPLACE FUNCTION operation_groups_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.number := CASE NEW.kind
    WHEN 'TRANSFER' THEN 'TR-' || nextval('transfer_number_seq')
    WHEN 'DEBT_UNIFY' THEN 'UN-' || lpad(nextval('unify_number_seq')::text, 4, '0')
    ELSE 'NT-' || lpad(nextval('internal_number_seq')::text, 4, '0')
  END;
  RETURN NEW;
END;
$$;

-- العملية فيها حركة دين واحدة، إلا التوحيد ففيه حركة لكل عملة.
ALTER TABLE customer_debt_movements DROP CONSTRAINT customer_debt_movements_one_per_group;
CREATE UNIQUE INDEX customer_debt_movements_one_per_group ON customer_debt_movements (group_id)
  WHERE kind IN ('DEBT', 'PAYMENT');
CREATE UNIQUE INDEX customer_debt_movements_unify_once ON customer_debt_movements (group_id, kind, currency)
  WHERE kind IN ('UNIFY_OUT', 'UNIFY_IN');

ALTER TABLE customer_debt_movements DROP CONSTRAINT customer_debt_movements_rate;
ALTER TABLE customer_debt_movements ADD CONSTRAINT customer_debt_movements_rate CHECK (
  (kind <> 'UNIFY_OUT' AND source_amount IS NULL AND source_currency IS NULL AND rate IS NULL)
  OR (kind = 'DEBT' AND source_amount IS NOT NULL AND source_currency = 'EGP' AND rate IS NOT NULL AND currency = 'USD')
  -- التوحيد: السعر إلزامي (العملة لكل 1 دولار)
  OR (kind = 'UNIFY_OUT' AND rate IS NOT NULL AND source_amount IS NULL AND source_currency IS NULL)
);
-- total_amount: «المبلغ الكلي للحوالة» في الدين، و«المجموع المتفق عليه» في التوحيد.
ALTER TABLE customer_debt_movements DROP CONSTRAINT customer_debt_movements_total;
ALTER TABLE customer_debt_movements ADD CONSTRAINT customer_debt_movements_total
  CHECK ((kind IN ('DEBT', 'UNIFY_IN')) = (total_amount IS NOT NULL));
ALTER TABLE customer_debt_movements ADD CONSTRAINT customer_debt_movements_unify_currency CHECK (
  (kind = 'UNIFY_OUT' AND currency IN ('ILS', 'JOD', 'EUR'))
  OR (kind = 'UNIFY_IN' AND currency = 'USD')
  OR kind IN ('DEBT', 'PAYMENT')
);

-- ───────────── التحقق قبل الحفظ ─────────────
-- قواعد الدين والسداد كما في 0018، وأُضيفت قواعد التوحيد.
CREATE OR REPLACE FUNCTION customer_debt_movements_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_group    operation_groups%ROWTYPE;
  v_customer customers%ROWTYPE;
  v_in       transfers%ROWTYPE;
  v_out      transfers%ROWTYPE;
  v_opening  date;
  v_paid     numeric(18,4);
  v_rest     numeric(18,4);
  v_balance  numeric(18,4);
  v_unify    boolean := NEW.kind IN ('UNIFY_OUT', 'UNIFY_IN');
BEGIN
  SELECT * INTO v_group FROM operation_groups g WHERE g.id = NEW.group_id;
  IF v_group.cancelled_at IS NOT NULL OR (v_unify AND v_group.kind <> 'DEBT_UNIFY') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'حركة التوحيد تُسجَّل ضمن عملية توحيد سارية فقط.';
  END IF;
  IF NOT v_unify AND v_group.kind <> 'TRANSFER' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'الدين والسداد يُسجَّلان مع حوالة سارية فقط.';
  END IF;
  NEW.movement_at := v_group.operation_at;

  -- قفل صف الزبون: حركات دينه تُسجَّل واحدة بعد الأخرى، فلا يتجاوز سدادان متزامنان الدين.
  SELECT * INTO v_customer FROM customers c WHERE c.id = NEW.customer_id FOR UPDATE;
  IF NOT v_customer.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD024',
      MESSAGE = 'الزبون «' || v_customer.full_name || '» موقوف، فلا تُسجَّل عليه حركة جديدة.';
  END IF;

  SELECT d.opening_date INTO v_opening FROM customer_opening_debts d
  WHERE d.customer_id = NEW.customer_id AND d.currency = NEW.currency;
  IF v_opening IS NOT NULL AND (NEW.movement_at AT TIME ZONE 'Asia/Jerusalem')::date < v_opening THEN
    RAISE EXCEPTION USING ERRCODE = 'MD022',
      MESSAGE = 'تاريخ العملية قبل تاريخ الدين الافتتاحي للزبون بـ ' || NEW.currency || ' ('
                || to_char(v_opening, 'DD/MM/YYYY') || ').';
  END IF;

  IF v_unify THEN
    -- التوحيد على زبون واحد، ووقته الآن (ليس بتاريخ سابق: يعتمد على الأرصدة الحالية)
    IF EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.group_id = NEW.group_id AND m.customer_id <> NEW.customer_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'التوحيد يكون لزبون واحد.';
    END IF;
    IF EXISTS (SELECT 1 FROM ledger_entries l
               WHERE l.customer_id = NEW.customer_id AND l.currency = NEW.currency AND l.entry_at > NEW.movement_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'لا يُسجَّل التوحيد بتاريخ يسبق حركات دين مسجّلة.';
    END IF;
    SELECT COALESCE((SELECT b.balance FROM v_customer_balances b
                     WHERE b.customer_id = NEW.customer_id AND b.currency = NEW.currency), 0) INTO v_balance;
    IF NEW.kind = 'UNIFY_OUT' THEN
      IF EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.group_id = NEW.group_id AND m.kind = 'UNIFY_IN') THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'عملات التوحيد تُسجَّل قبل دين الدولار.';
      END IF;
      -- يتحول رصيد العملة كله
      IF v_balance <= 0 OR NEW.amount <> v_balance THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027',
          MESSAGE = 'التوحيد يحوّل رصيد دين ' || NEW.currency || ' كله ('
                    || btrim(to_char(v_balance, '999,999,999,999,990.00')) || ').';
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.group_id = NEW.group_id AND m.kind = 'UNIFY_OUT') THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'اختر عملة واحدة على الأقل.';
      END IF;
      -- دين الدولار بعد التوحيد = المجموع المتفق عليه
      IF NEW.total_amount <= v_balance THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027',
          MESSAGE = 'المجموع المتفق عليه يجب أن يكون أكبر من دين الدولار الحالي.';
      END IF;
      IF NEW.amount <> NEW.total_amount - v_balance THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'دين التوحيد = المجموع المتفق عليه − دين الدولار الحالي.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO v_in  FROM transfers t WHERE t.group_id = NEW.group_id AND t.type = 'IN'  ORDER BY t.id LIMIT 1;
  SELECT * INTO v_out FROM transfers t WHERE t.group_id = NEW.group_id AND t.type = 'OUT' ORDER BY t.id LIMIT 1;

  IF NEW.kind = 'PAYMENT' THEN
    -- سداد دين: دخول إلى حسابنا من الزبون نفسه، بنفس عملة الدين ومبلغ السداد، وبلا تسليم.
    IF v_out.id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'سداد الدين لا يكون معه تسليم.';
    END IF;
    IF v_in.id IS NULL OR v_in.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'سداد الدين يحتاج مبلغاً مستلماً من الزبون نفسه.';
    END IF;
    IF v_in.currency <> NEW.currency OR v_in.amount <> NEW.amount THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'التسديد بنفس عملة الدين، وبالمبلغ المستلم نفسه.';
    END IF;
    RETURN NEW;
  END IF;

  -- دين: بعملة ما سلّمناه.
  IF v_out.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'الدين يُسجَّل على حوالة فيها تسليم.';
  END IF;
  IF v_in.id IS NOT NULL THEN
    IF v_in.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027',
        MESSAGE = 'الزبون العابر يدفع كامل المبلغ. لتسجيل دين على شخص، أضفه كزبون أولاً.';
    END IF;
    IF v_in.currency <> v_out.currency THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027',
        MESSAGE = '«استلمنا جزءاً» يكون بعملة ما سلّمناه (' || v_out.currency || ')، والباقي دين بنفس العملة.';
    END IF;
  END IF;
  v_paid := COALESCE(v_in.amount, 0);
  v_rest := NEW.total_amount - v_paid;
  IF v_rest <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027',
      MESSAGE = 'المبلغ المدفوع يساوي الكلي أو أكبر منه. اختر «استلمنا كامل المبلغ».';
  END IF;

  IF v_out.currency = 'EGP' THEN
    -- الجنيه يُسجَّل ديناً بالدولار بسعر الصرف
    IF NEW.rate IS NULL OR NEW.source_currency IS DISTINCT FROM 'EGP' OR NEW.currency <> 'USD' THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'الدين بالجنيه يُسجَّل بالدولار بسعر صرف.';
    END IF;
    IF NEW.source_amount <> v_rest OR NEW.amount <> round(v_rest / NEW.rate, 2) THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'مبلغ الدين لا يطابق الباقي بسعر الصرف.';
    END IF;
  ELSIF v_out.currency NOT IN ('USD', 'ILS', 'JOD', 'EUR') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027',
      MESSAGE = 'لا يُسجَّل دين بعملة ' || v_out.currency || '. عملات الدين: USD · ILS · JOD · EUR، والجنيه يُسجَّل بالدولار.';
  ELSE
    IF NEW.rate IS NOT NULL OR NEW.currency <> v_out.currency THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027',
        MESSAGE = 'الدين بعملة ما سلّمناه (' || v_out.currency || ').';
    END IF;
    IF NEW.amount <> v_rest THEN
      RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'مبلغ الدين = المبلغ الكلي − ما دفعه الزبون.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- عند نهاية الـ transaction: عملية التوحيد فيها دين الدولار (UNIFY_IN)، فلا يُصفَّر رصيد عملة بلا مقابل.
CREATE FUNCTION customer_debt_unify_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.group_id = NEW.group_id AND m.kind = 'UNIFY_IN') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027', MESSAGE = 'التوحيد ناقص: لا يوجد دين الدولار المقابل.';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER customer_debt_unify_complete AFTER INSERT ON customer_debt_movements
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.kind = 'UNIFY_OUT') EXECUTE FUNCTION customer_debt_unify_complete();

-- ───────────── القيود ─────────────
CREATE OR REPLACE FUNCTION customer_debt_movements_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_source ledger_source := CASE NEW.kind WHEN 'DEBT' THEN 'DEBT' WHEN 'PAYMENT' THEN 'DEBT_PAYMENT' ELSE 'DEBT_UNIFY' END;
  v_min    numeric(18,4);
  v_now    numeric(18,4);
BEGIN
  PERFORM ledger_clear(v_source, NEW.id);
  IF NEW.cancelled_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT g.number INTO v_number FROM operation_groups g WHERE g.id = NEW.group_id;

  IF NEW.kind = 'DEBT' THEN
    PERFORM ledger_post_customer(NEW.customer_id, NEW.currency, NEW.amount, v_source, NEW.id, NEW.movement_at,
                                 'دين من الحوالة ' || v_number);
    RETURN NULL;
  ELSIF NEW.kind = 'UNIFY_OUT' THEN
    PERFORM ledger_post_customer(NEW.customer_id, NEW.currency, -NEW.amount, v_source, NEW.id, NEW.movement_at,
                                 'توحيد بالدولار ' || v_number || ' · تحويل الرصيد');
    RETURN NULL;
  ELSIF NEW.kind = 'UNIFY_IN' THEN
    PERFORM ledger_post_customer(NEW.customer_id, NEW.currency, NEW.amount, v_source, NEW.id, NEW.movement_at,
                                 'توحيد بالدولار ' || v_number || ' · دين بالدولار');
    RETURN NULL;
  END IF;

  -- السداد لا يتجاوز الدين: لا الآن، ولا في تاريخ السداد إن كان سابقاً.
  SELECT COALESCE((SELECT b.balance FROM v_customer_balances b
                   WHERE b.customer_id = NEW.customer_id AND b.currency = NEW.currency), 0) INTO v_now;
  IF NEW.amount > v_now THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027',
      MESSAGE = CASE WHEN v_now <= 0 THEN 'لا يوجد على الزبون دين بـ ' || NEW.currency || '.'
                     ELSE 'المبلغ أكبر من الدين (' || btrim(to_char(v_now, '999,999,999,999,990.00')) || ' ' || NEW.currency || ').' END;
  END IF;
  PERFORM ledger_post_customer(NEW.customer_id, NEW.currency, -NEW.amount, v_source, NEW.id, NEW.movement_at,
                               'سداد دين ' || v_number);
  v_min := customer_debt_min_running(NEW.customer_id, NEW.currency);
  IF v_min < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027',
      MESSAGE = 'المبلغ أكبر من دين الزبون في تاريخ السداد. الدين الذي يغطيه سُجّل بتاريخ لاحق.';
  END IF;
  RETURN NULL;
END;
$$;

-- ───────────── الإلغاء ─────────────
-- كما في 0018، وأُضيف: إلغاء توحيد اعتمدت على دينه بالدولار دفعات لاحقة ممنوع.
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

-- عملية التوحيد بلا حركات على الحسابات: لا مال يدخل ولا يخرج.
CREATE FUNCTION transfers_not_in_unify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT g.kind = 'DEBT_UNIFY' FROM operation_groups g WHERE g.id = NEW.group_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD020', MESSAGE = 'نوع الحركة لا يطابق نوع العملية.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER a_not_in_unify BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_not_in_unify();

GRANT SELECT ON SEQUENCE unify_number_seq TO madinah_app;
