-- The mill branch is called Nairobi (user request 2026-12-08). Code NGO and document numbers stay.
update public.branches set name = 'Nairobi' where code = 'NGO' and name = 'Ngong';
update public.branches set shop_title = replace(shop_title, 'Ngong', 'Nairobi') where code = 'NGO' and shop_title like '%Ngong%';
alter table public.receipts alter column from_location set default 'Nairobi';
-- Posted receipts are locked records and keep the name they were posted with.
update public.receipts set from_location = 'Nairobi' where from_location = 'Ngong' and status <> 'posted';

-- Imported loading sheets come from Nairobi.
create or replace function public.create_receipt_from_import(p_batch uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_batch public.import_batches;
  v_receipt uuid;
  v_row jsonb;
  v_first jsonb;
  v_currency text;
  v_bad int := 0;
begin
  select * into v_batch from public.import_batches where id = p_batch for update;
  if v_batch.id is null then raise exception 'import not found'; end if;
  perform public.require_role(array['owner','storekeeper']::public.app_role[], v_batch.branch_id);
  if v_batch.status = 'receipt_created' then return v_batch.receipt_id; end if;
  if v_batch.status = 'discarded' then raise exception 'import was discarded'; end if;

  select currency into v_currency from public.branches where id = v_batch.branch_id;

  for v_row in select * from jsonb_array_elements(v_batch.rows) loop
    continue when coalesce((v_row ->> 'skip')::boolean, false);
    if v_first is null then v_first := v_row; end if;
    if (v_row ->> 'product_id') is null
       or not exists (select 1 from public.products where id = (v_row ->> 'product_id')::uuid and is_active)
       or coalesce(v_row ->> 'bags', '') !~ '^[0-9]+$' or (v_row ->> 'bags')::int <= 0
       or coalesce(v_row ->> 'cost_minor', '0') !~ '^[0-9]+$' then
      v_bad := v_bad + 1;
    end if;
  end loop;

  if v_first is null then raise exception 'no rows to receive'; end if;
  if v_bad > 0 then raise exception '% row(s) still have errors: fix or skip them', v_bad; end if;

  insert into public.receipts (branch_id, received_on, from_location, truck_plate, driver_name,
                               waybill_ref, date_loaded, source, note)
  values (v_batch.branch_id, current_date, 'Nairobi', v_first ->> 'truck_plate', v_first ->> 'driver',
          v_first ->> 'waybill_ref', nullif(v_first ->> 'date_loaded', '')::date, 'import',
          'Import: ' || v_batch.file_name)
  returning id into v_receipt;

  insert into public.receipt_lines (receipt_id, branch_id, product_id, bags_expected, bags_received,
                                    cost_per_bag_minor, currency, batch_no)
  select v_receipt, v_batch.branch_id, (r ->> 'product_id')::uuid, (r ->> 'bags')::int,
         (r ->> 'bags')::int, coalesce((r ->> 'cost_minor')::bigint, 0),
         coalesce(nullif(r ->> 'currency', ''), v_currency), nullif(r ->> 'batch_no', '')
  from jsonb_array_elements(v_batch.rows) r
  where not coalesce((r ->> 'skip')::boolean, false);

  update public.import_batches set status = 'receipt_created', receipt_id = v_receipt where id = p_batch;
  return v_receipt;
end $$;
