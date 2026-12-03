-- 0029: صندوق USDT وصندوق الجنيه (المرحلة D5، قرارات 03/12/2026).
-- الصندوق دفتر يدوي فقط: يحسب متوسط سعر الشراء والربح من صفقات تُدخل يدوياً.
-- لا قيود في دفتر القيود، ولا ربط بحساب أو حوالة أو دين، ولا يغيّر أي رصيد.
-- الصفقة المحفوظة لا تُعدَّل: إلغاء مع سبب إلزامي ثم إدخال صفقة جديدة. الملغاة تبقى في السجل.
-- المعادلات كما في لوحتَي WeightedAvg.dc.html و Egp.dc.html بلا تغيير.

CREATE TABLE fund_deals (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  -- ترتيب الإضافة (يحسم ترتيب صفقات اليوم الواحد).
  seq           bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  fund          text NOT NULL CHECK (fund IN ('USDT', 'EGP')),
  deal_date     date NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('BUY', 'SELL')),
  -- المرسل / المستقبل: نص حر للعلم فقط.
  party         text NOT NULL DEFAULT '',
  -- الكمية: USDT في صندوق USDT، وجنيه في صندوق الجنيه.
  quantity      numeric(18,4) NOT NULL CHECK (quantity > 0),
  -- صندوق USDT: النسبة المئوية. صندوق الجنيه: سعر الصرف (جنيه لكل دولار).
  rate          numeric(14,4) NOT NULL,
  cancelled_at  timestamptz,
  cancelled_by  uuid REFERENCES users (id),
  cancel_reason text,
  created_by    uuid NOT NULL REFERENCES users (id) DEFAULT app_current_user_id(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fund_deals_egp_rate_positive CHECK (fund <> 'EGP' OR rate > 0)
);

CREATE INDEX fund_deals_by_fund ON fund_deals (fund, deal_date, seq);

-- لا حذف، والإلغاء بسبب إلزامي، والملغاة لا تُعدَّل.
SELECT enable_cancel_rules('fund_deals');

CREATE FUNCTION fund_deals_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- التعديل الوحيد المسموح هو الإلغاء (ويتحقق منه cancel_guard).
    IF NEW.cancelled_at IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'MD031',
        MESSAGE = 'الصفقة المحفوظة لا تُعدَّل. التصحيح بإلغائها مع ذكر السبب ثم إدخال صفقة جديدة.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.deal_date > (now() AT TIME ZONE 'Asia/Jerusalem')::date THEN
    RAISE EXCEPTION USING ERRCODE = 'MD031', MESSAGE = 'تاريخ الصفقة لا يكون في المستقبل.';
  END IF;
  NEW.party := btrim(regexp_replace(COALESCE(NEW.party, ''), '\s+', ' ', 'g'));
  RETURN NEW;
END;
$$;

CREATE TRIGGER fund_deals_guard BEFORE INSERT OR UPDATE ON fund_deals
  FOR EACH ROW EXECUTE FUNCTION fund_deals_guard();

