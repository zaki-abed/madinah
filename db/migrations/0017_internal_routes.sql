-- 0017: قيود النقل الداخلي وعملات الجهات (قرار 01/12/2026).
--   (أ) عملات الجهات: المحافظ الفلسطينية تقبل الدينار، JAWWAL Pay بالشيكل فقط،
--       وCash Plus ينتقل إلى «منصات USDT» بعملة USDT فقط.
--   (ب) مسارات النقل الداخلي المسموحة تُحفظ في جدول (من جهة ← إلى جهة) وتُفرض هنا.
--       النقل داخل الجهة نفسها سطر في الجدول أيضاً، فلا استثناء في الكود.

-- ═════════════════════════ (أ) عملات الجهات ═════════════════════════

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
    ELSE ARRAY[]::text[]  -- تطبيقات البطاقات: بلا عملات ولا أرصدة
  END
$$;

-- قرار إداري لمرة واحدة: يغيّر عملات الجهات ونوع Cash Plus فقط، ولا يلمس الحسابات الموجودة.
-- قاعدة «النوع لا يتغير والعملة لا تُحذف إذا عليها حسابات» تبقى سارية بعده على كل تعديل من النظام.
ALTER TABLE providers DISABLE TRIGGER providers_guard;

UPDATE providers SET currencies = '{ILS,USD,JOD}' WHERE name = 'بنك فلسطين' AND type = 'BANK';
UPDATE providers SET currencies = '{ILS,USD,JOD}' WHERE name IN ('PalPay', 'Maalchat') AND type = 'PS_WALLET';
UPDATE providers SET currencies = '{ILS}' WHERE name = 'JAWWAL Pay' AND type = 'PS_WALLET';
UPDATE providers SET type = 'USDT_PLATFORM', template = 'crypto', currencies = '{USDT}' WHERE name = 'Cash Plus';

ALTER TABLE providers ENABLE TRIGGER providers_guard;

-- ═════════════════════════ (ب) مسارات النقل الداخلي ═════════════════════════

CREATE TABLE internal_transfer_routes (
  from_provider_id uuid NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  to_provider_id   uuid NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_provider_id, to_provider_id)
);

-- 1. داخل الجهة نفسها: مسموح دائماً، إلا PayPal وتطبيقات البطاقات (KAST و nsave): لا نقل داخلي لها حالياً.
INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT p.id, p.id FROM providers p WHERE p.type NOT IN ('PAYPAL', 'CARD_APP');

-- 2. المحافظ المصرية: من InstaPay إلى Vodafone Cash فقط.
INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT f.id, t.id FROM providers f, providers t WHERE f.name = 'InstaPay' AND t.name = 'Vodafone Cash';

-- 3. بنك فلسطين و PalPay و JAWWAL Pay و Maalchat: بين بعضها بالاتجاهين.
INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT f.id, t.id FROM providers f, providers t
WHERE f.name IN ('بنك فلسطين', 'PalPay', 'JAWWAL Pay', 'Maalchat')
  AND t.name IN ('بنك فلسطين', 'PalPay', 'JAWWAL Pay', 'Maalchat') AND f.id <> t.id;

-- 4. Binance و Bybit و Kraken و Cash Plus: بين بعضها بالاتجاهين.
INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
SELECT f.id, t.id FROM providers f, providers t
WHERE f.name IN ('Binance', 'Bybit', 'Kraken', 'Cash Plus')
  AND t.name IN ('Binance', 'Bybit', 'Kraken', 'Cash Plus') AND f.id <> t.id;

-- الجهة الجديدة تأخذ مسار «داخل الجهة نفسها» تلقائياً، بالاستثناء نفسه.
CREATE FUNCTION providers_self_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.type IN ('PAYPAL', 'CARD_APP') THEN
    DELETE FROM internal_transfer_routes r WHERE r.from_provider_id = NEW.id AND r.to_provider_id = NEW.id;
  ELSE
    INSERT INTO internal_transfer_routes (from_provider_id, to_provider_id)
    VALUES (NEW.id, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER providers_self_route AFTER INSERT OR UPDATE OF type ON providers
  FOR EACH ROW EXECUTE FUNCTION providers_self_route();

-- الفرض: نقل داخلي على مسار غير موجود في الجدول مرفوض. (نفس العملة تفرضه transfers_validate.)
CREATE FUNCTION transfers_internal_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_from providers%ROWTYPE;
  v_to   providers%ROWTYPE;
BEGIN
  SELECT p.* INTO v_from FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id
    JOIN providers p ON p.id = a.provider_id WHERE ac.id = NEW.source_account_currency_id;
  SELECT p.* INTO v_to FROM account_currencies ac JOIN accounts a ON a.id = ac.account_id
    JOIN providers p ON p.id = a.provider_id WHERE ac.id = NEW.destination_account_currency_id;
  IF NOT EXISTS (
    SELECT 1 FROM internal_transfer_routes r WHERE r.from_provider_id = v_from.id AND r.to_provider_id = v_to.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD026',
      MESSAGE = 'النقل الداخلي من «' || v_from.name || '» إلى «' || v_to.name || '» غير مسموح.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transfers_internal_route BEFORE INSERT ON transfers
  FOR EACH ROW WHEN (NEW.type = 'INTERNAL') EXECUTE FUNCTION transfers_internal_route();

-- التطبيق يقرأ المسارات فقط. تعديلها قرار إداري يأتي في migration.
GRANT SELECT ON internal_transfer_routes TO madinah_app;
