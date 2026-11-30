-- 0014: الحوالات والنقل الداخلي (المرحلة الثالثة).
--   operation_groups: العملية برقمها (TR-1001 حوالة، NT-0001 نقل داخلي) والربح اليدوي.
--   transfers:        حركات العملية. الحوالة = دخول و/أو خروج برقم واحد. النقل الداخلي = حركة واحدة بحسابين.
-- القيود تولّدها Triggers هنا، والأرصدة تُحسب منها.
-- المكتب والزبون المسجّل والدين تُضاف أعمدتها في المرحلة الرابعة.

CREATE TYPE operation_kind AS ENUM ('TRANSFER', 'INTERNAL_TRANSFER');
CREATE TYPE movement_direction AS ENUM ('IN', 'OUT', 'INTERNAL');

CREATE SEQUENCE transfer_number_seq START 1001;
CREATE SEQUENCE internal_number_seq START 1;

-- ───────────── العملية ─────────────
CREATE TABLE operation_groups (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  kind            operation_kind NOT NULL,
  -- يُملأ تلقائياً من التسلسل: لا يتكرر. (قد تبقى فجوات في الترقيم إذا فشل حفظ عملية.)
  number          text NOT NULL UNIQUE,
  operation_at    timestamptz NOT NULL DEFAULT now(),
  -- الربح اليدوي الاختياري: للمعلومة، خارج رأس المال والخزائن، ولا يولّد أي قيد.
  -- بـ USDT إن كان في أحد طرفي الحوالة USDT، وإلا بالدولار.
  profit          numeric(18,4) CHECK (profit IS NULL OR profit > 0),
  profit_currency text REFERENCES currencies (code),
  notes           text,
  cancelled_at    timestamptz,
  cancelled_by    uuid REFERENCES users (id),
  cancel_reason   text,
  created_by      uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operation_groups_profit_currency CHECK ((profit IS NULL) = (profit_currency IS NULL)),
  CONSTRAINT operation_groups_profit_in_usd_or_usdt CHECK (profit_currency IS NULL OR profit_currency IN ('USD', 'USDT')),
  CONSTRAINT operation_groups_internal_no_profit CHECK (kind = 'TRANSFER' OR profit IS NULL)
);

CREATE INDEX operation_groups_at_idx ON operation_groups (operation_at DESC);

CREATE FUNCTION operation_groups_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.number := CASE NEW.kind
    WHEN 'TRANSFER' THEN 'TR-' || nextval('transfer_number_seq')
    ELSE 'NT-' || lpad(nextval('internal_number_seq')::text, 4, '0')
  END;
  RETURN NEW;
END;
$$;

CREATE TRIGGER operation_groups_number BEFORE INSERT ON operation_groups
  FOR EACH ROW EXECUTE FUNCTION operation_groups_number();

