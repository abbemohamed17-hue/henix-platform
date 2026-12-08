-- Every login can change its own display name and job title on "My account".
-- Touches only the caller's own profile and the staff row it is linked to; role, branch,
-- phone and active flag cannot be changed this way. Staff changes are audited by the existing trigger.
create or replace function public.update_my_details(p_full_name text, p_title text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_staff uuid; v_name text := nullif(btrim(p_full_name), ''); v_title text := nullif(btrim(p_title), '');
begin
  if auth.uid() is null or not public.auth_is_active() then raise exception 'not allowed'; end if;
  if v_name is null then raise exception 'name required'; end if;
  if length(v_name) > 120 or length(coalesce(v_title, '')) > 120 then raise exception 'too long'; end if;
  update public.profiles set full_name = v_name where id = auth.uid() returning staff_id into v_staff;
  if v_staff is not null then
    update public.staff set full_name = v_name, title = v_title where id = v_staff;
  end if;
end $$;

revoke all on function public.update_my_details(text, text) from public, anon;
grant execute on function public.update_my_details(text, text) to authenticated;
