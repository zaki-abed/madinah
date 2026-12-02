-- 0018: ديون الزبائن وسدادها (المرحلة 4ب).
--   customer_debt_movements: «دين» من الحوالة و«سداد دين»، مربوطة برقم العملية نفسه (TR-…).
--   القيود على الزبون في دفتر القيود (موجب = عليه)، ودين الزبون = الدين الافتتاحي + مجموع قيوده.
--
-- قرار 02/12/2026 (عملة الدين):
--   • الدين بعملة ما سلّمناه. «استلمنا جزءاً» بنفس عملة ما سلّمناه، والباقي دين بنفس العملة.
--   • السداد بنفس عملة الدين فقط.
--   • الاستثناء: ما سلّمناه بالجنيه يُسجَّل ديناً بالدولار بسعر صرف محفوظ.
--   • عملات الدين: USD · ILS · JOD · EUR.

-- ───────────── دفتر القيود: القيد على حساب أو على زبون، ليس الاثنين ─────────────
ALTER TABLE ledger_entries ALTER COLUMN account_currency_id DROP NOT NULL;
ALTER TABLE ledger_entries ADD COLUMN customer_id uuid REFERENCES customers (id);
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_one_owner
  CHECK ((account_currency_id IS NULL) <> (customer_id IS NULL));
CREATE INDEX ledger_entries_customer_idx ON ledger_entries (customer_id, currency, entry_at)
  WHERE customer_id IS NOT NULL;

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
  RETURN NEW;
END;
$$;

