-- 0036: الديون القديمة والديون المؤقتة (قرار 27/12/2026، القاعدة 48).
--   • الدين القديم: دين ما قبل النظام، يُسجَّل من نموذج خاص في customer_legacy_debts برقم OD-0001.
--     لا قيود له ولا يمس رصيد أي حساب ولا رأس المال. لا يُعدَّل ولا يُحذف: يُلغى مع سبب إلزامي.
--   • الدين المؤقت: الدين الذي يأتي من الحوالة (كما في 0018)، وقيوده على الزبون في دفتر القيود.
--   • لا دمج: لكل نوع رصيده. السداد يختار النوع (debt_class)، وداخل النوع يغطي الأقدم أولاً.
--   • الدين الافتتاحي (customer_opening_debts) يتحول إلى ديون قديمة ويبقى جدوله للقراءة فقط.
--   • «توحيد الديون بالدولار» للديون المؤقتة فقط، ورأس المال يحسب المؤقتة فقط (v_customer_balances).

-- ───────────── الديون القديمة ─────────────
CREATE SEQUENCE legacy_debt_number_seq START 1;

CREATE TABLE customer_legacy_debts (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  number        text NOT NULL UNIQUE DEFAULT ('OD-' || lpad(nextval('legacy_debt_number_seq')::text, 4, '0')),
  customer_id   uuid NOT NULL REFERENCES customers (id),
  currency      text NOT NULL REFERENCES currencies (code),
  amount        numeric(18,4) NOT NULL CHECK (amount > 0),
  -- متى تداين الزبون (لا يكون في المستقبل)
  debt_date     date NOT NULL,
  note          text CHECK (note IS NULL OR (btrim(note) <> '' AND length(note) <= 300)),
  -- منقول من الدين الافتتاحي (customer_opening_debts) عند تطبيق هذا الملف
  imported      boolean NOT NULL DEFAULT false,
  cancelled_at  timestamptz,
  cancelled_by  uuid REFERENCES users (id),
  cancel_reason text,
  created_by    uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- الجديد بالدولار والشيكل والدينار فقط. اليورو للمنقول من الدين الافتتاحي فقط.
  CONSTRAINT customer_legacy_debts_currency CHECK (currency IN ('USD', 'ILS', 'JOD') OR (imported AND currency = 'EUR'))
);
CREATE INDEX customer_legacy_debts_customer_idx ON customer_legacy_debts (customer_id, currency, debt_date);

-- نقل الديون الافتتاحية كما هي (المبلغ والعملة والتاريخ ومن أدخلها). الجدول الأصلي يبقى.
INSERT INTO customer_legacy_debts (customer_id, currency, amount, debt_date, note, imported, created_by, created_at)
SELECT d.customer_id, d.currency, d.amount, d.opening_date, 'دين افتتاحي قبل النظام', true, d.created_by, d.created_at
FROM customer_opening_debts d
ORDER BY d.opening_date, d.created_at, d.id;

-- الدين الافتتاحي للقراءة فقط: الدين القديم يُسجَّل من صفحة الديون.
CREATE FUNCTION customer_opening_debts_frozen() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'MD035',
    MESSAGE = 'الدين الافتتاحي صار «ديناً قديماً». سجّل الدين القديم من صفحة الديون.';
END;
$$;
CREATE TRIGGER a_frozen BEFORE INSERT OR UPDATE OR DELETE ON customer_opening_debts
  FOR EACH ROW EXECUTE FUNCTION customer_opening_debts_frozen();
REVOKE INSERT, UPDATE, DELETE ON customer_opening_debts FROM madinah_app;

-- التحقق قبل الحفظ (MD035).
CREATE FUNCTION customer_legacy_debts_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  SELECT * INTO v_customer FROM customers c WHERE c.id = NEW.customer_id FOR UPDATE;
  IF v_customer.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD035', MESSAGE = 'اختر زبوناً مسجّلاً.';
  END IF;
  IF NOT v_customer.is_active THEN
    RAISE EXCEPTION USING ERRCODE = 'MD024',
      MESSAGE = 'الزبون «' || v_customer.full_name || '» موقوف، فلا تُسجَّل عليه حركة جديدة.';
  END IF;
  IF NEW.imported THEN
    RAISE EXCEPTION USING ERRCODE = 'MD035', MESSAGE = 'الدين القديم يُسجَّل من نموذج «تسجيل دين قديم».';
  END IF;
  IF NEW.currency NOT IN ('USD', 'ILS', 'JOD') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD035', MESSAGE = 'عملات الدين القديم: الدولار والشيكل والدينار فقط.';
  END IF;
  IF NEW.debt_date > (now() AT TIME ZONE 'Asia/Jerusalem')::date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD035', MESSAGE = 'تاريخ الدين القديم لا يكون في المستقبل.';
  END IF;
  NEW.note := NULLIF(btrim(COALESCE(NEW.note, '')), '');
  RETURN NEW;
