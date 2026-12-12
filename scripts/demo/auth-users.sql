-- Demo logins for the separate DEMO database only (Supabase project "henix-demo").
-- Replace :DEMO_PASSWORD with the value of the Vercel env DEMO_PASSWORD before running;
-- the password is never committed. Run BEFORE seed-demo.sql (the profiles point at these ids).
do $$
declare pw text := ':DEMO_PASSWORD'; u record;
begin
  if pw like ':%' then raise exception 'set the demo password first'; end if;
  for u in select * from (values
      ('d0000000-0000-4000-8000-000000000001'::uuid, 'p252610000001@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000002'::uuid, 'p252610000002@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000003'::uuid, 'p252610000003@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000004'::uuid, 'accountant.demo@henix.app'),
      ('d0000000-0000-4000-8000-000000000005'::uuid, 'p254700000005@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000006'::uuid, 'p254700000006@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000007'::uuid, 'p254700000007@phone.henix.app'),
      ('d0000000-0000-4000-8000-000000000008'::uuid, 'p254700000008@phone.henix.app')) v(id, email) loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
            extensions.crypt(pw, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '')
    on conflict (id) do update set encrypted_password = excluded.encrypted_password;
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), u.id, u.id::text, 'email',
            jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now())
    on conflict do nothing;
  end loop;
end $$;
