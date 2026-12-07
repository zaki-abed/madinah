-- 0034: تطبيقات البطاقات لها عملات وأرصدة وكشف (القرار 31 في 05/12/2026).
-- KAST و nsave حلقة وصل يمر بها المال: PayPal ← تطبيق البطاقات ← منصات USDT.
--   (أ) عملاتها USD · EUR · USDT.
--   (ب) أرصدتها لا تدخل في أي خزنة (مفتاح خزنة خاص)، وتدخل في صافي رأس المال بسطر مستقل (من لوحة التحكم).
--   (ج) الحركة الوحيدة عليها النقل الداخلي، من حسابات المكتب وإليها. لا حوالات ولا مصاريف.
-- لا تغيير في دفتر القيود ولا في معادلة الرصيد (الافتتاحي + القيود) ولا في أي معادلة أخرى.

-- ═════════════════════════ (أ) العملات ═════════════════════════

ALTER TABLE providers DROP CONSTRAINT providers_card_app_no_currencies;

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
    WHEN 'CARD_APP'         THEN ARRAY['USD', 'EUR', 'USDT']
    ELSE ARRAY[]::text[]
  END
$$;

-- قرار إداري لمرة واحدة: عملات الجهتين الأساسيتين. تُعدَّل بعدها من شاشة «الجهات» بقواعدها.
ALTER TABLE providers DISABLE TRIGGER providers_guard;
UPDATE providers SET currencies = '{USD,USDT}'     WHERE name = 'KAST'  AND type = 'CARD_APP';
UPDATE providers SET currencies = '{USD,EUR,USDT}' WHERE name = 'nsave' AND type = 'CARD_APP';
ALTER TABLE providers ENABLE TRIGGER providers_guard;

-- ═════════════════════════ (ب) خارج كل الخزائن ═════════════════════════
-- مفتاح الخزنة لحساب تطبيق البطاقات «CARD_APP» بدل عملته، كما هو حال PayPal:
-- فلا يدخل خزنة الدولار ولا اليورو ولا USDT. الرصيد نفسه بمعادلته كما هو.
CREATE OR REPLACE VIEW v_account_currency_balances AS
SELECT
  ac.id AS account_currency_id,
  ac.account_id,
  ac.currency,
  ac.initial_balance,
  ac.opening_date,
  COALESCE(sum(l.amount), 0)::numeric(18,4) AS movements_total,
  (ac.initial_balance + COALESCE(sum(l.amount), 0))::numeric(18,4) AS balance,
  CASE WHEN p.type = 'PAYPAL' THEN 'PAYPAL' WHEN p.type = 'CARD_APP' THEN 'CARD_APP' ELSE ac.currency END AS vault_key
FROM account_currencies ac
JOIN accounts a ON a.id = ac.account_id
JOIN providers p ON p.id = a.provider_id
LEFT JOIN ledger_entries l ON l.account_currency_id = ac.id
GROUP BY ac.id, p.type;

-- ═════════════════════════ (ج) النقل الداخلي فقط ═════════════════════════

-- لا حوالة (استلام أو تسليم) على حساب تطبيق بطاقات.
CREATE FUNCTION transfers_card_app_internal_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE ac.id = COALESCE(NEW.source_account_currency_id, NEW.destination_account_currency_id) AND p.type = 'CARD_APP'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD034', MESSAGE = 'حسابات تطبيقات البطاقات يُسجَّل عليها النقل الداخلي فقط، لا الحوالات.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transfers_card_app_internal_only BEFORE INSERT ON transfers
  FOR EACH ROW WHEN (NEW.type <> 'INTERNAL') EXECUTE FUNCTION transfers_card_app_internal_only();

-- ولا مصروف.
CREATE FUNCTION expenses_card_app_refused() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id JOIN providers p ON p.id = a.provider_id
    WHERE ac.id = NEW.account_currency_id AND p.type = 'CARD_APP'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD034', MESSAGE = 'حسابات تطبيقات البطاقات يُسجَّل عليها النقل الداخلي فقط، لا المصاريف.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER expenses_card_app_refused BEFORE INSERT ON expenses
  FOR EACH ROW EXECUTE FUNCTION expenses_card_app_refused();

-- مسارات النقل الداخلي (تحديث القاعدة 27): تطبيق البطاقات مع كل جهة بالاتجاهين (شحن وسحب)،
-- ومنها PayPal، وبين تطبيقات البطاقات وداخل التطبيق نفسه. النقل دائماً بنفس العملة كما كان.
INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT f.id, t.id FROM providers f, providers t
WHERE f.type = 'CARD_APP' OR t.type = 'CARD_APP'
ON CONFLICT DO NOTHING;

-- الجهة الجديدة: مسار «داخل الجهة نفسها» (إلا PayPal)، ومسارات تطبيقات البطاقات بالاتجاهين.
CREATE OR REPLACE FUNCTION providers_self_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.type = 'CARD_APP' AND NEW.type <> 'CARD_APP' THEN
    -- لم تعد تطبيق بطاقات: تُزال مساراتها مع غير تطبيقات البطاقات
    DELETE FROM internal_transfer_routes r
    USING providers o
    WHERE NEW.id IN (r.from_provider_id, r.to_provider_id)
      AND o.id = CASE WHEN r.from_provider_id = NEW.id THEN r.to_provider_id ELSE r.from_provider_id END
      AND o.id <> NEW.id AND o.type <> 'CARD_APP';
  END IF;
  IF NEW.type = 'PAYPAL' THEN
    DELETE FROM internal_transfer_routes r WHERE r.from_provider_id = NEW.id AND r.to_provider_id = NEW.id;
  ELSE
    INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
    VALUES (NEW.id, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
  SELECT f.id, t.id FROM providers f, providers t
  WHERE NEW.id IN (f.id, t.id) AND f.id <> t.id AND (f.type = 'CARD_APP' OR t.type = 'CARD_APP')
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
