-- 0019: قيم الأنواع الجديدة لـ «توحيد الديون بالدولار» (المرحلة 4ج).
-- في ملف مستقل: قيمة enum الجديدة لا تُستعمل داخل الـ transaction التي أضافتها. استعمالها في 0020.

ALTER TYPE operation_kind ADD VALUE 'DEBT_UNIFY';
ALTER TYPE customer_debt_kind ADD VALUE 'UNIFY_OUT';
ALTER TYPE customer_debt_kind ADD VALUE 'UNIFY_IN';
ALTER TYPE ledger_source ADD VALUE 'DEBT_UNIFY';
