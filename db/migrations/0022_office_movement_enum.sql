-- 0022: قيمة النوع الجديدة لقيود حركات المكاتب (المرحلة 4د-2).
-- في ملف مستقل: قيمة enum الجديدة لا تُستعمل داخل الـ transaction التي أضافتها. استعمالها في 0023.

ALTER TYPE ledger_source ADD VALUE 'OFFICE_MOVEMENT';
