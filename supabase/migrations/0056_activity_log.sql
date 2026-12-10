-- 0056 activity log: record actions that leave no row in any table, so the owner of the system
-- can see them in audit_log next to the trigger rows. Nothing visible changes for staff.
--   login          : a password or Google login succeeded
--   branch_switch  : the user opened another branch with the branch switch
--   share          : the user tapped a WhatsApp / share / PDF-share button (detail says where)
-- Rows go to audit_log with table_name = 'activity' and action = the kind.

create or replace function public.log_activity(p_kind text, p_branch uuid default null, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.auth_is_active() then raise exception 'not allowed'; end if;
  if p_kind not in ('login', 'branch_switch', 'share') then raise exception 'unknown kind'; end if;
  if p_detail is null or jsonb_typeof(p_detail) <> 'object' or length(p_detail::text) > 2000 then
    raise exception 'bad detail';
  end if;
  -- the branch must exist; an unknown id is stored as null rather than refused (logging never blocks)
  insert into public.audit_log (actor_id, branch_id, table_name, row_id, action, old, new)
  values (auth.uid(), (select id from public.branches where id = p_branch), 'activity', null, p_kind, null, p_detail);
end $$;

revoke all on function public.log_activity(text, uuid, jsonb) from public, anon;
grant execute on function public.log_activity(text, uuid, jsonb) to authenticated;
