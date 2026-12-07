-- Branch settings: the owner keeps each branch's contact details in one place. The web shop and
-- the customer pages show them, and the WhatsApp button can be switched off per branch.
alter table public.branches add column if not exists address text check (length(address) <= 200);
alter table public.branches add column if not exists email text check (length(email) <= 120);
alter table public.branches add column if not exists phone text check (length(phone) <= 30);
alter table public.branches add column if not exists whatsapp_enabled boolean not null default true;
alter table public.branches add constraint branches_whatsapp_len check (length(whatsapp_number) <= 30);

-- Contact block for public pages. WhatsApp is null when the branch switched the button off.
create or replace function public.public_branch_contact(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', b.code, 'name', b.name, 'address', b.address, 'email', b.email,
                            'phone', b.phone,
                            'whatsapp', case when b.whatsapp_enabled then b.whatsapp_number end)
  from public.branches b
  where b.code = upper(coalesce(p_code, '')) and b.is_active
$$;
revoke execute on function public.public_branch_contact(text) from public, anon, authenticated;
grant execute on function public.public_branch_contact(text) to service_role;
