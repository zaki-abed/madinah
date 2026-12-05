-- 0033: قواعد التعديل من صفحة الحساب (القرار 29 في 05/12/2026).
-- لا يمس أي رصيد أو قيد.

-- الجهة لا تتغير بعد الإضافة (يحل محل «النقل إلى جهة أخرى لحساب بلا حركات»):
-- الحساب المضاف بجهة خاطئة وبلا حركات يُحذف ويُضاف من جديد.
CREATE FUNCTION accounts_provider_locked() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.provider_id <> OLD.provider_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD033', MESSAGE = 'الجهة لا تتغير بعد إضافة الحساب.';
  END IF;
  RETURN NEW;
END;
$$;

-- الاسم يبدأ بـ a0 ليسبق بقية Triggers الحساب، فتظهر هذه الرسالة أولاً.
CREATE TRIGGER a0_accounts_provider_locked BEFORE UPDATE OF provider_id ON accounts
  FOR EACH ROW EXECUTE FUNCTION accounts_provider_locked();

-- الوثائق للحساب الذي «يدعم الوثائق» فقط (القاعدة 43)، والوثيقة لا تُنقل إلى حساب آخر.
CREATE FUNCTION account_documents_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id <> OLD.account_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD033', MESSAGE = 'الوثيقة لا تُنقل إلى حساب آخر.';
  END IF;
  IF NOT (SELECT a.supports_documents FROM accounts a WHERE a.id = NEW.account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'MD033', MESSAGE = 'هذا الحساب لا يدعم الوثائق.';
  END IF;
  NEW.doc_type    := btrim(regexp_replace(NEW.doc_type, '\s+', ' ', 'g'));
  NEW.holder_name := btrim(regexp_replace(NEW.holder_name, '\s+', ' ', 'g'));
  NEW.note        := NULLIF(btrim(COALESCE(NEW.note, '')), '');
  RETURN NEW;
END;
$$;

CREATE TRIGGER account_documents_guard BEFORE INSERT OR UPDATE ON account_documents
  FOR EACH ROW EXECUTE FUNCTION account_documents_guard();
