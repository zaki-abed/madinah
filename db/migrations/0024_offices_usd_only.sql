-- 0024: حساب المكتب بالدولار فقط (قرار 02/12/2026، يحل محل USD · USDT · ILS · EUR في 0021).
-- يُفرض على المكاتب الجديدة. مكتب أُنشئ سابقاً بعملة أخرى يبقى بعملته، لأن عملة الحساب لا تتغير بعد الإنشاء
-- وكشفه مسجّل بها. الحسابات التي نستلم عليها ونسلّم منها تبقى بأي عملة، بسعر صرف يُكتب مع الحوالة.

CREATE FUNCTION offices_usd_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.currency <> 'USD' THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'حساب المكتب بالدولار فقط.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER offices_usd_only BEFORE INSERT ON offices
  FOR EACH ROW EXECUTE FUNCTION offices_usd_only();
