-- A count that does not match what was sent becomes a fault report of its own kind.
alter table public.fault_reports drop constraint fault_reports_category_check;
alter table public.fault_reports add constraint fault_reports_category_check
  check (category in ('machine', 'vehicle', 'building', 'electrical', 'material', 'delivery', 'other'));