-- ───────────── الحركات ─────────────
CREATE TABLE transfers (
  id                              uuid PRIMARY KEY DEFAULT uuidv7(),
  group_id                        uuid NOT NULL REFERENCES operation_groups (id),
  type                            movement_direction NOT NULL,
  transfer_at                     timestamptz NOT NULL DEFAULT now(),
  -- التاريخ التجاري بتوقيت القدس
  business_date                   date GENERATED ALWAYS AS ((transfer_at AT TIME ZONE 'Asia/Jerusalem')::date) STORED,
  amount                          numeric(18,4) NOT NULL CHECK (amount > 0),
  currency                        text NOT NULL REFERENCES currencies (code),
  -- في النقل الداخلي: الخصم (تكلفة، ليس ربحاً). في الحوالة: عمولة المكتب (المرحلة الرابعة).
  commission                      numeric(18,4) NOT NULL DEFAULT 0 CHECK (commission >= 0),
  commission_currency             text REFERENCES currencies (code),
  -- الطرف: «استلمنا من» في حركة الدخول، و«سلّمنا إلى» في حركة الخروج. الاسم إلزامي حتى للزبون العابر.
  party_name                      text,
  party_phone                     text,
  source_account_currency_id      uuid REFERENCES account_currencies (id),
  destination_account_currency_id uuid REFERENCES account_currencies (id),
  cancelled_at                    timestamptz,
  cancelled_by                    uuid REFERENCES users (id),
  cancel_reason                   text,
  created_by                      uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at                      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transfers_accounts_by_type CHECK (
    (type = 'OUT' AND source_account_currency_id IS NOT NULL AND destination_account_currency_id IS NULL)
    OR (type = 'IN' AND destination_account_currency_id IS NOT NULL AND source_account_currency_id IS NULL)
    OR (type = 'INTERNAL' AND source_account_currency_id IS NOT NULL AND destination_account_currency_id IS NOT NULL
        AND source_account_currency_id <> destination_account_currency_id)
  ),
  -- الخصم أقل من المبلغ قبل الخصم
  CONSTRAINT transfers_internal_discount CHECK (type <> 'INTERNAL' OR commission < amount),
  CONSTRAINT transfers_commission_currency CHECK (
    (type = 'INTERNAL' AND commission_currency IS NULL)
    OR (type <> 'INTERNAL' AND (commission = 0 OR commission_currency IS NOT NULL))
  ),
  CONSTRAINT transfers_party_name CHECK (
    (type = 'INTERNAL' AND party_name IS NULL)
    OR (type <> 'INTERNAL' AND party_name IS NOT NULL AND btrim(party_name) <> '')
  )
);

CREATE INDEX transfers_group_idx ON transfers (group_id);
CREATE INDEX transfers_source_idx ON transfers (source_account_currency_id);
CREATE INDEX transfers_destination_idx ON transfers (destination_account_currency_id);
CREATE INDEX transfers_date_idx ON transfers (business_date);

-- التحقق قبل الحفظ: نوع العملية، العملة، حالة الحساب، التاريخ، ورصيد المصدر.
CREATE FUNCTION transfers_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_kind    operation_kind;
  v_side    record;
  v_balance numeric(18,4);
  v_day     date := (NEW.transfer_at AT TIME ZONE 'Asia/Jerusalem')::date;
BEGIN
  SELECT g.kind INTO v_kind FROM operation_groups g WHERE g.id = NEW.group_id;
  IF (NEW.type = 'INTERNAL') <> (v_kind = 'INTERNAL_TRANSFER') THEN
    RAISE EXCEPTION USING ERRCODE = 'MD020', MESSAGE = 'نوع الحركة لا يطابق نوع العملية.';
  END IF;
  IF NEW.transfer_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD022', MESSAGE = 'تاريخ العملية لا يكون في المستقبل.';
  END IF;

  -- الحساب (أو الحسابان) بقفل الصف، حتى لا تتجاوز عمليتان متزامنتان رصيد المصدر.
  FOR v_side IN
    SELECT ac.id, ac.currency, ac.opening_date, a.status, p.name || ' – ' || a.name AS title,
           ac.id = NEW.source_account_currency_id AS is_source
    FROM account_currencies ac
    JOIN accounts a ON a.id = ac.account_id
    JOIN providers p ON p.id = a.provider_id
    WHERE ac.id IN (NEW.source_account_currency_id, NEW.destination_account_currency_id)
    ORDER BY ac.id
    FOR UPDATE OF ac
  LOOP
    IF v_side.currency <> NEW.currency THEN
      RAISE EXCEPTION USING ERRCODE = 'MD007', MESSAGE = 'عملة الحركة لا تطابق عملة الحساب.';
    END IF;
    IF v_side.status <> 'ACTIVE' THEN
      RAISE EXCEPTION USING ERRCODE = 'MD020',
        MESSAGE = 'الحساب «' || v_side.title || '» غير نشط، فلا تُسجَّل عليه حركة جديدة.';
    END IF;
    IF v_day < v_side.opening_date THEN
      RAISE EXCEPTION USING ERRCODE = 'MD022',
        MESSAGE = 'تاريخ العملية قبل تاريخ الرصيد الافتتاحي للحساب «' || v_side.title || '» ('
                  || to_char(v_side.opening_date, 'DD/MM/YYYY') || ').';
    END IF;
    IF v_side.is_source THEN
      SELECT b.balance INTO v_balance FROM v_account_currency_balances b WHERE b.account_currency_id = v_side.id;
      IF NEW.amount > v_balance THEN
        RAISE EXCEPTION USING ERRCODE = 'MD021',
          MESSAGE = 'المبلغ أكبر من رصيد حساب المصدر ('
                    || btrim(to_char(v_balance, '999,999,999,999,990.00')) || ' ' || NEW.currency || ').';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transfers_validate BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_validate();

