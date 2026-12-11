-- 0057: dates follow East Africa Time (UTC+3), the time in both Nairobi and Mogadishu.
-- Before this, current_date and ::date casts used UTC, so a sale, payment or expense made
-- between 00:00 and 03:00 local time was dated the previous day, while the app (todayLocal)
-- already uses EAT. Timestamps are stored unchanged (timestamptz); only the day boundary moves.
-- Applies to new connections; existing pooled connections pick it up when they reconnect.
do $$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'Africa/Nairobi');
end $$;
set timezone to 'Africa/Nairobi';

-- Supabase advisor auth_rls_initplan: evaluate auth.uid() once per query, not per row.
alter policy profiles_self_read on public.profiles
  using ((select auth_is_active()) and id = (select auth.uid()));
alter policy perms_self_read on public.profile_permissions
  using ((select auth_is_active()) and profile_id = (select auth.uid()));