-- ───────────── حساب الصندوق: يمرّ على الصفقات السارية بالترتيب المحاسبي ─────────────
-- صندوق USDT (لوحة WeightedAvg): الترتيب بالتاريخ، ثم الشراء قبل البيع في اليوم نفسه، ثم ترتيب الإضافة.
--   متوسط التكلفة = Σ(الكمية × النسبة) ÷ Σ(الكمية)، ويتغيّر بالشراء فقط.
--   ربح البيع = كمية البيع × (متوسط التكلفة − نسبة البيع) ÷ 100.
-- صندوق الجنيه (لوحة Egp): الترتيب بالتاريخ ثم ترتيب الإضافة.
--   قيمة الصفقة بالدولار = الجنيه ÷ سعر الصرف. الشراء يضيف للمخزون وتكلفته.
--   ربح البيع = قيمة البيع − تكلفة الكمية المباعة (بتكلفة الجنيه الواحد وقت البيع).
--   إذا نفد المخزون تنتهي دورته، والشراء التالي يبدأ دورة جديدة.
-- الحساب كله numeric بلا تقريب. التقريب عند العرض فقط.
CREATE FUNCTION fund_replay(p_fund text)
RETURNS TABLE (
  ord         integer,
  deal_id     uuid,
  usd         numeric,   -- الجنيه: قيمة الصفقة بالدولار
  sale        numeric,   -- الجنيه: قيمة البيع بالدولار
  cost_sold   numeric,   -- الجنيه: تكلفة الكمية المباعة
  pnl         numeric,   -- ربح البيع (USDT في صندوق USDT، دولار في صندوق الجنيه)
  avg_after   numeric,   -- USDT: متوسط النسبة. الجنيه: متوسط سعر الصرف (جنيه لكل دولار)
  stock_after numeric,   -- الرصيد/المخزون بعد الصفقة
  cost_after  numeric,   -- الجنيه: تكلفة المخزون بالدولار بعد الصفقة
  pnl_total   numeric,   -- مجموع الربح حتى هذه الصفقة
  deficit     boolean    -- بيع بأكثر من المتاح في تاريخه
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  d        record;
  v_stock  numeric := 0;
  v_avg    numeric := 0;
  v_cost   numeric := 0;
  v_total  numeric := 0;
  v_unit   numeric;
  v_new    numeric;
BEGIN
  ord := 0;
  FOR d IN
    SELECT f.id, f.kind, f.quantity, f.rate
    FROM fund_deals f
    WHERE f.fund = p_fund AND f.cancelled_at IS NULL
    ORDER BY f.deal_date,
             CASE WHEN p_fund = 'USDT' AND f.kind = 'SELL' THEN 1 ELSE 0 END,
             f.seq
  LOOP
    ord := ord + 1;
    deal_id := d.id;
    usd := NULL; sale := NULL; cost_sold := NULL; pnl := NULL;
    deficit := false;

    IF p_fund = 'USDT' THEN
      IF d.kind = 'BUY' THEN
        v_new := v_stock + d.quantity;
        v_avg := (v_stock * v_avg + d.quantity * d.rate) / v_new;
        v_stock := v_new;
      ELSE
        deficit := d.quantity > v_stock;
        pnl := d.quantity * (v_avg - d.rate) / 100;
        v_total := v_total + pnl;
        v_stock := greatest(0, v_stock - d.quantity);
      END IF;
      avg_after := v_avg;
      cost_after := NULL;
    ELSE
      usd := d.quantity / d.rate;
      IF d.kind = 'BUY' THEN
        v_stock := v_stock + d.quantity;
        v_cost := v_cost + usd;
        avg_after := v_stock / v_cost;
      ELSE
        deficit := d.quantity > v_stock;
        v_new := least(d.quantity, v_stock);             -- لا يُحتسب بيع يتجاوز المخزون
        v_unit := CASE WHEN v_stock > 0 THEN v_cost / v_stock ELSE 0 END;  -- تكلفة الجنيه الواحد بالدولار
        cost_sold := v_new * v_unit;
        sale := v_new / d.rate;
        pnl := sale - cost_sold;
        v_total := v_total + pnl;
        v_stock := v_stock - v_new;
        v_cost := greatest(0, v_cost - cost_sold);
        IF v_stock <= 0 THEN                             -- نهاية دورة المخزون
          v_stock := 0;
          v_cost := 0;
        END IF;
        avg_after := CASE WHEN v_unit > 0 THEN 1 / v_unit ELSE 0 END;
      END IF;
      cost_after := v_cost;
    END IF;

    stock_after := v_stock;
    pnl_total := v_total;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- ───────────── لا بيع بأكثر من المتاح في تاريخه، ولا إلغاء شراء تعتمد عليه مبيعات ─────────────
CREATE FUNCTION fund_deals_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  -- صفقات الصندوق الواحد تُفحص بالتتابع، فلا تمرّ صفقتان متزامنتان معاً.
  PERFORM pg_advisory_xact_lock(hashtext('fund_deals:' || NEW.fund));
  IF EXISTS (SELECT 1 FROM fund_replay(NEW.fund) r WHERE r.deficit) THEN
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION USING ERRCODE = 'MD031',
        MESSAGE = 'لا يمكن إلغاء هذا الشراء لأن عمليات بيع لاحقة تعتمد عليه.';
    ELSIF NEW.fund = 'USDT' THEN
      RAISE EXCEPTION USING ERRCODE = 'MD031',
        MESSAGE = 'مبلغ البيع أكبر من الرصيد المتاح في ذلك التاريخ.';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'MD031',
        MESSAGE = 'الكمية المباعة أكبر من المخزون المتاح في ذلك التاريخ.';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER fund_deals_check AFTER INSERT OR UPDATE ON fund_deals
  FOR EACH ROW EXECUTE FUNCTION fund_deals_check();

-- ───────────── التدقيق والصلاحيات ─────────────
CREATE TRIGGER fund_deals_audit AFTER INSERT OR UPDATE OR DELETE ON fund_deals
  FOR EACH ROW EXECUTE FUNCTION audit_row();

-- إضافة وإلغاء فقط: لا حذف.
GRANT SELECT, INSERT, UPDATE ON fund_deals TO madinah_app;
REVOKE ALL ON FUNCTION fund_replay(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fund_replay(text) TO madinah_app;
