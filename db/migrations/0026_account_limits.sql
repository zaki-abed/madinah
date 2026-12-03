-- 0026: حدود الحسابات (المرحلة A5، لوحة Limits.dc.html).
-- قرارات 03/12/2026:
--   • تنبيه فقط بلا منع: لا عملية تُرفض بسبب الحد، ولا يقرأ هذه الجداول أي Trigger على الحركات.
--   • الحد للحساب كله وبالدولار. حركات كل عملات الحساب تُحسب منه بعد تحويلها للدولار بالسعر التقريبي
--     من الإنترنت (exchange_rates). هذا للتنبيه فقط ولا يغيّر أي رصيد أو قيد، فلا يخالف «الأسعار للعرض فقط».
--   • المستعمل «تقريبي» إذا دخلته عملات غير الدولار. العملة التي لا سعر لها لا تُحسب، وتُذكر.
--   • المستعمل يُحسب من الحوالات والنقل الداخلي السارية. الملغاة لا تُحسب.
--   • لا حدود لمنصات USDT ولا لتطبيقات البطاقات.

CREATE TYPE account_limit_state  AS ENUM ('HAS', 'UNKNOWN', 'NONE');   -- للحساب ليميت / غير معرّف / لا يوجد ليميت
CREATE TYPE account_limit_mode   AS ENUM ('CAL', 'ROLL');              -- تقويمي / متحرك
CREATE TYPE account_limit_week   AS ENUM ('SAT', 'SUN', 'MON');
CREATE TYPE account_limit_period AS ENUM ('D', 'W', 'M');              -- يومي / أسبوعي / شهري
CREATE TYPE account_limit_dir    AS ENUM ('BOTH', 'OUT');              -- الدخول والخروج (عداد واحد) / الخروج فقط

-- إعدادات الحد لكل حساب. الحساب بلا صف = «غير معرّف».
CREATE TABLE account_limit_settings (
  account_id  uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  state       account_limit_state NOT NULL DEFAULT 'UNKNOWN',
  -- «نبّهني عند الوصول إلى»: نسبة من الحد
  threshold   smallint NOT NULL DEFAULT 80 CHECK (threshold IN (70, 80, 90)),
  mode        account_limit_mode NOT NULL DEFAULT 'CAL',
  week_start  account_limit_week NOT NULL DEFAULT 'SAT',
  updated_by  uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- الحدود: واحد لكل فترة واتجاه. المبلغ بالدولار، وفارغ = «غير معرّف» لهذه الفترة.
CREATE TABLE account_limits (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id  uuid NOT NULL REFERENCES account_limit_settings (account_id) ON DELETE CASCADE,
  period      account_limit_period NOT NULL,
  direction   account_limit_dir NOT NULL,
  max_usd     numeric(18,2) CHECK (max_usd IS NULL OR max_usd > 0),
  CONSTRAINT account_limits_one_per_period UNIQUE (account_id, period, direction)
);

CREATE FUNCTION account_limit_settings_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT p.type IN ('USDT_PLATFORM', 'CARD_APP')
      FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'لا يُسجَّل ليميت لهذا النوع من الحسابات.';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_limit_settings_guard BEFORE INSERT OR UPDATE ON account_limit_settings
  FOR EACH ROW EXECUTE FUNCTION account_limit_settings_guard();

-- الحدود تُسجَّل فقط للحساب الذي حالته «للحساب ليميت».
CREATE FUNCTION account_limits_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT s.state FROM account_limit_settings s WHERE s.account_id = NEW.account_id) <> 'HAS' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'الحساب محدَّد «غير معرّف» أو «لا يوجد ليميت»، فلا تُسجَّل عليه حدود.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_limits_guard BEFORE INSERT OR UPDATE ON account_limits
  FOR EACH ROW EXECUTE FUNCTION account_limits_guard();

-- ───────────── المستعمل من كل حد، الآن ─────────────
-- تقويمي: اليوم / الأسبوع من بدايته المختارة / الشهر الحالي، بالتاريخ التجاري (القدس).
-- متحرك: آخر 24 ساعة / 7 أيام / 30 يوماً من الآن.
-- النقل الداخلي: خروج من المصدر بالمبلغ، ودخول إلى الوجهة بالصافي بعد الخصم.
CREATE VIEW v_account_limit_usage AS
WITH today AS (
  SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date AS d
), rates AS (
  SELECT DISTINCT ON (currency) currency, usd_rate FROM exchange_rates ORDER BY currency, rate_date DESC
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
  SELECT m.*, CASE WHEN m.currency = 'USD' THEN 1 ELSE r.usd_rate END AS usd_rate
  FROM moves m LEFT JOIN rates r ON r.currency = m.currency
)
SELECT l.id AS limit_id, l.account_id, l.period, l.direction, l.max_usd,
       COALESCE(round(sum(p.amount * p.usd_rate), 2), 0)::numeric(18,2) AS used_usd,
       -- تقريبي: دخلته عملة غير الدولار بسعر الإنترنت
       COALESCE(bool_or(p.currency <> 'USD' AND p.usd_rate IS NOT NULL), false) AS approximate,
       -- عملات لها حركات في الفترة ولا سعر لها: لم تُحسب
       COALESCE(array_agg(DISTINCT p.currency) FILTER (WHERE p.currency IS NOT NULL AND p.usd_rate IS NULL), '{}') AS unpriced
FROM account_limits l
JOIN account_limit_settings s ON s.account_id = l.account_id
CROSS JOIN today
LEFT JOIN priced p
  ON p.account_id = l.account_id
 AND (l.direction = 'BOTH' OR p.dir = 'OUT')
 AND CASE
       WHEN s.mode = 'ROLL' THEN
         p.transfer_at > now() - CASE l.period WHEN 'D' THEN interval '24 hours' WHEN 'W' THEN interval '7 days' ELSE interval '30 days' END
         AND p.transfer_at <= now()
       WHEN l.period = 'D' THEN p.business_date = today.d
       WHEN l.period = 'W' THEN p.business_date BETWEEN
         today.d - ((extract(dow FROM today.d)::int
                     - CASE s.week_start WHEN 'SUN' THEN 0 WHEN 'MON' THEN 1 ELSE 6 END + 7) % 7)
         AND today.d
       ELSE p.business_date BETWEEN date_trunc('month', today.d)::date AND today.d
     END
GROUP BY l.id;

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER account_limit_settings_audit AFTER INSERT OR UPDATE OR DELETE ON account_limit_settings
  FOR EACH ROW EXECUTE FUNCTION audit_row('account_id');
CREATE TRIGGER account_limits_audit AFTER INSERT OR UPDATE OR DELETE ON account_limits
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- الحدود إعدادات تنبيه لا حركات مالية: تُعدَّل وتُستبدل.
GRANT SELECT, INSERT, UPDATE, DELETE ON account_limit_settings, account_limits TO madinah_app;
GRANT SELECT ON v_account_limit_usage TO madinah_app;
