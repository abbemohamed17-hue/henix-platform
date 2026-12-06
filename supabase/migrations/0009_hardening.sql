-- Hardening after the Supabase security advisor run.
-- 1. Nobody who is not signed in may call any function in public.
--    (The public order page and invite page call the database with the service key.)
-- 2. Trigger functions are never called directly.
-- 3. Trigger guards get a fixed search_path.
-- 4. Views that read through RLS are closed to anon too.

revoke execute on all functions in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public, anon;

revoke execute on function
  public.audit_row(), public.staff_set_number(), public.receipt_set_number(),
  public.expense_defaults(), public.forbid_change(), public.receipt_guard(),
  public.receipt_line_guard(), public.stock_count_guard(), public.invoice_guard()
from authenticated;

alter function public.forbid_change() set search_path = public;
alter function public.receipt_guard() set search_path = public;
alter function public.receipt_line_guard() set search_path = public;
alter function public.stock_count_guard() set search_path = public;
alter function public.invoice_guard() set search_path = public;

revoke all on public.current_prices, public.stock_available, public.stock_by_lot,
  public.stock_by_product from anon;
