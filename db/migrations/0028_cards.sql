-- 0028: البطاقات والربط (المرحلة C5، لوحة CardsLinks.dc.html).
--   cards:      بطاقات حسابات تطبيقات البطاقات (KAST و nsave). آخر 4 أرقام فقط: لا رقم كامل ولا CVV.
--   card_links: ربط بطاقة، أو حساب استلام الدولار لتطبيق بطاقات، مع حسابات PayPal فقط.
-- لا حركة مال هنا ولا قيود. البطاقة لا تُحذف: تُجعل «ملغاة» وتبقى (التطبيق بلا صلاحية DELETE).

CREATE TYPE card_kind   AS ENUM ('VIRTUAL', 'PHYSICAL');            -- افتراضية / فعلية
CREATE TYPE card_status AS ENUM ('ACTIVE', 'FROZEN', 'CANCELLED');  -- فعّالة / مجمّدة / ملغاة

CREATE TABLE cards (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id  uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  kind        card_kind NOT NULL,
  network     text NOT NULL CHECK (network IN ('Visa', 'Mastercard')),
  holder_name text NOT NULL CHECK (btrim(holder_name) <> ''),
  -- آخر 4 أرقام فقط
  last4       text NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
  exp_month   smallint NOT NULL CHECK (exp_month BETWEEN 1 AND 12),
  exp_year    smallint NOT NULL CHECK (exp_year BETWEEN 2000 AND 2099),
  status      card_status NOT NULL DEFAULT 'ACTIVE',
  created_by  uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cards_unique_in_account UNIQUE (account_id, network, last4)
);

CREATE FUNCTION cards_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id <> OLD.account_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'البطاقة لا تُنقل إلى حساب آخر.';
  END IF;
  IF (SELECT p.type FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.account_id) <> 'CARD_APP' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'البطاقات تُسجَّل لحسابات تطبيقات البطاقات فقط.';
  END IF;
  NEW.holder_name := btrim(regexp_replace(NEW.holder_name, '\s+', ' ', 'g'));
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER cards_guard BEFORE INSERT OR UPDATE ON cards
  FOR EACH ROW EXECUTE FUNCTION cards_guard();

-- الربط: طرفه بطاقة أو حساب استلام الدولار (حساب تطبيق البطاقات نفسه)، والطرف الآخر حساب PayPal.
CREATE TABLE card_links (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  card_id            uuid REFERENCES cards (id) ON DELETE CASCADE,
  receive_account_id uuid REFERENCES accounts (id) ON DELETE CASCADE,
  paypal_account_id  uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_by         uuid REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_links_one_side CHECK (num_nonnulls(card_id, receive_account_id) = 1)
);

CREATE UNIQUE INDEX card_links_card_once ON card_links (card_id, paypal_account_id) WHERE card_id IS NOT NULL;
CREATE UNIQUE INDEX card_links_receive_once ON card_links (receive_account_id, paypal_account_id) WHERE receive_account_id IS NOT NULL;

CREATE FUNCTION card_links_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT p.type FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.paypal_account_id) <> 'PAYPAL' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'الربط مع حسابات PayPal فقط.';
  END IF;
  IF NEW.receive_account_id IS NOT NULL
     AND (SELECT p.type FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = NEW.receive_account_id) <> 'CARD_APP' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD030', MESSAGE = 'حساب الاستلام المربوط يكون حساب تطبيق بطاقات.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER card_links_guard BEFORE INSERT OR UPDATE ON card_links
  FOR EACH ROW EXECUTE FUNCTION card_links_guard();

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER cards_audit AFTER INSERT OR UPDATE OR DELETE ON cards
  FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER card_links_audit AFTER INSERT OR UPDATE OR DELETE ON card_links
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- البطاقة: إضافة وتعديل فقط (لا حذف، تُجعل ملغاة). الربط يُضاف ويُزال.
GRANT SELECT, INSERT, UPDATE ON cards TO madinah_app;
GRANT SELECT, INSERT, DELETE ON card_links TO madinah_app;
