-- 0058: remove the two one-off backup schemas made before go-live (abbe OK 2026-12-11).
-- demo_backup_20261208: the demo data removed on 2026-12-08 (63 tables).
-- sales_backup_20261209: the one test sale removed on 2026-12-09 (12 tables).
-- No live table, view or function refers to them. No-op where they do not exist (local, CI).
drop schema if exists demo_backup_20261208 cascade;
drop schema if exists sales_backup_20261209 cascade;
