-- Private Storage bucket for the original loading-sheet files. Only the server (service
-- key) reads and writes it, so no storage policies are given to app users.
-- Guarded so the local test database (which has no storage schema) can run it too.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('imports', 'imports', false, 5242880)
    on conflict (id) do nothing;
  end if;
end $$;
