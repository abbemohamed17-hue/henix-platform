-- Logbook: write under a department; read filtered by branch, department and words.
alter table public.log_entries drop constraint log_entries_category_check;
alter table public.log_entries add constraint log_entries_category_check check (category in (
  'production', 'stock', 'sales', 'gate', 'machines', 'service', 'transport', 'maintenance',
  'safety', 'quality', 'office', 'people', 'other'));
