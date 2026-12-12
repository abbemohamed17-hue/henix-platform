-- F4: language chosen per user. English stays the default for everyone; Somali comes back as a
-- choice and Swahili is added. Existing profiles keep the language they have ('en' since 0010).

-- New enum value. It is not used anywhere else in this file (Postgres does not allow using a new
-- enum value in the same transaction that adds it).
alter type public.app_locale add value if not exists 'sw';

-- A user changes only their own language. Refuses anonymous callers and switched-off logins
-- instead of silently doing nothing.
create or replace function public.set_my_locale(p_locale public.app_locale) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_locale is null then raise exception 'not allowed'; end if;
  update public.profiles set locale = p_locale where id = auth.uid() and is_active;
  if not found then raise exception 'not allowed'; end if;
end $$;

revoke all on function public.set_my_locale(public.app_locale) from public, anon;
grant execute on function public.set_my_locale(public.app_locale) to authenticated;
