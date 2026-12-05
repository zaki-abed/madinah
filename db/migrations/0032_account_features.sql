-- 0032: خصائص الحساب (القراران 27 و27أ في 05/12/2026).
-- ثلاثة مفاتيح لكل حساب: يدعم الوثائق / يدعم الليميت / يدعم البطاقات والربط.
-- القيم الافتراضية حسب نوع الجهة، وتُغيَّر لاحقاً من صفحة الحساب. الرفض والقبول يتبعان الخاصية لا النوع.
-- لا يمس أي رصيد أو قيد أو Trigger مالي. الإيقاف لا يحذف بيانات مسجّلة.

ALTER TABLE accounts
  ADD COLUMN supports_documents boolean,
  ADD COLUMN supports_limits    boolean,
  ADD COLUMN supports_cards     boolean;

-- القيم الافتراضية لنوع الجهة: (الوثائق، الليميت، البطاقات).
CREATE FUNCTION account_feature_defaults(p_type account_type)
RETURNS TABLE (documents boolean, limits boolean, cards boolean)
LANGUAGE sql IMMUTABLE
AS $$
  SELECT p_type NOT IN ('EG_WALLET', 'PS_WALLET'),
         p_type NOT IN ('USDT_PLATFORM', 'CARD_APP'),
         p_type = 'CARD_APP';
$$;

-- الحسابات الموجودة: تعبئة أولية وليست تعديلاً من أحد، فلا تُكتب في سجل التدقيق ولا تغيّر «آخر تحديث».
ALTER TABLE accounts DISABLE TRIGGER accounts_audit;
ALTER TABLE accounts DISABLE TRIGGER accounts_touch;

UPDATE accounts a
SET supports_documents = d.documents
                         -- لا يختفي شيء مسجّل: الحساب الذي عليه وثائق يبقى داعماً لها مهما كان نوعه
                         OR EXISTS (SELECT 1 FROM account_documents x WHERE x.account_id = a.id),
    supports_limits    = d.limits,
    supports_cards     = d.cards
FROM providers p, account_feature_defaults(p.type) d
WHERE p.id = a.provider_id;

ALTER TABLE accounts ENABLE TRIGGER accounts_audit;
ALTER TABLE accounts ENABLE TRIGGER accounts_touch;

ALTER TABLE accounts
  ALTER COLUMN supports_documents SET NOT NULL,
  ALTER COLUMN supports_limits    SET NOT NULL,
  ALTER COLUMN supports_cards     SET NOT NULL;

-- الحساب الجديد يأخذ خصائص نوع جهته إن لم تُحدَّد. والجهة لا تتغير بعد الإضافة فلا تُعاد التعبئة.
-- «يدعم الليميت» لا يُفعَّل لحساب بلا عملات: الحد يحتاج عملة من عملات الحساب.
CREATE FUNCTION accounts_features_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  d record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT f.* INTO d FROM providers p, account_feature_defaults(p.type) f WHERE p.id = NEW.provider_id;
    NEW.supports_documents := COALESCE(NEW.supports_documents, d.documents);
    NEW.supports_limits    := COALESCE(NEW.supports_limits, d.limits);
    NEW.supports_cards     := COALESCE(NEW.supports_cards, d.cards);
  ELSIF NEW.supports_limits AND NOT OLD.supports_limits
        AND NOT EXISTS (SELECT 1 FROM account_currencies ac WHERE ac.account_id = NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'لا يُفعَّل الليميت لحساب بلا عملات.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER accounts_features_guard BEFORE INSERT OR UPDATE OF supports_limits ON accounts
  FOR EACH ROW EXECUTE FUNCTION accounts_features_guard();

-- ───────────── الليميت يتبع الخاصية لا النوع ─────────────
CREATE OR REPLACE FUNCTION account_limit_settings_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (SELECT a.supports_limits FROM accounts a WHERE a.id = NEW.account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD029', MESSAGE = 'هذا الحساب لا يدعم الليميت.';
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

-- ───────────── البطاقات والربط يتبعان الخاصية لا النوع ─────────────
CREATE OR REPLACE FUNCTION cards_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id <> OLD.account_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'البطاقة لا تُنقل إلى حساب آخر.';
  END IF;
  IF NOT (SELECT a.supports_cards FROM accounts a WHERE a.id = NEW.account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'هذا الحساب لا يدعم البطاقات.';
  END IF;
  NEW.holder_name := btrim(regexp_replace(NEW.holder_name, '\s+', ' ', 'g'));
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION card_links_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT p.type FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.paypal_account_id) <> 'PAYPAL' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'الربط مع حسابات PayPal فقط.';
  END IF;
  IF NEW.receive_account_id IS NOT NULL
     AND NOT (SELECT a.supports_cards FROM accounts a WHERE a.id = NEW.receive_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'هذا الحساب لا يدعم البطاقات.';
  END IF;
  IF NEW.card_id IS NOT NULL
     AND NOT (SELECT a.supports_cards FROM cards c JOIN accounts a ON a.id = c.account_id WHERE c.id = NEW.card_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'هذا الحساب لا يدعم البطاقات.';
  END IF;
  RETURN NEW;
END;
$$;

-- ───────────── ملاحظة واحدة لكل حساب ─────────────
-- صفحة الحساب تعرض الملاحظات نصاً واحداً يُعدَّل. تُدمج ملاحظات الحساب في أقدمها:
-- نص كل ملاحظة كاملاً بلا حذف، بترتيب تاريخها، كل واحدة في سطر.
CREATE TEMP TABLE merged_notes ON COMMIT DROP AS
SELECT account_id,
       string_agg(body, E'\n' ORDER BY created_at, id) AS body,
       (array_agg(id ORDER BY created_at, id))[1] AS keep_id
FROM account_notes
GROUP BY account_id
HAVING count(*) > 1;

UPDATE account_notes n SET body = m.body FROM merged_notes m WHERE n.id = m.keep_id;
DELETE FROM account_notes n USING merged_notes m WHERE n.account_id = m.account_id AND n.id <> m.keep_id;

ALTER TABLE account_notes ADD CONSTRAINT account_notes_one_per_account UNIQUE (account_id);