CREATE FUNCTION ledger_post_customer(
  p_customer_id uuid,
  p_currency    text,
  p_amount      numeric,
  p_source_type ledger_source,
  p_source_id   uuid,
  p_entry_at    timestamptz,
  p_description text DEFAULT NULL
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  INSERT INTO ledger_entries (entry_at, currency, customer_id, amount, source_type, source_id, description)
  VALUES (p_entry_at, p_currency, p_customer_id, p_amount, p_source_type, p_source_id, p_description)
$$;

REVOKE ALL ON FUNCTION ledger_post_customer(uuid, text, numeric, ledger_source, uuid, timestamptz, text) FROM PUBLIC;

-- ───────────── حركات الدين ─────────────
CREATE TYPE customer_debt_kind AS ENUM ('DEBT', 'PAYMENT');

CREATE TABLE customer_debt_movements (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  group_id        uuid NOT NULL REFERENCES operation_groups (id),
  customer_id     uuid NOT NULL REFERENCES customers (id),
  kind            customer_debt_kind NOT NULL,
  currency        text NOT NULL REFERENCES currencies (code),
  amount          numeric(18,4) NOT NULL CHECK (amount > 0),
  -- وقت العملية نفسه (يُنسخ من operation_groups)
  movement_at     timestamptz NOT NULL DEFAULT now(),
  business_date   date GENERATED ALWAYS AS ((movement_at AT TIME ZONE 'Asia/Jerusalem')::date) STORED,
  -- «المبلغ الكلي للحوالة»: ما يجب أن يدفعه الزبون، بعملة ما سلّمناه. للدين فقط.
  total_amount    numeric(18,4) CHECK (total_amount IS NULL OR total_amount > 0),
  -- دين الجنيه: الباقي بالجنيه وسعر الصرف (جنيه لكل 1 دولار). المبلغ المسجَّل = الباقي ÷ السعر.
  source_amount   numeric(18,4) CHECK (source_amount IS NULL OR source_amount > 0),
  source_currency text REFERENCES currencies (code),
  rate            numeric(18,8) CHECK (rate IS NULL OR rate > 0),
  cancelled_at    timestamptz,
  cancelled_by    uuid REFERENCES users (id),
  cancel_reason   text,
  created_by      uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- العملية الواحدة فيها حركة دين واحدة على الأكثر
  CONSTRAINT customer_debt_movements_one_per_group UNIQUE (group_id),
  CONSTRAINT customer_debt_movements_currency CHECK (currency IN ('USD', 'ILS', 'JOD', 'EUR')),
  CONSTRAINT customer_debt_movements_rate CHECK (
    (source_amount IS NULL AND source_currency IS NULL AND rate IS NULL)
    OR (kind = 'DEBT' AND source_amount IS NOT NULL AND source_currency = 'EGP' AND rate IS NOT NULL AND currency = 'USD')
  ),
  CONSTRAINT customer_debt_movements_total CHECK ((kind = 'DEBT') = (total_amount IS NOT NULL))
);

CREATE INDEX customer_debt_movements_customer_idx ON customer_debt_movements (customer_id, currency, movement_at);

-- أدنى رصيد جارٍ لدين الزبون بعملة، بترتيب التاريخ. سالب = سداد يسبق ديناً يغطيه.
CREATE FUNCTION customer_debt_min_running(p_customer_id uuid, p_currency text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(min(x.run), 0)
  FROM (
    SELECT COALESCE((SELECT d.amount FROM customer_opening_debts d
                     WHERE d.customer_id = p_customer_id AND d.currency = p_currency), 0)
           + sum(l.amount) OVER (ORDER BY l.entry_at, l.id) AS run
    FROM ledger_entries l
    WHERE l.customer_id = p_customer_id AND l.currency = p_currency
  ) x
$$;

-- التحقق قبل الحفظ.
CREATE FUNCTION customer_debt_movements_validate() RETURNS trigger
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
BEGIN
  SELECT * INTO v_group FROM operation_groups g WHERE g.id = NEW.group_id;
  IF v_group.kind <> 'TRANSFER' OR v_group.cancelled_at IS NOT NULL THEN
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

CREATE TRIGGER customer_debt_movements_validate BEFORE INSERT ON customer_debt_movements
  FOR EACH ROW EXECUTE FUNCTION customer_debt_movements_validate();

SELECT enable_cancel_rules('customer_debt_movements');
CREATE TRIGGER b_no_edit BEFORE UPDATE ON customer_debt_movements
  FOR EACH ROW EXECUTE FUNCTION operations_no_edit();
CREATE TRIGGER c_cancel_with_group BEFORE UPDATE ON customer_debt_movements
  FOR EACH ROW EXECUTE FUNCTION transfers_cancel_with_group();

-- القيود: الدين +المبلغ على الزبون، والسداد −المبلغ. (دخول السداد إلى الحساب قيده من حركة الحوالة.)
-- الإلغاء يحذف القيد فينعكس الأثر، ويبقى الصف في السجل.
CREATE FUNCTION customer_debt_movements_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_source ledger_source := CASE NEW.kind WHEN 'DEBT' THEN 'DEBT' ELSE 'DEBT_PAYMENT' END;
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

CREATE TRIGGER customer_debt_movements_ledger AFTER INSERT OR UPDATE ON customer_debt_movements
  FOR EACH ROW EXECUTE FUNCTION customer_debt_movements_ledger();

-- ───────────── ذمم الزبائن ─────────────
-- الدين بكل عملة = الدين الافتتاحي + مجموع القيود.
-- «أقدم دين»: التسديد يغطي الأقدم أولاً، فأقدم دين هو أول دين لم يُغطَّ كاملاً.
CREATE OR REPLACE VIEW v_customer_balances AS
WITH debits AS (
  SELECT d.customer_id, d.currency, d.amount, d.opening_date AS day, '-infinity'::timestamptz AS at, 0::bigint AS id
  FROM customer_opening_debts d
  UNION ALL
  SELECT l.customer_id, l.currency, l.amount, (l.entry_at AT TIME ZONE 'Asia/Jerusalem')::date, l.entry_at, l.id
  FROM ledger_entries l
  WHERE l.customer_id IS NOT NULL AND l.amount > 0
), credits AS (
  SELECT l.customer_id, l.currency, -sum(l.amount) AS paid
  FROM ledger_entries l
  WHERE l.customer_id IS NOT NULL AND l.amount < 0
  GROUP BY l.customer_id, l.currency
), running AS (
  SELECT d.*, sum(d.amount) OVER (PARTITION BY d.customer_id, d.currency ORDER BY d.at, d.id) AS total
  FROM debits d
)
SELECT r.customer_id, r.currency,
       (max(r.total) - COALESCE(c.paid, 0))::numeric(18,4) AS balance,
       min(r.day) FILTER (WHERE r.total > COALESCE(c.paid, 0)) AS oldest_date
FROM running r
LEFT JOIN credits c ON c.customer_id = r.customer_id AND c.currency = r.currency
GROUP BY r.customer_id, r.currency, c.paid;

-- ───────────── «هل عليه حركات؟» تشمل الدين والسداد، حتى الملغاة ─────────────
CREATE OR REPLACE FUNCTION customer_has_movements(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM transfers t WHERE t.customer_id = p_customer_id)
      OR EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.customer_id = p_customer_id)
$$;

-- أول حركة دين على العملة تقفل الدين الافتتاحي لها (MD025).
CREATE OR REPLACE FUNCTION customer_currency_has_movements(p_customer_id uuid, p_currency text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM customer_debt_movements m
                 WHERE m.customer_id = p_customer_id AND m.currency = p_currency)
$$;

-- ───────────── الإلغاء على العملية كلها ─────────────
-- يلغي حركات الحوالة وحركة الدين معاً. يُرفض إذا جعل رصيد حساب سالباً (MD023)،
-- أو إذا كان إلغاء دين تعتمد عليه دفعات لاحقة (MD027).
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

    FOR v_debt IN
      UPDATE customer_debt_movements m
      SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
      WHERE m.group_id = NEW.id AND m.cancelled_at IS NULL
      RETURNING m.customer_id, m.currency, m.kind
    LOOP
      IF v_debt.kind = 'DEBT' AND customer_debt_min_running(v_debt.customer_id, v_debt.currency) < 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'MD027',
          MESSAGE = 'لا يمكن إلغاء هذا الدين لأن دفعات لاحقة تعتمد عليه. ألغِ الدفعات أولاً.';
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
CREATE TRIGGER customer_debt_movements_audit AFTER INSERT OR UPDATE OR DELETE ON customer_debt_movements
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- التطبيق يضيف فقط. الإلغاء من العملية نفسها (operation_groups)، ولا DELETE.
GRANT SELECT, INSERT ON customer_debt_movements TO madinah_app;