-- ───────────── لا تعديل بعد الحفظ (قرار 30/11/2026) ─────────────
-- التصحيح بالإلغاء مع سبب ثم إدخال جديد. التحديث الوحيد المسموح هو الإلغاء نفسه.
CREATE FUNCTION operations_no_edit() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.cancelled_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD003',
      MESSAGE = 'العملية لا تُعدَّل بعد الحفظ. التصحيح بالإلغاء مع سبب ثم إدخال عملية جديدة.';
  END IF;
  RETURN NEW;
END;
$$;

-- قاعدة الإلغاء العامة (من 0006) تقارن الصف قبل الإلغاء وبعده. الأعمدة المولَّدة (مثل business_date)
-- تكون فارغة في NEW داخل BEFORE Trigger، فتُستثنى من المقارنة.
CREATE OR REPLACE FUNCTION cancel_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ignored text[] := ARRAY['cancelled_at', 'cancelled_by', 'cancel_reason', 'updated_at'] || ARRAY(
    SELECT a.attname::text FROM pg_attribute a
    WHERE a.attrelid = TG_RELID AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated <> ''
  );
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD003',
      MESSAGE = 'العملية ملغاة ولا يمكن تعديلها.';
  END IF;

  IF NEW.cancelled_at IS NULL AND NEW.cancelled_by IS NULL AND NEW.cancel_reason IS NULL THEN
    RETURN NEW;  -- عملية سارية
  END IF;

  NEW.cancel_reason := btrim(COALESCE(NEW.cancel_reason, ''));
  IF NEW.cancel_reason = '' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD001',
      MESSAGE = 'سبب الإلغاء إلزامي.';
  END IF;
  NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
  NEW.cancelled_by := COALESCE(NEW.cancelled_by, app_current_user_id());
  IF NEW.cancelled_by IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD001',
      MESSAGE = 'لا يمكن الإلغاء بدون تحديد المستخدم الذي ألغى.';
  END IF;

  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - v_ignored) <> (to_jsonb(OLD) - v_ignored) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD003',
      MESSAGE = 'الإلغاء لا يغيّر بيانات العملية. يُسجَّل السبب فقط.';
  END IF;

  RETURN NEW;
END;
$$;

SELECT enable_cancel_rules('operation_groups');
SELECT enable_cancel_rules('transfers');

CREATE TRIGGER b_no_edit BEFORE UPDATE ON operation_groups
  FOR EACH ROW EXECUTE FUNCTION operations_no_edit();
CREATE TRIGGER b_no_edit BEFORE UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION operations_no_edit();

-- الإلغاء على العملية كلها: إلغاؤها يلغي حركاتها معاً، ولا تُلغى حركة وحدها.
CREATE FUNCTION operation_groups_cascade_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
    UPDATE transfers t
    SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
    WHERE t.group_id = NEW.id AND t.cancelled_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER operation_groups_cascade_cancel AFTER UPDATE ON operation_groups
  FOR EACH ROW EXECUTE FUNCTION operation_groups_cascade_cancel();

