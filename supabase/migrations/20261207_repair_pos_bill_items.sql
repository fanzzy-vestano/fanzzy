-- Restore confirmed historical POS item details without inferring or changing stock.
begin;
create or replace function public.repair_pos_bill_items(p_order_id text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  orders jsonb; bill jsonb; bill_index integer; matches integer; entry jsonb;
  product public.products%rowtype; variants jsonb; options jsonb; chosen jsonb;
  snapshots jsonb := '[]'::jsonb; snapshot jsonb; option_index integer; option_name text;
  quantity integer; unit_price bigint; subtotal bigint := 0; discount bigint; total bigint; image text;
begin
  if coalesce(p_order_id,'') !~ '^#FZ-POS-[A-Za-z0-9-]{6,80}$'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'A POS bill and its complete item details are required';
  end if;
  perform pg_advisory_xact_lock(7192026,1019);
  select value::jsonb into orders from public.store_settings where key='orders' for update;
  select count(*) into matches from jsonb_array_elements(orders) o where o->>'id'=p_order_id;
  if matches<>1 then raise exception 'The saved POS bill was not found or is ambiguous'; end if;
  select value,(ordinality-1)::integer into bill,bill_index from jsonb_array_elements(orders) with ordinality where value->>'id'=p_order_id;
  total := fanzzy_private.money(bill->>'total');
  if bill->>'paymentStatus' is distinct from 'paid' or bill->>'paymentMethod' is distinct from 'online'
    or bill->>'posPaymentMethod' is distinct from 'UPI' or bill->>'status'='Cancelled'
    or bill->>'refundStatus' in ('Completed','Refunded')
    or not exists(select 1 from fanzzy_private.payments p where p.order_id=p_order_id
      and p.payment_id=bill->>'razorpayPaymentId' and p.provider_order_id=bill->>'razorpayOrderId' and p.amount=total) then
    raise exception 'Confirm the captured POS payment before restoring its items';
  end if;
  select coalesce(value::jsonb,'{}'::jsonb) into variants from public.store_settings where key='product_variants';
  variants := coalesce(variants,'{}'::jsonb);
  for entry in select value from jsonb_array_elements(p_items) loop
    if coalesce(entry->>'quantity','') !~ '^[1-9][0-9]{0,2}$' then raise exception 'Enter a valid ordered quantity'; end if;
    quantity := (entry->>'quantity')::integer;
    select * into product from public.products where sku=entry->>'productId';
    if not found then raise exception 'The selected product no longer exists'; end if;
    options := variants->product.sku;
    if options is null then
      select value into options from jsonb_each(variants) e
        where regexp_replace(lower(e.key),'[^a-z0-9]','','g')=regexp_replace(lower(product.sku),'[^a-z0-9]','','g') limit 1;
    end if;
    options := coalesce(options,'[]'::jsonb);
    if jsonb_typeof(options)<>'array' then raise exception 'The saved product options are invalid'; end if;
    chosen := null; option_index := null; option_name := null;
    if jsonb_array_length(options)>0 then
      if coalesce(entry->>'variantIndex','') !~ '^[0-9]{1,3}$' then raise exception 'Select the exact ordered option'; end if;
      option_index := (entry->>'variantIndex')::integer;
      if option_index>=jsonb_array_length(options) then raise exception 'The selected option no longer exists'; end if;
      chosen := options->option_index;
      option_name := coalesce(nullif(trim(chosen->>'name'),''),nullif(trim(chosen->>'size'),''),'Option '||(option_index+1));
    elsif entry ? 'variantIndex' then raise exception 'This product has no such option';
    end if;
    unit_price := fanzzy_private.money(coalesce(nullif(trim(entry->>'price'),''),chosen->>'price',product.price::text));
    if unit_price is null or unit_price<0 then raise exception 'Enter the original item price'; end if;
    subtotal := subtotal + unit_price * quantity;
    image := coalesce(nullif(chosen->>'image',''),product.image);
    snapshot := jsonb_strip_nulls(jsonb_build_object('productId',product.sku,'productName',product.name,
      'name',product.name||case when option_name is null then '' else ' · '||option_name end,
      'quantity',quantity,'price','₹'||case when unit_price%100=0 then (unit_price/100)::text else to_char(unit_price::numeric/100,'FM999999999990.00') end,
      'image',image,'variantName',option_name,'variantImage',case when chosen is not null then image end,
      'variantIndex',option_index,'size',nullif(chosen->>'size','')));
    snapshots := snapshots || jsonb_build_array(snapshot);
  end loop;
  discount := coalesce(fanzzy_private.money(bill->>'couponDiscount'),0);
  if discount<0 or subtotal-discount<>total then raise exception 'Items and discount must match the captured bill total'; end if;
  if jsonb_array_length(coalesce(bill->'items','[]'::jsonb))>0 then
    if bill->'items'=snapshots then return jsonb_build_object('order',bill,'replayed',true,'inventoryPreserved',true); end if;
    raise exception 'This bill already has item details; reload Orders before changing it';
  end if;
  bill := bill || jsonb_build_object('items',snapshots,'orderDetailsRestoredAt',now(),'orderDetailsRestoreSource','admin_confirmation',
    'reconciliationReason',case when bill->>'inventoryAdjusted'='true' then 'pos_bill_restored' else 'inventory_review' end,
    'reconciliationNote','Ordered items restored from admin confirmation. Existing stock and payment records were preserved.');
  perform set_config('fanzzy.checkout_rpc','on',true);
  update public.store_settings set value=jsonb_set(orders,array[bill_index::text],bill)::text,updated_at=now() where key='orders';
  return jsonb_build_object('order',bill,'replayed',false,'inventoryPreserved',true);
end $$;
revoke all on function public.repair_pos_bill_items(text,jsonb) from public,anon,authenticated;
grant execute on function public.repair_pos_bill_items(text,jsonb) to service_role;
commit;
