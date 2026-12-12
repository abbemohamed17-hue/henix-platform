-- 0059 Inbox: one list of everything that comes in from outside, for the owner (and the sales clerk).
--
-- What lands here (one row per request, newest first):
--   order        : a customer sent an order from the web shop, an order link or their customer page
--                  (orders.channel = 'link'); done by itself when staff confirm or cancel the order
--   signup       : a new customer signed up on the web shop (WhatsApp sign-up)
--   page_request : a known customer asked for their page again; done by itself when staff send it
--   enquiry      : a question from the contact form on the website (price, delivery, other)
--   support      : a complaint or problem from the contact form
--   email        : an email forwarded from the branch mailbox to the inbox webhook
--
-- * Rows are made by triggers and by the service-key functions below. Staff never insert or edit a
--   row directly: they change the status with set_inbox_status() (new -> open -> done, or back).
-- * Owner reads every kind of the branches they can open. The sales clerk reads everything except
--   email (the mailbox can hold private mail). Nobody else reads the inbox.
-- * Contact form and email text is stored as plain text and shown as text, never as HTML.

create table public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  kind text not null check (kind in ('order', 'signup', 'page_request', 'enquiry', 'support', 'email')),
  status text not null default 'new' check (status in ('new', 'open', 'done')),
  from_name text check (from_name is null or length(from_name) <= 120),
  from_phone text check (from_phone is null or length(from_phone) <= 40),
  from_email text check (from_email is null or length(from_email) <= 200),
  subject text check (subject is null or length(subject) <= 300),
  body text check (body is null or length(body) <= 20000),
  customer_id uuid references public.customers(id),
  order_id uuid references public.orders(id),
  external_id text check (external_id is null or length(external_id) <= 300), -- email Message-ID, stops doubles
  handled_by uuid,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, external_id)
);
create index on public.inbox_items (branch_id, created_at desc);
create index on public.inbox_items (branch_id, status) where status <> 'done';
create index on public.inbox_items (order_id) where order_id is not null;
create index on public.inbox_items (customer_id) where customer_id is not null;

alter table public.inbox_items enable row level security;
create policy inbox_read on public.inbox_items for select to authenticated
  using (public.auth_can(array['owner']::public.app_role[], branch_id)
         or (kind <> 'email' and public.auth_can(array['sales_clerk']::public.app_role[], branch_id)));
revoke all on public.inbox_items from anon;
revoke insert, update, delete, truncate on public.inbox_items from authenticated;

