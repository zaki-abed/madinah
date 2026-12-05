-- 0031: المصروف يُحسب في «المستعمل من حد الحساب» كخروج، مثل الحوالة الصادرة (قرار 05/12/2026).
-- الحدود تبقى تنبيهاً فقط بلا منع: لا يقرأ هذا العرض أي Trigger على الحركات.
-- العرض كما في 0027 مع إضافة المصاريف السارية إلى الحركات. الأعمدة نفسها.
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
         t.amount - CASE WHEN t.type = 'INTERNAL' THEN t.commission ELSE 0 END, t.currency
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
