-- 0045: staff and login guards.
--  1. The last active owner can never be switched off, demoted or deleted (company-wide).
--  2. Turning a staff row off turns the linked login off; moving a staff row moves the login's branch.
--  3. Staff numbers: auto numbers skip numbers already taken; a number never changes and staff rows are never deleted.
--  4. rate_limit_hit takes a lock per key so parallel tries cannot all slip under the limit.

-- ---------------------------------------------------------------- 1. last active owner
create or replace function public.profiles_keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.is_active) then
    perform pg_advisory_xact_lock(hashtext('owners'));
    if not exists (select 1 from public.profiles p
                    where p.role = 'owner' and p.is_active and p.id <> old.id) then
      raise exception 'There must always be one active owner. Make someone else an owner first.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.profiles_keep_an_owner() from public, anon, authenticated;
drop trigger if exists profiles_keep_an_owner on public.profiles;
create trigger profiles_keep_an_owner before update or delete on public.profiles
  for each row execute function public.profiles_keep_an_owner();

-- ---------------------------------------------------------------- 2. staff row drives the login
create or replace function public.staff_sync_login() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.is_active and not new.is_active then
    update public.profiles set is_active = false where staff_id = new.id and is_active;
  end if;
  if new.branch_id is distinct from old.branch_id then
    -- owners and accountants have no fixed branch (null): leave those alone
    update public.profiles set branch_id = new.branch_id
     where staff_id = new.id and branch_id is not null and role not in ('owner', 'accountant');
  end if;
  return new;
end $$;
revoke execute on function public.staff_sync_login() from public, anon, authenticated;
drop trigger if exists staff_sync_login on public.staff;
create trigger staff_sync_login after update on public.staff
  for each row when (old.is_active is distinct from new.is_active or old.branch_id is distinct from new.branch_id)
  execute function public.staff_sync_login();

-- ---------------------------------------------------------------- 3. staff numbers
create or replace function public.staff_set_number() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.staff_no is null or new.staff_no = '' then
    -- a number typed by hand may be ahead of the counter: advance until a free one comes up
    loop
      new.staff_no := public.next_doc_number(null, 'EMP');
      exit when not exists (select 1 from public.staff where staff_no = new.staff_no);
    end loop;
  end if;
  return new;
end $$;

create or replace function public.staff_no_fixed() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.staff_no is distinct from old.staff_no then
    if upper(new.staff_no) = upper(old.staff_no) then
      new.staff_no := old.staff_no;
    else
      raise exception 'A staff number cannot be changed once it is given.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.staff_no_fixed() from public, anon, authenticated;
drop trigger if exists staff_no_fixed on public.staff;
create trigger staff_no_fixed before update on public.staff
  for each row execute function public.staff_no_fixed();

create or replace function public.staff_no_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Staff rows are never deleted: switch the person off instead, so the number is never reused.';
end $$;
revoke execute on function public.staff_no_delete() from public, anon, authenticated;
drop trigger if exists staff_no_delete on public.staff;
create trigger staff_no_delete before delete on public.staff
  for each row execute function public.staff_no_delete();

-- ---------------------------------------------------------------- 4. rate limit under parallel load
create or replace function public.rate_limit_hit(p_key text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  perform pg_advisory_xact_lock(hashtext('rate:' || p_key));
  delete from public.rate_limit_hits where at < now() - interval '1 day';
  select count(*) into v_count from public.rate_limit_hits
   where key = p_key and at > now() - make_interval(secs => p_window_seconds);
  if v_count >= p_max then return false; end if;
  insert into public.rate_limit_hits (key) values (p_key);
  return true;
end $$;
revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