END;
$$;

SELECT enable_cancel_rules('customer_legacy_debts');
CREATE TRIGGER b_validate BEFORE INSERT ON customer_legacy_debts
  FOR EACH ROW EXECUTE FUNCTION customer_legacy_debts_validate();

-- لا تعديل بعد الحفظ: الإلغاء مع سبب ثم تسجيل جديد.
CREATE FUNCTION customer_legacy_debts_no_edit() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD035',
      MESSAGE = 'الدين القديم لا يُعدَّل بعد الحفظ. ألغِه مع ذكر السبب ثم سجّله من جديد.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER b_no_edit BEFORE UPDATE ON customer_legacy_debts
  FOR EACH ROW EXECUTE FUNCTION customer_legacy_debts_no_edit();

-- ───────────── نوع الدين في السداد ─────────────
ALTER TABLE customer_debt_movements ADD COLUMN debt_class text NOT NULL DEFAULT 'TEMP';
ALTER TABLE customer_debt_movements ADD CONSTRAINT customer_debt_movements_class
  CHECK (debt_class IN ('TEMP', 'LEGACY') AND (debt_class = 'TEMP' OR kind = 'PAYMENT'));

-- تصنيف السداد المسجّل: كما كان يُحسب وقت تسجيله، الأقدم أولاً. فما دام على الزبون دين افتتاحي
-- (صار ديناً قديماً) بعملة السداد يغطي المبلغ كله، فالسداد على الدين القديم، وإلا فعلى المؤقت.
ALTER TABLE customer_debt_movements DISABLE TRIGGER USER;
DO $$
DECLARE
  v_pay  record;
  v_left numeric(18,4);
BEGIN
  FOR v_pay IN
    SELECT m.id, m.customer_id, m.currency, m.amount, m.business_date
    FROM customer_debt_movements m
    WHERE m.kind = 'PAYMENT' AND m.cancelled_at IS NULL
    ORDER BY m.movement_at, m.id
  LOOP
    SELECT COALESCE((SELECT sum(d.amount) FROM customer_legacy_debts d
                     WHERE d.customer_id = v_pay.customer_id AND d.currency = v_pay.currency
                       AND d.debt_date <= v_pay.business_date), 0)
         - COALESCE((SELECT sum(p.amount) FROM customer_debt_movements p
                     WHERE p.customer_id = v_pay.customer_id AND p.currency = v_pay.currency
                       AND p.kind = 'PAYMENT' AND p.debt_class = 'LEGACY' AND p.cancelled_at IS NULL), 0)
      INTO v_left;
    IF v_left >= v_pay.amount THEN
      UPDATE customer_debt_movements SET debt_class = 'LEGACY' WHERE id = v_pay.id;
    ELSIF v_left > 0 THEN
      RAISE NOTICE 'سداد % يغطي ديناً قديماً جزئياً (الباقي %). صُنّف على الدين المؤقت.', v_pay.id, v_left;
    END IF;
  END LOOP;
END;
$$;
ALTER TABLE customer_debt_movements ENABLE TRIGGER USER;

-- ───────────── الأرصدة: لكل نوع رصيده ─────────────
-- قيود الزبون مع نوع الدين: السداد بنوعه، وكل ما عداه (الدين من الحوالة والتوحيد) مؤقت.
CREATE VIEW v_customer_ledger_classed AS
SELECT l.id, l.customer_id, l.currency, l.amount, l.entry_at, l.source_type, l.source_id,
       CASE WHEN l.source_type = 'DEBT_PAYMENT' THEN COALESCE(m.debt_class, 'TEMP') ELSE 'TEMP' END AS debt_class
FROM ledger_entries l
LEFT JOIN customer_debt_movements m ON l.source_type = 'DEBT_PAYMENT' AND m.id = l.source_id
WHERE l.customer_id IS NOT NULL;

