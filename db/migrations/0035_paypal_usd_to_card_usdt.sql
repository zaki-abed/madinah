-- 0035: مسار الدولار إلى USDT (القرار 32 في 09/12/2026، وإجاباته في اليوم نفسه).
-- المسار: PayPal (دولار) ← KAST أو nsave (USDT) ← منصات USDT. باتجاه واحد.
--   (أ) تطبيقات البطاقات بـ USDT فقط (يحل محل USD · EUR · USDT في 0034).
--   (ب) مسارات تطبيقات البطاقات: من PayPal إليها، ومع منصات USDT بالاتجاهين، وبينها وداخلها. لا عودة إلى PayPal.
--   (ج) الاستثناء الوحيد من «النقل بنفس العملة»: من PayPal بالدولار يصل USDT، الدولار الواحد = USDT واحد.
--   (د) منع الحوالة والمصروف على تطبيقات البطاقات عند التعديل أيضاً.
-- لا تغيير في دفتر القيود ولا في دالة القيود ولا في معادلة الرصيد. لا علاقة له بصندوق USDT (دفتر يدوي مستقل).

-- ═════════════════════════ (أ) USDT فقط ═════════════════════════

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE p.type = 'CARD_APP' AND ac.currency <> 'USDT'
  ) THEN
    RAISE EXCEPTION 'يوجد حساب تطبيق بطاقات بعملة غير USDT. تُعالَج عملته أولاً ثم يُعاد تنفيذ الـ migration.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION provider_type_currencies(p_type account_type) RETURNS text[]
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_type
    WHEN 'BANK'             THEN ARRAY['ILS', 'USD', 'JOD', 'EUR']
    WHEN 'PAYMENT_PLATFORM' THEN ARRAY['USD', 'EUR', 'ILS', 'JOD']
    WHEN 'PAYPAL'           THEN ARRAY['USD', 'EUR', 'ILS', 'JOD']
    WHEN 'USDT_PLATFORM'    THEN ARRAY['USDT']
    WHEN 'EG_WALLET'        THEN ARRAY['EGP']
    WHEN 'PS_WALLET'        THEN ARRAY['ILS', 'USD', 'JOD']
    WHEN 'CARD_APP'         THEN ARRAY['USDT']
    ELSE ARRAY[]::text[]
  END
$$;

ALTER TABLE providers DISABLE TRIGGER providers_guard;
UPDATE providers SET currencies = '{USDT}' WHERE type = 'CARD_APP';
ALTER TABLE providers ENABLE TRIGGER providers_guard;

-- ═════════════════════════ (ب) المسارات ═════════════════════════

-- مسارات جهة مع تطبيقات البطاقات: من PayPal إلى التطبيق (لا عكس)، ومع منصات USDT بالاتجاهين، وبين التطبيقات.
CREATE FUNCTION card_app_route_allowed(p_from account_type, p_to account_type) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT (p_from = 'PAYPAL' AND p_to = 'CARD_APP')
      OR (p_from = 'CARD_APP' AND p_to IN ('CARD_APP', 'USDT_PLATFORM'))
      OR (p_from = 'USDT_PLATFORM' AND p_to = 'CARD_APP');
$$;

DELETE FROM internal_transfer_routes r
USING providers f, providers t
WHERE f.id = r.from_provider_id AND t.id = r.to_provider_id AND f.id <> t.id
  AND 'CARD_APP' IN (f.type, t.type) AND NOT card_app_route_allowed(f.type, t.type);

INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT f.id, t.id FROM providers f, providers t
WHERE f.id <> t.id AND card_app_route_allowed(f.type, t.type)
ON CONFLICT DO NOTHING;