-- Staff: change the status of one row (open = someone is on it, done = answered).
create or replace function public.set_inbox_status(p_item uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.inbox_items;
begin
  if p_status not in ('new', 'open', 'done') then raise exception 'unknown status'; end if;
  select * into v from public.inbox_items where id = p_item;
  if v.id is null or not (public.auth_can(array['owner']::public.app_role[], v.branch_id)
         or (v.kind <> 'email' and public.auth_can(array['sales_clerk']::public.app_role[], v.branch_id))) then
    raise exception 'not allowed';
  end if;
  update public.inbox_items
     set status = p_status,
         handled_by = case when p_status = 'new' then null else auth.uid() end,
         handled_at = case when p_status = 'new' then null else now() end
   where id = p_item;
end $$;
revoke all on function public.set_inbox_status(uuid, text) from public, anon;
grant execute on function public.set_inbox_status(uuid, text) to authenticated;

-- Staff: mark every unread row of the branch as seen (status open), e.g. after reading the list.
create or replace function public.mark_inbox_seen(p_branch uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.auth_can(array['owner', 'sales_clerk']::public.app_role[], p_branch) then raise exception 'not allowed'; end if;
  update public.inbox_items set status = 'open', handled_by = auth.uid(), handled_at = now()
   where branch_id = p_branch and status = 'new'
     and (kind <> 'email' or public.auth_can(array['owner']::public.app_role[], p_branch));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.mark_inbox_seen(uuid) from public, anon;
grant execute on function public.mark_inbox_seen(uuid) to authenticated;

-- Triggers ----------------------------------------------------------------------------------------

-- A public order (web shop, order link, customer page) lands in the inbox.
create or replace function public._inbox_on_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare cu public.customers;
begin
  if new.channel <> 'link' then return new; end if;
  select * into cu from public.customers where id = new.customer_id;
  insert into public.inbox_items (branch_id, kind, from_name, from_phone, subject, customer_id, order_id)
  values (new.branch_id, 'order', left(cu.name, 120), left(cu.phone, 40), 'Order ' || new.number, cu.id, new.id);
  return new;
end $$;
create trigger inbox_on_order after insert on public.orders
  for each row execute function public._inbox_on_order();

-- When staff confirm or cancel the order, its inbox row is done.
create or replace function public._inbox_order_handled() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'new' and new.status <> 'new' then
    update public.inbox_items set status = 'done', handled_by = coalesce(handled_by, auth.uid()), handled_at = coalesce(handled_at, now())
     where order_id = new.id and kind = 'order' and status <> 'done';
  end if;
  return new;
end $$;
create trigger inbox_order_handled after update of status on public.orders
  for each row execute function public._inbox_order_handled();

-- A self sign-up (registered_at set on insert) and a known number asking for its page again.
create or replace function public._inbox_on_customer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.registered_at is not null then
      insert into public.inbox_items (branch_id, kind, from_name, from_phone, subject, body, customer_id)
      values (new.branch_id, 'signup', left(new.name, 120), left(new.phone, 40), 'New customer signed up',
              nullif(concat_ws(' · ', case when new.location is not null then 'Area: ' || new.location end), ''), new.id);
    end if;
  elsif new.link_requested_at is not null and new.link_requested_at is distinct from old.link_requested_at then
    insert into public.inbox_items (branch_id, kind, from_name, from_phone, subject, customer_id)
    values (new.branch_id, 'page_request', left(new.name, 120), left(new.phone, 40), 'Asks for their customer page', new.id);
  elsif new.link_requested_at is null and old.link_requested_at is not null then
    update public.inbox_items set status = 'done', handled_by = coalesce(handled_by, auth.uid()), handled_at = coalesce(handled_at, now())
     where customer_id = new.id and kind = 'page_request' and status <> 'done';
  end if;
  return new;
end $$;
create trigger inbox_on_customer_insert after insert on public.customers
  for each row execute function public._inbox_on_customer();
create trigger inbox_on_customer_update after update of link_requested_at on public.customers
  for each row execute function public._inbox_on_customer();

-- Public functions (service key only) --------------------------------------------------------------

-- Contact form on the website / shop: a question or a problem. Name and a phone or email are needed.
create or replace function public.public_inbox_message(p_code text, p_topic text, p_name text, p_phone text,
                                                       p_email text, p_message text)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_phone text := public.normalize_phone(p_phone); v_email text := lower(trim(coalesce(p_email, '')));
        v_kind text; v_customer uuid;
begin
  select id into v_branch from public.branches where code = upper(coalesce(p_code, '')) and is_active;
  if v_branch is null then raise exception 'shop not found' using errcode = 'P0001'; end if;
  if coalesce(trim(p_name), '') = '' or length(trim(p_name)) > 80 then
    raise exception 'please write your name' using errcode = 'P0001';
  end if;
  if v_email = '' then v_email := null; end if;
  if v_email is not null and (length(v_email) > 200 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'please check the email address' using errcode = 'P0001';
  end if;
  if v_phone is not null and (length(v_phone) < 9 or length(v_phone) > 16) then
    raise exception 'please write your WhatsApp number' using errcode = 'P0001';
  end if;
  if v_phone is null and v_email is null then
    raise exception 'please write your WhatsApp number' using errcode = 'P0001';
  end if;
  if coalesce(trim(p_message), '') = '' or length(p_message) > 2000 then
    raise exception 'please write your message' using errcode = 'P0001';
  end if;
  v_kind := case when p_topic = 'support' then 'support' else 'enquiry' end;
  if v_phone is not null then
    select id into v_customer from public.customers
     where branch_id = v_branch and not is_walk_in and public.normalize_phone(phone) = v_phone order by created_at limit 1;
  end if;
  insert into public.inbox_items (branch_id, kind, from_name, from_phone, from_email, subject, body, customer_id)
  values (v_branch, v_kind, trim(p_name), v_phone, v_email,
          case p_topic when 'price' then 'Price question' when 'delivery' then 'Delivery question'
                       when 'support' then 'Problem or complaint' else 'Question' end,
          trim(p_message), v_customer);
end $$;
revoke execute on function public.public_inbox_message(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.public_inbox_message(text, text, text, text, text, text) to service_role;

-- An email forwarded to the branch inbox webhook (/api/inbox/email). The same Message-ID twice is
-- stored once. Returns false for a double.
create or replace function public.inbox_receive_email(p_code text, p_from_name text, p_from_email text,
                                                      p_subject text, p_body text, p_message_id text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_email text := lower(trim(coalesce(p_from_email, ''))); n int;
begin
  select id into v_branch from public.branches where code = upper(coalesce(p_code, '')) and is_active;
  if v_branch is null then raise exception 'branch not found' using errcode = 'P0001'; end if;
  if v_email = '' then v_email := null; end if;
  insert into public.inbox_items (branch_id, kind, from_name, from_email, subject, body, external_id)
  values (v_branch, 'email', nullif(left(trim(coalesce(p_from_name, '')), 120), ''), left(v_email, 200),
          coalesce(nullif(left(trim(coalesce(p_subject, '')), 300), ''), '(no subject)'),
          left(coalesce(p_body, ''), 20000), nullif(left(trim(coalesce(p_message_id, '')), 300), ''))
  on conflict (branch_id, external_id) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.inbox_receive_email(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_receive_email(text, text, text, text, text, text) to service_role;

-- Requests that came in before the inbox existed: open public orders and open page requests.
insert into public.inbox_items (branch_id, kind, from_name, from_phone, subject, customer_id, order_id, created_at)
select o.branch_id, 'order', left(cu.name, 120), left(cu.phone, 40), 'Order ' || o.number, cu.id, o.id, o.created_at
  from public.orders o join public.customers cu on cu.id = o.customer_id
 where o.channel = 'link' and o.status = 'new';
insert into public.inbox_items (branch_id, kind, from_name, from_phone, subject, customer_id, created_at)
select branch_id, 'page_request', left(name, 120), left(phone, 40), 'Asks for their customer page', id, link_requested_at
  from public.customers where link_requested_at is not null;

-- trigger functions are never called directly
revoke execute on function public._inbox_on_order(), public._inbox_order_handled(), public._inbox_on_customer()
  from public, anon, authenticated;