-- الدين المؤقت بكل عملة (يحل محل «الافتتاحي + القيود»). «أقدم دين»: أول دين لم يُغطَّ كاملاً.
CREATE OR REPLACE VIEW v_customer_balances AS
WITH debits AS (
  SELECT l.customer_id, l.currency, l.amount, (l.entry_at AT TIME ZONE 'Asia/Jerusalem')::date AS day, l.entry_at AS at, l.id
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'TEMP' AND l.amount > 0
), credits AS (
  SELECT l.customer_id, l.currency, -sum(l.amount) AS paid
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'TEMP' AND l.amount < 0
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

-- كل دين مؤقت بما بقي منه: السداد يغطي الأقدم أولاً.
CREATE VIEW v_customer_temp_debts AS
WITH debits AS (
  SELECT l.customer_id, l.currency, l.amount, l.entry_at, l.id AS entry_id, l.source_id AS movement_id
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'TEMP' AND l.amount > 0
), credits AS (
  SELECT l.customer_id, l.currency, -sum(l.amount) AS paid
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'TEMP' AND l.amount < 0
  GROUP BY l.customer_id, l.currency
), running AS (
  SELECT d.*, sum(d.amount) OVER (PARTITION BY d.customer_id, d.currency ORDER BY d.entry_at, d.entry_id) AS total
  FROM debits d
)
SELECT r.movement_id, m.group_id, m.kind, r.customer_id, r.currency,
       r.amount::numeric(18,4) AS amount,
       LEAST(r.amount, GREATEST(0, r.total - COALESCE(c.paid, 0)))::numeric(18,4) AS remaining,
       (r.entry_at AT TIME ZONE 'Asia/Jerusalem')::date AS debt_date, r.entry_at
FROM running r
JOIN customer_debt_movements m ON m.id = r.movement_id
LEFT JOIN credits c ON c.customer_id = r.customer_id AND c.currency = r.currency;

-- كل دين قديم بما بقي منه: سداد الدين القديم يغطي الأقدم أولاً داخل العملة نفسها.
CREATE VIEW v_customer_legacy_debts AS
WITH paid AS (
  SELECT l.customer_id, l.currency, -sum(l.amount) AS paid
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'LEGACY'
  GROUP BY l.customer_id, l.currency
), last_pay AS (
  SELECT DISTINCT ON (l.customer_id, l.currency) l.customer_id, l.currency,
         (l.entry_at AT TIME ZONE 'Asia/Jerusalem')::date AS day, -l.amount AS amount
  FROM v_customer_ledger_classed l
  WHERE l.debt_class = 'LEGACY'
  ORDER BY l.customer_id, l.currency, l.entry_at DESC, l.id DESC
), active AS (
  SELECT d.id, sum(d.amount) OVER (PARTITION BY d.customer_id, d.currency ORDER BY d.debt_date, d.created_at, d.id) AS total
  FROM customer_legacy_debts d
  WHERE d.cancelled_at IS NULL
)
SELECT d.id, d.number, d.customer_id, d.currency, d.amount, d.debt_date, d.note, d.imported, d.created_at,
       d.cancelled_at, d.cancel_reason,
       (CASE WHEN d.cancelled_at IS NULL THEN LEAST(d.amount, GREATEST(0, a.total - COALESCE(p.paid, 0))) ELSE 0 END)::numeric(18,4) AS remaining,
       lp.day AS last_payment_date, lp.amount::numeric(18,4) AS last_payment_amount
FROM customer_legacy_debts d
LEFT JOIN active a ON a.id = d.id
LEFT JOIN paid p ON p.customer_id = d.customer_id AND p.currency = d.currency
LEFT JOIN last_pay lp ON lp.customer_id = d.customer_id AND lp.currency = d.currency;

-- الدين القديم بكل عملة.
CREATE VIEW v_customer_legacy_balances AS
SELECT d.customer_id, d.currency, sum(d.remaining)::numeric(18,4) AS balance,
       min(d.debt_date) FILTER (WHERE d.remaining > 0) AS oldest_date
FROM v_customer_legacy_debts d
WHERE d.cancelled_at IS NULL
GROUP BY d.customer_id, d.currency;

-- أدنى رصيد جارٍ للدين المؤقت بعملة، بترتيب التاريخ. سالب = سداد يسبق ديناً يغطيه.
CREATE OR REPLACE FUNCTION customer_debt_min_running(p_customer_id uuid, p_currency text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(min(x.run), 0)
  FROM (
    SELECT sum(l.amount) OVER (ORDER BY l.entry_at, l.id) AS run
    FROM v_customer_ledger_classed l
    WHERE l.customer_id = p_customer_id AND l.currency = p_currency AND l.debt_class = 'TEMP'
  ) x
$$;

-- أدنى رصيد جارٍ للدين القديم بعملة: الدين في أول يومه، ثم السداد بوقته.
CREATE FUNCTION customer_legacy_min_running(p_customer_id uuid, p_currency text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(min(x.run), 0)
  FROM (
    SELECT sum(e.amount) OVER (ORDER BY e.at, e.ord, e.key) AS run
    FROM (
      SELECT d.amount, (d.debt_date::timestamp AT TIME ZONE 'Asia/Jerusalem') AS at, 0 AS ord, d.id::text AS key
      FROM customer_legacy_debts d
      WHERE d.customer_id = p_customer_id AND d.currency = p_currency AND d.cancelled_at IS NULL
      UNION ALL
      SELECT l.amount, l.entry_at, 1, l.id::text
      FROM v_customer_ledger_classed l
      WHERE l.customer_id = p_customer_id AND l.currency = p_currency AND l.debt_class = 'LEGACY'
    ) e
  ) x
$$;

-- إلغاء دين قديم سُجّلت عليه دفعات ممنوع حتى تُلغى الدفعات أولاً.
CREATE FUNCTION customer_legacy_debts_after_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
    PERFORM 1 FROM customers c WHERE c.id = NEW.customer_id FOR UPDATE;
    IF customer_legacy_min_running(NEW.customer_id, NEW.currency) < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'MD035',
        MESSAGE = 'لا يمكن إلغاء هذا الدين لأن دفعات سُجّلت عليه. ألغِ الدفعات أولاً.';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER c_after_cancel AFTER UPDATE ON customer_legacy_debts
  FOR EACH ROW EXECUTE FUNCTION customer_legacy_debts_after_cancel();

CREATE TRIGGER customer_legacy_debts_audit AFTER INSERT OR UPDATE OR DELETE ON customer_legacy_debts
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- ───────────── التحقق والقيود لحركات الدين ─────────────
-- كما في 0020، بلا قيد تاريخ الدين الافتتاحي.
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

  -- الدين القديم مستقل (0036): لا يقيّد تاريخ حركات الدين المؤقت. سداد القديم يُفحص في Trigger القيود.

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

-- كما في 0020، والسداد على نوع الدين المختار.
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

  -- السداد على نوع الدين المختار فقط (0036)، ولا يتجاوزه: لا الآن، ولا في تاريخ السداد إن كان سابقاً.
  IF NEW.debt_class = 'LEGACY' THEN
    SELECT COALESCE(sum(d.remaining), 0) INTO v_now FROM v_customer_legacy_debts d
    WHERE d.customer_id = NEW.customer_id AND d.currency = NEW.currency AND d.cancelled_at IS NULL;
    IF NEW.amount > v_now THEN
      RAISE EXCEPTION USING ERRCODE = 'MD035',
        MESSAGE = CASE WHEN v_now <= 0 THEN 'لا يوجد على الزبون دين قديم بـ ' || NEW.currency || '.'
                       ELSE 'المبلغ أكبر من الدين القديم (' || btrim(to_char(v_now, '999,999,999,999,990.00')) || ' ' || NEW.currency || ').' END;
    END IF;
    PERFORM ledger_post_customer(NEW.customer_id, NEW.currency, -NEW.amount, v_source, NEW.id, NEW.movement_at,
                                 'سداد دين قديم ' || v_number);
    IF customer_legacy_min_running(NEW.customer_id, NEW.currency) < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'MD035',
        MESSAGE = 'المبلغ أكبر من الدين القديم في تاريخ السداد. الدين الذي يغطيه مسجّل بتاريخ لاحق.';
    END IF;
    RETURN NULL;
  END IF;

  SELECT COALESCE((SELECT b.balance FROM v_customer_balances b
                   WHERE b.customer_id = NEW.customer_id AND b.currency = NEW.currency), 0) INTO v_now;
  IF NEW.amount > v_now THEN
    RAISE EXCEPTION USING ERRCODE = 'MD027',
      MESSAGE = CASE WHEN v_now <= 0 THEN 'لا يوجد على الزبون دين مؤقت بـ ' || NEW.currency || '.'
                     ELSE 'المبلغ أكبر من الدين المؤقت (' || btrim(to_char(v_now, '999,999,999,999,990.00')) || ' ' || NEW.currency || ').' END;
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

-- «هل عليه حركات؟» تشمل الدين القديم حتى الملغى، فالزبون الذي عليه دين قديم لا يُحذف بل يُوقَف.
CREATE OR REPLACE FUNCTION customer_has_movements(p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM transfers t WHERE t.customer_id = p_customer_id)
      OR EXISTS (SELECT 1 FROM customer_debt_movements m WHERE m.customer_id = p_customer_id)
      OR EXISTS (SELECT 1 FROM customer_legacy_debts d WHERE d.customer_id = p_customer_id)
$$;

-- ───────────── الصلاحيات ─────────────
-- التطبيق يضيف ويلغي فقط. لا DELETE.
GRANT SELECT, INSERT ON customer_legacy_debts TO madinah_app;
GRANT UPDATE (cancelled_at, cancelled_by, cancel_reason) ON customer_legacy_debts TO madinah_app;
GRANT USAGE, SELECT ON SEQUENCE legacy_debt_number_seq TO madinah_app;
GRANT SELECT ON v_customer_ledger_classed, v_customer_temp_debts, v_customer_legacy_debts, v_customer_legacy_balances TO madinah_app;