CREATE FUNCTION transfers_cancel_with_group() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.cancelled_at IS NOT NULL
     AND (SELECT g.cancelled_at IS NULL FROM operation_groups g WHERE g.id = NEW.group_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD003',
      MESSAGE = 'لا تُلغى حركة وحدها. يُلغى رقم العملية كله.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER c_cancel_with_group BEFORE UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_cancel_with_group();

-- ───────────── القيود ─────────────
-- خروج: −المبلغ من المصدر. دخول: +المبلغ للوجهة.
-- داخلي: −المبلغ من المصدر، +(المبلغ − الخصم) للوجهة. الخصم ليس ربحاً.
-- الإلغاء يحذف قيود الحركة فينعكس أثرها، ويبقى صفها في السجل.
CREATE FUNCTION transfers_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_other  text;
BEGIN
  PERFORM ledger_clear('TRANSFER', NEW.id);
  IF NEW.cancelled_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT g.number INTO v_number FROM operation_groups g WHERE g.id = NEW.group_id;

  IF NEW.type = 'IN' THEN
    PERFORM ledger_post(NEW.destination_account_currency_id, NEW.amount, 'TRANSFER', NEW.id, NEW.transfer_at,
                        'استلام حوالة ' || v_number || ' · ' || NEW.party_name);
  ELSIF NEW.type = 'OUT' THEN
    PERFORM ledger_post(NEW.source_account_currency_id, -NEW.amount, 'TRANSFER', NEW.id, NEW.transfer_at,
                        'تسليم حوالة ' || v_number || ' · ' || NEW.party_name);
  ELSE
    SELECT p.name || ' – ' || a.name INTO v_other
    FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE ac.id = NEW.destination_account_currency_id;
    PERFORM ledger_post(NEW.source_account_currency_id, -NEW.amount, 'TRANSFER', NEW.id, NEW.transfer_at,
                        'نقل داخلي ' || v_number || ' إلى ' || v_other);
    SELECT p.name || ' – ' || a.name INTO v_other
    FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE ac.id = NEW.source_account_currency_id;
    PERFORM ledger_post(NEW.destination_account_currency_id, NEW.amount - NEW.commission, 'TRANSFER', NEW.id, NEW.transfer_at,
                        'نقل داخلي ' || v_number || ' من ' || v_other
                        || CASE WHEN NEW.commission > 0 THEN ' · بعد الخصم' ELSE '' END);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER transfers_ledger AFTER INSERT OR UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION transfers_ledger();

-- «هل على عملة الحساب حركات؟» تشمل الحوالات، حتى الملغاة:
-- الإلغاء يحذف القيود ويُبقي الصف، فيبقى قفل الرصيد الافتتاحي ومنع الحذف صحيحين.
CREATE OR REPLACE FUNCTION account_currency_has_movements(p_account_currency_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM ledger_entries l WHERE l.account_currency_id = p_account_currency_id)
      OR EXISTS (SELECT 1 FROM transfers t
                 WHERE p_account_currency_id IN (t.source_account_currency_id, t.destination_account_currency_id))
$$;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER operation_groups_audit AFTER INSERT OR UPDATE OR DELETE ON operation_groups
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER transfers_audit AFTER INSERT OR UPDATE OR DELETE ON transfers
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- التطبيق يضيف ويلغي (التحديث الوحيد المقبول هو الإلغاء). لا DELETE.
GRANT SELECT, INSERT, UPDATE ON operation_groups TO madinah_app;
GRANT SELECT, INSERT, UPDATE ON transfers TO madinah_app;
-- قراءة التسلسلين لعرض الرقم المتوقع للعملية القادمة. الحجز الفعلي داخل Trigger الترقيم.
GRANT SELECT ON SEQUENCE transfer_number_seq, internal_number_seq TO madinah_app;
