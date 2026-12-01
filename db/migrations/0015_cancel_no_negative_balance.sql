-- 0015: يُرفض إلغاء أي عملية إذا كان سيجعل رصيد أي حساب سالباً (قرار 01/12/2026).
-- التصحيح: تسجيل الحركة الناقصة أو الحوالة الصحيحة أولاً، أو إلغاء العمليات التي خرجت من الرصيد قبلها.
--
-- الفحص على العملية كلها بعد عكس كل حركاتها، لا على كل حركة وحدها:
-- حوالة دخلت وخرجت من الحساب نفسه تُلغى بلا مشكلة لأن أثرها الصافي على الحساب لا يُنزله تحت الصفر.
-- الحسابات تُقفل (بترتيب ثابت) قبل الإلغاء، بنفس قفل transfers_validate، فلا تسبقه حركة خروج متزامنة.

CREATE OR REPLACE FUNCTION operation_groups_cascade_cancel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_before jsonb := '{}'::jsonb;
  v_side   record;
  v_after  numeric(18,4);
BEGIN
  IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
    -- أرصدة حسابات العملية قبل الإلغاء، مع قفل صفوفها
    FOR v_side IN
      SELECT ac.id
      FROM account_currencies ac
      WHERE ac.id IN (
        SELECT unnest(ARRAY[t.source_account_currency_id, t.destination_account_currency_id])
        FROM transfers t WHERE t.group_id = NEW.id AND t.cancelled_at IS NULL
      )
      ORDER BY ac.id
      FOR UPDATE OF ac
    LOOP
      v_before := v_before || jsonb_build_object(
        v_side.id::text,
        (SELECT b.balance FROM v_account_currency_balances b WHERE b.account_currency_id = v_side.id));
    END LOOP;

    UPDATE transfers t
    SET cancelled_at = NEW.cancelled_at, cancelled_by = NEW.cancelled_by, cancel_reason = NEW.cancel_reason
    WHERE t.group_id = NEW.id AND t.cancelled_at IS NULL;

    -- بعد عكس أثر كل الحركات: لا حساب نزل رصيده بالإلغاء إلى ما تحت الصفر
    FOR v_side IN
      SELECT ac.id, ac.currency, p.name || ' – ' || a.name AS title
      FROM account_currencies ac
      JOIN accounts a ON a.id = ac.account_id
      JOIN providers p ON p.id = a.provider_id
      WHERE v_before ? ac.id::text
      ORDER BY ac.id
    LOOP
      SELECT b.balance INTO v_after FROM v_account_currency_balances b WHERE b.account_currency_id = v_side.id;
      IF v_after < 0 AND v_after < (v_before ->> v_side.id::text)::numeric THEN
        RAISE EXCEPTION USING ERRCODE = 'MD023',
          MESSAGE = 'لا يمكن إلغاء هذه العملية لأنها تجعل رصيد «' || v_side.title || '» سالباً (−'
                    || btrim(to_char(abs(v_after), '999,999,999,999,990.00')) || ' ' || v_side.currency
                    || '). سجّل أولاً الحركة الناقصة أو الحوالة الصحيحة، أو ألغِ العمليات التي خرجت من هذا الرصيد.';
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