-- الجهة الجديدة (أو التي تغيّر نوعها): مسار «داخل الجهة نفسها» (إلا PayPal)، ومساراتها مع تطبيقات البطاقات بالقاعدة أعلاه.
CREATE OR REPLACE FUNCTION providers_self_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- تغيّر النوع: تُزال مساراتها التي لم تعد مسموحة مع تطبيقات البطاقات
    DELETE FROM internal_transfer_routes r
    USING providers f, providers t
    WHERE f.id = r.from_provider_id AND t.id = r.to_provider_id AND f.id <> t.id
      AND NEW.id IN (f.id, t.id) AND 'CARD_APP' IN (f.type, t.type, OLD.type)
      AND NOT card_app_route_allowed(f.type, t.type);
  END IF;
  IF NEW.type = 'PAYPAL' THEN
    DELETE FROM internal_transfer_routes r WHERE r.from_provider_id = NEW.id AND r.to_provider_id = NEW.id;
  ELSE
    INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
    VALUES (NEW.id, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
  SELECT f.id, t.id FROM providers f, providers t
  WHERE NEW.id IN (f.id, t.id) AND f.id <> t.id AND card_app_route_allowed(f.type, t.type)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;

-- ═════════════════════════ (ج) الدولار يصل USDT ═════════════════════════
-- الدالة كما في 0014 مع الاستثناء فقط. بقية الفحوص (الحالة، التاريخ، رصيد المصدر) كما هي.
CREATE OR REPLACE FUNCTION transfers_validate() RETURNS trigger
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
    SELECT ac.id, ac.currency, ac.opening_date, a.status, p.name || ' – ' || a.name AS title, p.type AS provider_type,
           ac.id = NEW.source_account_currency_id AS is_source
    FROM account_currencies ac
    JOIN accounts a ON a.id = ac.account_id
    JOIN providers p ON p.id = a.provider_id
    WHERE ac.id IN (NEW.source_account_currency_id, NEW.destination_account_currency_id)
    ORDER BY ac.id
    FOR UPDATE OF ac
  LOOP
    -- الاستثناء الوحيد من «نفس العملة» (القرار 32): نقل داخلي من PayPal بالدولار إلى حساب USDT في تطبيق بطاقات.
    -- الحركة تبقى بالدولار (المبلغ والخصم)، والواصل (المبلغ − الخصم) يُضاف لرصيد USDT: الدولار الواحد = USDT واحد.
    IF v_side.currency <> NEW.currency
       AND NOT (NEW.type = 'INTERNAL' AND NOT v_side.is_source AND NEW.currency = 'USD'
                AND v_side.currency = 'USDT' AND v_side.provider_type = 'CARD_APP'
                AND EXISTS (SELECT 1 FROM account_currencies sc JOIN accounts sa ON sa.id = sc.account_id
                            JOIN providers sp ON sp.id = sa.provider_id
                            WHERE sc.id = NEW.source_account_currency_id AND sp.type = 'PAYPAL' AND sc.currency = 'USD')) THEN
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

-- ═════════════════════════ (د) المنع عند التعديل أيضاً ═════════════════════════
-- التعديل مرفوض أصلاً بقاعدة «لا تعديل بعد الحفظ» (MD003). هذه طبقة ثانية على الحساب نفسه.
DROP TRIGGER transfers_card_app_internal_only ON transfers;
CREATE TRIGGER transfers_card_app_internal_only BEFORE INSERT OR UPDATE ON transfers
  FOR EACH ROW WHEN (NEW.type <> 'INTERNAL') EXECUTE FUNCTION transfers_card_app_internal_only();

DROP TRIGGER expenses_card_app_refused ON expenses;
CREATE TRIGGER expenses_card_app_refused BEFORE INSERT OR UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION expenses_card_app_refused();

-- ═════════════════════════ المستعمل من حد الحساب ═════════════════════════
-- العرض كما في 0031 مع تغيير واحد: دخول الحساب يُحسب بعملة الحساب المستلِم (تنبيه فقط، لا يمس رصيداً).
CREATE OR REPLACE VIEW v_account_limit_usage AS
WITH today AS (
  SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date AS d
), rates AS (
  SELECT 'USD'::text AS currency, 1::numeric AS usd_rate
  UNION ALL
  (SELECT DISTINCT ON (currency) currency, usd_rate FROM exchange_rates ORDER BY currency, rate_date DESC)
), moves AS (
  SELECT ac.account_id, t.transfer_at, t.business_date, 'OUT'::text AS dir, t.amount, t.currency
  FROM transfers t JOIN account_currencies ac ON ac.id = t.source_account_currency_id
  WHERE t.cancelled_at IS NULL
  UNION ALL
  SELECT ac.account_id, t.transfer_at, t.business_date, 'IN',
         -- عملة الدخول عملة الحساب المستلِم نفسه: تطابق عملة الحركة دائماً، إلا في مسار PayPal ← تطبيق البطاقات (يصل USDT)
         t.amount - CASE WHEN t.type = 'INTERNAL' THEN t.commission ELSE 0 END, ac.currency
  FROM transfers t JOIN account_currencies ac ON ac.id = t.destination_account_currency_id
  WHERE t.cancelled_at IS NULL
  UNION ALL
  -- المصروف: خروج من الحساب بتاريخه
  SELECT ac.account_id, e.expense_at, e.expense_date, 'OUT', e.amount, e.currency
  FROM expenses e JOIN account_currencies ac ON ac.id = e.account_currency_id
  WHERE e.cancelled_at IS NULL
), priced AS (
  SELECT l.id AS limit_id, m.currency, m.currency <> s.currency AS other,
         m.amount * CASE WHEN m.currency = s.currency THEN 1 ELSE mr.usd_rate / lr.usd_rate END AS value
  FROM account_limits l
  JOIN account_limit_settings s ON s.account_id = l.account_id
  CROSS JOIN today
  JOIN moves m
    ON m.account_id = l.account_id
   AND (l.direction = 'BOTH' OR m.dir = 'OUT')
   AND CASE
         WHEN s.mode = 'ROLL' THEN
           m.transfer_at > now() - CASE l.period WHEN 'D' THEN interval '24 hours' WHEN 'W' THEN interval '7 days' ELSE interval '30 days' END
           AND m.transfer_at <= now()
         WHEN l.period = 'D' THEN m.business_date = today.d
         WHEN l.period = 'W' THEN m.business_date BETWEEN
           today.d - ((extract(dow FROM today.d)::int
                       - CASE s.week_start WHEN 'SUN' THEN 0 WHEN 'MON' THEN 1 ELSE 6 END + 7) % 7)
           AND today.d
         ELSE m.business_date BETWEEN date_trunc('month', today.d)::date AND today.d
       END
  LEFT JOIN rates mr ON mr.currency = m.currency
  LEFT JOIN rates lr ON lr.currency = s.currency
)
SELECT l.id AS limit_id, l.account_id, s.currency, l.period, l.direction, l.max_amount,
       COALESCE(round(sum(p.value), 2), 0)::numeric(18,2) AS used_amount,
       COALESCE(bool_or(p.other AND p.value IS NOT NULL), false) AS approximate,
       COALESCE(array_agg(DISTINCT p.currency) FILTER (WHERE p.limit_id IS NOT NULL AND p.value IS NULL), '{}') AS unpriced
FROM account_limits l
JOIN account_limit_settings s ON s.account_id = l.account_id
LEFT JOIN priced p ON p.limit_id = l.id
GROUP BY l.id, s.currency;
