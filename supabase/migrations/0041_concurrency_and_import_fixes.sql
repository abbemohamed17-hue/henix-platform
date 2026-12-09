-- 0041: post_batch serialized per branch+material (no over-consumption); a loading sheet that is
-- already a receipt cannot be imported again.

create or replace function public.post_batch(p_batch uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.batches;
  v_in record; v_lot record; v_mat record;
  v_need int; v_take int; v_cost numeric := 0; v_have int;
  v_lot_id uuid; v_currency text; v_cpb bigint;
begin
  select * into v from public.batches where id = p_batch for update;
  if v.id is null then raise exception 'batch not found'; end if;
  perform public.require_role(array['owner', 'production_operator']::public.app_role[], v.branch_id);
  if v.status = 'posted' then return p_batch; end if;
  if not exists (select 1 from public.batch_inputs where batch_id = p_batch) then
    raise exception 'add the raw materials used';
  end if;
  select currency into v_currency from public.branches where id = v.branch_id;

  -- Serialize per branch + material (stable order, so two batches cannot deadlock). Everything
  -- below is read after the lock, so a batch that waited sees what the winner took.
  for v_mat in select distinct material_id from public.batch_inputs where batch_id = p_batch order by material_id loop
    perform pg_advisory_xact_lock(hashtextextended(v.branch_id::text || v_mat.material_id::text, 0));
  end loop;

  for v_in in select bi.*, m.name from public.batch_inputs bi join public.materials m on m.id = bi.material_id
              where bi.batch_id = p_batch order by m.name loop
    select coalesce(sum(qty_kg), 0) into v_have from public.stock_moves
     where branch_id = v.branch_id and item_type = 'raw' and material_id = v_in.material_id;
    if v_have < v_in.qty_kg then
      raise exception 'not enough % in store: % kg needed, % kg there', v_in.name, v_in.qty_kg, v_have;
    end if;
    v_need := v_in.qty_kg;
    for v_lot in
      select d.id, d.price_per_kg_minor, s.kg_left from public.deliveries d
      join lateral (select sum(m.qty_kg)::int as kg_left from public.stock_moves m where m.delivery_id = d.id) s on true
      where d.branch_id = v.branch_id and d.material_id = v_in.material_id and d.status = 'accepted' and s.kg_left > 0
      order by d.received_on, d.created_at
      for update of d
    loop
      exit when v_need = 0;
      v_take := least(v_need, v_lot.kg_left);
      insert into public.stock_moves (branch_id, item_type, material_id, delivery_id, qty_kg, reason, ref_table, ref_id)
      values (v.branch_id, 'raw', v_in.material_id, v_lot.id, -v_take, 'consume', 'batches', p_batch);
      v_cost := v_cost + v_take::numeric * coalesce(v_lot.price_per_kg_minor, 0);
      v_need := v_need - v_take;
    end loop;
    if v_need > 0 then raise exception 'not enough % in store', v_in.name; end if;
  end loop;

  v_cpb := round(v_cost / v.bags_out)::bigint;
  insert into public.finished_lots (branch_id, product_id, lot_no, batch_no, received_on, bags_initial,
                                    cost_per_bag_minor, currency, batch_id)
  values (v.branch_id, v.product_id, v.number, v.number, v.produced_on, v.bags_out, v_cpb, v_currency, v.id)
  returning id into v_lot_id;
  insert into public.stock_moves (branch_id, product_id, lot_id, qty_bags, reason, ref_table, ref_id)
  values (v.branch_id, v.product_id, v_lot_id, v.bags_out, 'produce', 'batches', p_batch);

  perform set_config('henix.deciding', '1', true);
  update public.batches set status = 'posted', finished_lot_id = v_lot_id, cost_per_bag_minor = v_cpb,
    posted_by = auth.uid(), posted_at = now() where id = p_batch;
  perform set_config('henix.deciding', '', true);
  return p_batch;
end $$;

create or replace function public.create_receipt_from_import(p_batch uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_batch public.import_batches;
  v_receipt uuid;
  v_row jsonb;
  v_first jsonb;
  v_currency text;
  v_bad int := 0;
  v_dup record;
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

  -- The same loading sheet may already be a receipt (ship_to_branch makes one, or an earlier import did).
  if nullif(trim(coalesce(v_first ->> 'waybill_ref', '')), '') is not null then
    select id, number into v_dup from public.receipts
     where branch_id = v_batch.branch_id and lower(trim(waybill_ref)) = lower(trim(v_first ->> 'waybill_ref'))
     order by created_at limit 1;
    if v_dup.id is not null then
      raise exception 'This loading sheet % is already receipt %', trim(v_first ->> 'waybill_ref'), v_dup.number;
    end if;
  end if;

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
