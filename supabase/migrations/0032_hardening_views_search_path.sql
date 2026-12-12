-- Security review 2026-12-07: anon never reads views; fixed search_path on the remaining functions.
revoke all on public.current_salaries, public.leave_balances, public.mill_stock_by_product, public.pay_by_month,
  public.raw_by_delivery, public.raw_stock, public.supplier_balances from anon;
alter function public.delivery_guard() set search_path = public;
alter function public.batch_guard() set search_path = public;
alter function public.recipe_guard() set search_path = public;
alter function public.leave_guard() set search_path = public;
alter function public.local_today() set search_path = public;
alter function public.leave_days(date, date) set search_path = public;
