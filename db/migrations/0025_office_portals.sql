-- 0025: صفحة المكتب الخارجية (المرحلة 4هـ، لوحة OfficePortal.dc.html).
--   رابط للعرض فقط بلا كلمة مرور، يراه المكتب: رصيده وكشف حسابه بالصافي، بلا نسبة العمولة ولا المبلغ قبل الخصم.
--   • الرمز طويل وعشوائي (32 حرفاً، 122 بت): لا يُخمَّن. (قرار 02/12/2026، بدل 6 أحرف في اللوحة.)
--   • «رابط جديد» يبدّل الرمز فيتوقف القديم فوراً.
--   • «عرض الصفحة» يوقف الصفحة أو يفعّلها دون تغيير الرابط. إيقاف المكتب نفسه لا يوقف صفحته.
--   • في جدول مستقل عن offices: تسجيل «آخر زيارة» لا يمسّ بيانات المكتب ولا سجل التدقيق.

CREATE TABLE office_portals (
  office_id     uuid PRIMARY KEY REFERENCES offices (id) ON DELETE CASCADE,
  token         text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', ''),
  token_at      timestamptz NOT NULL DEFAULT now(),
  enabled       boolean NOT NULL DEFAULT true,
  last_visit_at timestamptz,
  CONSTRAINT office_portals_token_format CHECK (token ~ '^[0-9a-f]{32}$')
);

-- لكل مكتب صفحته: للمكاتب الموجودة، ولكل مكتب جديد عند إنشائه
INSERT INTO office_portals (office_id) SELECT id FROM offices;

CREATE FUNCTION offices_create_portal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO office_portals (office_id) VALUES (NEW.id);
  RETURN NULL;
END;
$$;

CREATE TRIGGER offices_create_portal AFTER INSERT ON offices
  FOR EACH ROW EXECUTE FUNCTION offices_create_portal();

-- الرمز تولّده القاعدة فقط، والرابط الجديد يصفّر «آخر زيارة» ويحدّث تاريخ الإنشاء.
CREATE FUNCTION office_portals_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.office_id <> OLD.office_id THEN
    RAISE EXCEPTION USING ERRCODE = 'MD028', MESSAGE = 'صفحة المكتب لا تُنقل إلى مكتب آخر.';
  END IF;
  IF NEW.token <> OLD.token THEN
    NEW.token         := replace(gen_random_uuid()::text, '-', '');
    NEW.token_at      := now();
    NEW.last_visit_at := NULL;
  ELSE
    NEW.token_at := OLD.token_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER office_portals_guard BEFORE UPDATE ON office_portals
  FOR EACH ROW EXECUTE FUNCTION office_portals_guard();

-- التدقيق: الرابط الجديد وإيقاف العرض وتفعيله. الزيارات لا تُسجَّل في سجل التدقيق.
CREATE TRIGGER office_portals_audit AFTER UPDATE ON office_portals
  FOR EACH ROW WHEN (OLD.token IS DISTINCT FROM NEW.token OR OLD.enabled IS DISTINCT FROM NEW.enabled)
  EXECUTE FUNCTION audit_row('office_id');

-- التطبيق يقرأ ويعدّل فقط. الإنشاء والحذف مع المكتب نفسه.
GRANT SELECT, UPDATE ON office_portals TO madinah_app;
