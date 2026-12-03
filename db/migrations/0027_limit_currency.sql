-- 0027: عملة حد الحساب (تصحيح 03/12/2026 للقرار في 0026: الحد ليس بالدولار دائماً).
--   • لكل حساب عملة لحدّه، تُختار من عملات الحساب نفسه (المحافظ المصرية بالجنيه، وبنك فلسطين و PayPal بالدولار).
--   • حركات عملة الحد تُحسب كما هي بلا تحويل.
--   • حركات عملات الحساب الأخرى فقط تُحوَّل لعملة الحد بالسعر التقريبي من الإنترنت، ويُعلَّم المستعمل «تقريبي».
--   • ما زال تنبيهاً فقط: لا يدخل في أي رصيد أو قيد، ولا يمنع أي عملية.

ALTER TABLE account_limit_settings ADD COLUMN currency text REFERENCES currencies (code);

-- الحدود المسجّلة قبل هذا التصحيح كانت بالدولار: تبقى بالدولار إن كان من عملات الحساب، وإلا بأول عملة فيه.
UPDATE account_limit_settings s
SET currency = COALESCE(
  (SELECT ac.currency FROM account_currencies ac WHERE ac.account_id = s.account_id AND ac.currency = 'USD'),
  (SELECT ac.currency FROM account_currencies ac WHERE ac.account_id = s.account_id ORDER BY ac.created_at, ac.id LIMIT 1));

ALTER TABLE account_limits RENAME COLUMN max_usd TO max_amount;
ALTER TABLE account_limits RENAME CONSTRAINT account_limits_max_usd_check TO account_limits_max_amount_check;

CREATE OR REPLACE FUNCTION account_limit_settings_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT p.type IN ('USDT_PLATFORM', 'CARD_APP')
      FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'لا يُسجَّل ليميت لهذا النوع من الحسابات.';
  END IF;
  IF NEW.state = 'HAS' AND NEW.currency IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'اختر عملة الحد من عملات الحساب.';
  END IF;
  IF NEW.currency IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM account_currencies ac WHERE ac.account_id = NEW.account_id AND ac.currency = NEW.currency) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'عملة الحد تُختار من عملات الحساب نفسه.';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ───────────── المستعمل من كل حد، بعملة الحد ─────────────
-- سعر التحويل من عملة الحركة إلى عملة الحد = سعر الحركة بالدولار ÷ سعر عملة الحد بالدولار (الدولار = 1).
-- حركة بعملة الحد نفسها: 1 دائماً، بلا حاجة لأي سعر.
DROP VIEW v_account_limit_usage;
CREATE VIEW v_account_limit_usage AS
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
         t.amount - CASE WHEN t.type = 'INTERNAL' THEN t.commission ELSE 0 END, t.currency
  FROM transfers t JOIN account_currencies ac ON ac.id = t.destination_account_currency_id
  WHERE t.cancelled_at IS NULL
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
       -- تقريبي: دخلته عملة غير عملة الحد بسعر الإنترنت
       COALESCE(bool_or(p.other AND p.value IS NOT NULL), false) AS approximate,
       -- عملات لها حركات في الفترة ولا يمكن تحويلها (لا سعر لها أو لعملة الحد): لم تُحسب
       COALESCE(array_agg(DISTINCT p.currency) FILTER (WHERE p.limit_id IS NOT NULL AND p.value IS NULL), '{}') AS unpriced
FROM account_limits l
JOIN account_limit_settings s ON s.account_id = l.account_id
LEFT JOIN priced p ON p.limit_id = l.id
GROUP BY l.id, s.currency;

GRANT SELECT ON v_account_limit_usage TO madinah_app;
