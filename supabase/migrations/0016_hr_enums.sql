-- Phase 6 (HR module): the hr role and the accountant's payroll tick.
alter type public.app_role add value if not exists 'hr';
alter type public.app_permission add value if not exists 'payroll';
