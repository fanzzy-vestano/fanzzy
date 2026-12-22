create sequence if not exists public.purchase_order_number_seq;

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null unique default ('PO-' || to_char(now(),'YYYY') || '-' || nextval('public.purchase_order_number_seq')),
  status text not null default 'Draft' check (status in ('Draft','Pending Approval','Approved','Sent','Partially Received','Fully Received','Cancelled')),
  supplier_id text not null,
  supplier_type text not null default 'RD' check (supplier_type in ('RD','URD')),
  supplier jsonb not null,
  po_date date not null,
  expected_delivery date,
  delivery_address text not null,
  payment_terms text not null default '',
  notes text not null default '',
  terms text not null default '',
  shipping numeric(12,2) not null check (shipping >= 0),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.purchase_orders add column if not exists supplier_type text not null default 'RD' check (supplier_type in ('RD','URD'));

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_orders(id),
  position integer not null,
  sku text not null,
  product_name text not null,
  variant text not null default '',
  is_size boolean not null default false,
  unit text not null check (unit in ('Pieces','Pairs','Sets','Boxes')),
  quantity integer not null check (quantity between 1 and 10000),
  pieces_per_unit integer not null check (pieces_per_unit between 1 and 10000),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  discount_percent numeric(5,2) not null check (discount_percent between 0 and 100),
  gst_rate numeric(5,2) not null check (gst_rate between 0 and 100),
  recoverable_gst boolean not null default true,
  received integer not null default 0 check (received between 0 and quantity * pieces_per_unit),
  unique (purchase_order_id, sku, variant),
  unique (purchase_order_id, position)
);

create table if not exists public.purchase_order_history (
  id bigint generated always as identity primary key,
  purchase_order_id uuid not null references public.purchase_orders(id),
  status text not null,
  actor text not null,
  occurred_at timestamptz not null default now()
);
create index if not exists purchase_order_history_order_idx on public.purchase_order_history(purchase_order_id,id);

-- Standalone purchase documents retain their existing store setting and storage format.
create table if not exists public.purchase_order_entries (
  id uuid primary key,
  purchase_order_id uuid references public.purchase_orders(id),
  supplier_invoice_number text not null,
  invoice_date date not null,
  notes text not null default '',
  quantities jsonb not null,
  invoice_lines jsonb not null default '{}',
  invoice_shipping numeric(12,2) not null default 0,
  invoice_total numeric(14,2) not null default 0,
  variance_approved boolean not null default false,
  variance_reason text not null default '',
  actor text not null,
  received_at timestamptz not null default now()
);
alter table public.purchase_order_entries add column if not exists invoice_lines jsonb not null default '{}';
alter table public.purchase_order_entries add column if not exists invoice_shipping numeric(12,2) not null default 0;
alter table public.purchase_order_entries add column if not exists invoice_total numeric(14,2) not null default 0;
alter table public.purchase_order_entries add column if not exists variance_approved boolean not null default false;
alter table public.purchase_order_entries add column if not exists variance_reason text not null default '';
create index if not exists purchase_order_entries_order_idx on public.purchase_order_entries(purchase_order_id,received_at);

alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.purchase_order_history enable row level security;
alter table public.purchase_order_entries enable row level security;
revoke all on public.purchase_orders, public.purchase_order_items, public.purchase_order_history, public.purchase_order_entries from public, anon, authenticated;

create or replace function public.fanzzy_purchase_order(p_action text, p_id uuid, p_actor text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  po public.purchase_orders%rowtype;
  item public.purchase_order_items%rowtype;
  entry public.purchase_order_entries%rowtype;
  supplier_row jsonb; products jsonb; variants jsonb; sizes jsonb; types jsonb;
  raw_item jsonb; product public.products%rowtype; ordinal integer;
  allocation jsonb; inventory_line jsonb; receipt_id uuid; receipts jsonb; qty integer;
  costs jsonb; movements jsonb; cost_key text; prior_qty integer; prior_cost numeric;
  next_cost numeric; weighted jsonb; unit_amount numeric; discount numeric; taxable numeric; gst numeric;
  total_pieces bigint; current_total integer; next_status text; result jsonb;
  invoice_lines jsonb; invoice_line jsonb; invoice_qty integer; invoice_price numeric;
  invoice_discount numeric; invoice_gst numeric; invoice_shipping numeric; invoice_total numeric;
  invoice_calc numeric; expected_total numeric; expected_shipping numeric; variance_found boolean;
  variance_reason text; accepted_pieces integer;
  query_text text; page_number integer; rows_per_page integer := 20;
begin
  if coalesce(nullif(trim(p_actor),''),'') = '' then raise exception 'Admin identity required'; end if;
  if p_action = 'list' then
    query_text := left(coalesce(p_data->>'search',''),150);
    page_number := greatest(1,least(coalesce((p_data->>'page')::integer,1),10000));
    with filtered as (
      select o.* from public.purchase_orders o
      where (query_text='' or strpos(lower(o.po_number || ' ' || (o.supplier->>'name')),lower(query_text))>0)
        and (coalesce(p_data->>'status','')='' or o.status=p_data->>'status')
        and (coalesce(p_data->>'supplierId','')='' or o.supplier_id=p_data->>'supplierId')
        and (nullif(p_data->>'from','') is null or o.po_date >= (p_data->>'from')::date)
        and (nullif(p_data->>'to','') is null or o.po_date <= (p_data->>'to')::date)
        and (coalesce((p_data->>'receivable')::boolean,false)=false or o.status in ('Approved','Sent','Partially Received'))
    ), page_rows as (
      select f.*, coalesce((select jsonb_agg(to_jsonb(i) order by i.position) from public.purchase_order_items i where i.purchase_order_id=f.id),'[]') as items
      from filtered f order by f.created_at desc, f.id desc limit rows_per_page offset (page_number-1)*rows_per_page
    )
    select jsonb_build_object('orders',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id desc) from page_rows p),'[]'),'total',(select count(*) from filtered),'pageSize',rows_per_page) into result;
    return result;
  end if;

  if p_action not in ('create','get','edit','status','receive') then raise exception 'Unsupported purchase order action'; end if;
  if p_action <> 'create' then
    select * into po from public.purchase_orders where id=p_id for update;
    if not found then raise exception 'Purchase order not found' using errcode='P0002'; end if;
  end if;

  if p_action in ('create','edit') then
    if p_action='edit' and (po.status <> 'Draft' or po.revision <> (p_data->>'revision')::integer) then
      raise exception 'Only the current draft can be edited. Reload the purchase order.';
    end if;
    if p_action='create' and p_id is not null then
      perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
      select * into po from public.purchase_orders where id=p_id;
      if found then return public.fanzzy_purchase_order('get',p_id,p_actor,'{}'); end if;
    end if;
    select s into supplier_row from public.store_settings ss cross join lateral jsonb_array_elements(ss.value::jsonb) s
      where ss.key='suppliers' and s->>'id'=p_data->>'supplierId' and coalesce(s->>'status','Active')<>'Inactive' and trim(s->>'name')<>'';
    if supplier_row is null then raise exception 'Select an active supplier'; end if;
    if coalesce(p_data->>'supplierType','') not in ('RD','URD') then raise exception 'Select RD or URD supplier type'; end if;
    if nullif(trim(p_data->>'deliveryAddress'),'') is null or nullif(p_data->>'poDate','') is null
       or (nullif(p_data->>'expectedDelivery','') is not null and (p_data->>'expectedDelivery')::date < (p_data->>'poDate')::date)
       or jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_array_length(p_data->'items') not between 1 and 100 then
      raise exception 'Enter a purchase date, a valid delivery address and at least one item';
    end if;
    supplier_row := jsonb_build_object('name',supplier_row->>'name','address',supplier_row->>'billingAddress',
      'gstin',supplier_row->>'gstin','email',supplier_row->>'email','phone',supplier_row->>'phone','location',supplier_row->>'location');
    if p_action='create' then
      insert into public.purchase_orders(id,supplier_id,supplier_type,supplier,po_date,expected_delivery,delivery_address,payment_terms,notes,terms,shipping)
      values(coalesce(p_id,gen_random_uuid()),p_data->>'supplierId',p_data->>'supplierType',supplier_row,(p_data->>'poDate')::date,nullif(p_data->>'expectedDelivery','')::date,
        trim(p_data->>'deliveryAddress'),coalesce(p_data->>'paymentTerms',''),coalesce(p_data->>'notes',''),coalesce(p_data->>'terms',''),coalesce((p_data->>'shipping')::numeric,0))
      returning * into po;
      insert into public.purchase_order_history(purchase_order_id,status,actor) values(po.id,'Draft',p_actor);
    else
      update public.purchase_orders set supplier_id=p_data->>'supplierId',supplier_type=p_data->>'supplierType',supplier=supplier_row,po_date=(p_data->>'poDate')::date,
        expected_delivery=nullif(p_data->>'expectedDelivery','')::date,delivery_address=trim(p_data->>'deliveryAddress'),
        payment_terms=coalesce(p_data->>'paymentTerms',''),notes=coalesce(p_data->>'notes',''),terms=coalesce(p_data->>'terms',''),
        shipping=coalesce((p_data->>'shipping')::numeric,0),revision=revision+1,updated_at=now() where id=po.id;
      delete from public.purchase_order_items where purchase_order_id=po.id;
    end if;
    select value::jsonb into types from public.store_settings where key='product_variant_type';
    select value::jsonb into variants from public.store_settings where key='product_variants';
    select value::jsonb into sizes from public.store_settings where key='product_size_stock';
    for raw_item,ordinal in select value,ordinality::integer from jsonb_array_elements(p_data->'items') with ordinality loop
      select * into product from public.products where sku=raw_item->>'sku';
      if not found or product.vendor_id is not null then raise exception 'Select an existing Fanzzy product'; end if;
      next_status := coalesce(raw_item->>'variant','');
      if types->>product.sku='size' then
        if next_status='' or not coalesce(sizes->product.sku ? next_status,false) then raise exception 'Select an existing size for %',product.name; end if;
      elsif jsonb_array_length(coalesce(variants->product.sku,'[]')) > 0 then
        if (select count(*) from jsonb_array_elements(variants->product.sku) with ordinality where coalesce(nullif(value->>'name',''),'Option '||ordinality)=next_status and jsonb_typeof(value->'stock')='number') <> 1 then
          raise exception 'Select an available variant for %',product.name;
        end if;
      elsif next_status<>'' then raise exception 'This product has no selectable variant';
      end if;
      if p_data->>'supplierType'='URD' and (raw_item->>'gstRate')::numeric <> 0 then
        raise exception 'URD purchase orders cannot include GST charged by the supplier';
      end if;
      insert into public.purchase_order_items(purchase_order_id,position,sku,product_name,variant,is_size,unit,quantity,pieces_per_unit,unit_price,discount_percent,gst_rate,recoverable_gst)
      values(po.id,ordinal,product.sku,product.name,next_status,coalesce(types->>product.sku='size',false),raw_item->>'unit',
        (raw_item->>'quantity')::integer,(raw_item->>'piecesPerUnit')::integer,(raw_item->>'unitPrice')::numeric,
        (raw_item->>'discountPercent')::numeric,(raw_item->>'gstRate')::numeric,
        case when p_data->>'supplierType'='URD' then false else coalesce((raw_item->>'recoverableGst')::boolean,true) end);
    end loop;
  elsif p_action='status' then
    next_status := p_data->>'status';
    if next_status is distinct from po.status then
      if not coalesce((po.status='Draft' and next_status='Pending Approval')
        or (po.status='Pending Approval' and next_status in ('Draft','Approved'))
        or (po.status='Approved' and next_status='Sent')
        or (po.status in ('Draft','Pending Approval','Approved','Sent','Partially Received') and next_status='Cancelled'),false) then
        raise exception 'This status change is not allowed';
      end if;
      update public.purchase_orders set status=next_status,revision=revision+1,updated_at=now() where id=po.id;
      insert into public.purchase_order_history(purchase_order_id,status,actor) values(po.id,next_status,p_actor);
    end if;
  elsif p_action='receive' then
    receipt_id := (p_data->>'receiptId')::uuid;
    receipts := p_data->'quantities';
    invoice_lines := p_data->'invoiceLines';
    select * into entry from public.purchase_order_entries where id=receipt_id;
    if found then
      if entry.purchase_order_id is distinct from po.id or entry.quantities is distinct from receipts
        or entry.supplier_invoice_number is distinct from p_data->>'invoiceNumber'
        or entry.invoice_date is distinct from (p_data->>'invoiceDate')::date
        or entry.notes is distinct from coalesce(p_data->>'notes','')
        or entry.invoice_lines is distinct from invoice_lines
        or entry.invoice_shipping is distinct from (p_data->>'invoiceShipping')::numeric
        or entry.invoice_total is distinct from (p_data->>'invoiceTotal')::numeric
        or entry.variance_approved is distinct from coalesce((p_data->>'varianceApproved')::boolean,false)
        or entry.variance_reason is distinct from coalesce(p_data->>'varianceReason','') then
        raise exception 'This receipt reference was already used with different details';
      end if;
      return public.fanzzy_purchase_order('get',po.id,p_actor,'{}');
    end if;
    if po.status not in ('Approved','Sent','Partially Received') then raise exception 'This purchase order cannot receive goods'; end if;
    if receipt_id is null or nullif(trim(p_data->>'invoiceNumber'),'') is null or jsonb_typeof(receipts) is distinct from 'object' or receipts='{}'
      or jsonb_typeof(invoice_lines) is distinct from 'object' or coalesce((p_data->>'invoiceVerified')::boolean,false) is not true then
      raise exception 'Enter and verify the supplier invoice and quantities received';
    end if;
    if exists(select 1 from jsonb_each(receipts) q left join public.purchase_order_items i on i.id::text=q.key and i.purchase_order_id=po.id
       where i.id is null or jsonb_typeof(q.value)<>'number' or q.value::text !~ '^[1-9][0-9]{0,4}$'
          or (q.value::text)::numeric > i.quantity*i.pieces_per_unit-i.received) then raise exception 'Receipt exceeds the pending quantity or contains an invalid item'; end if;
    if (select count(*) from jsonb_object_keys(invoice_lines)) <> (select count(*) from jsonb_object_keys(receipts))
      or exists(select 1 from jsonb_object_keys(invoice_lines) k where not receipts ? k) then
      raise exception 'Invoice lines must match the received products';
    end if;
    invoice_shipping := (p_data->>'invoiceShipping')::numeric;
    invoice_total := (p_data->>'invoiceTotal')::numeric;
    if invoice_shipping is null or invoice_shipping < 0 or invoice_shipping > 1000000
      or invoice_total is null or invoice_total < 0 or invoice_total > 1000000000 then
      raise exception 'Enter valid invoice shipping and total';
    end if;
    variance_reason := coalesce(trim(p_data->>'varianceReason'),'');
    if length(variance_reason) > 1000 then raise exception 'Variance reason is too long'; end if;
    invoice_calc := invoice_shipping; expected_total := 0; accepted_pieces := 0; variance_found := false;
    select sum(quantity::bigint*pieces_per_unit) into total_pieces from public.purchase_order_items where purchase_order_id=po.id;
    for item in select * from public.purchase_order_items i where i.purchase_order_id=po.id and receipts ? i.id::text loop
      qty := (receipts->>item.id::text)::integer;
      invoice_line := invoice_lines->item.id::text;
      if invoice_line is null or jsonb_typeof(invoice_line->'quantity') <> 'number'
        or (invoice_line->>'quantity') !~ '^[1-9][0-9]{0,4}$'
        or jsonb_typeof(invoice_line->'unitPrice') <> 'number'
        or jsonb_typeof(invoice_line->'discountPercent') <> 'number'
        or jsonb_typeof(invoice_line->'gstRate') <> 'number' then raise exception 'Enter valid invoice values for every received product'; end if;
      invoice_qty := (invoice_line->>'quantity')::integer;
      invoice_price := (invoice_line->>'unitPrice')::numeric;
      invoice_discount := (invoice_line->>'discountPercent')::numeric;
      invoice_gst := (invoice_line->>'gstRate')::numeric;
      if invoice_price not between 0 and 1000000 or invoice_discount not between 0 and 100 or invoice_gst not between 0 and 100 then
        raise exception 'Invoice price, discount or GST is outside the allowed range'; end if;
      if invoice_qty <> qty or invoice_price <> item.unit_price or invoice_discount <> item.discount_percent or invoice_gst <> item.gst_rate then
        variance_found := true;
      end if;
      invoice_calc := invoice_calc + round(invoice_qty::numeric/item.pieces_per_unit*invoice_price*(1-invoice_discount/100)*(1+invoice_gst/100),2);
      expected_total := expected_total + round(qty::numeric/item.pieces_per_unit*item.unit_price*(1-item.discount_percent/100)*(1+item.gst_rate/100),2);
      accepted_pieces := accepted_pieces + qty;
    end loop;
    expected_shipping := round(po.shipping*accepted_pieces/total_pieces,2);
    if abs(invoice_total-invoice_calc) > 0.01 then raise exception 'Invoice grand total does not equal its calculated lines and shipping'; end if;
    if invoice_shipping <> expected_shipping or abs(invoice_total-expected_total-expected_shipping) > 0.01 then variance_found := true; end if;
    if variance_found and (coalesce((p_data->>'varianceApproved')::boolean,false) is not true or variance_reason='') then
      raise exception 'Invoice differs from the purchase order. Approve the variance with a reason'; end if;
    -- Share checkout's lock and stock allocator so receipts serialize with sales.
    perform pg_advisory_xact_lock(7192026,1019);
    insert into public.store_settings(key,value) values ('product_variants','{}'),('product_size_stock','{}'),('product_variant_type','{}'),('weighted_average_costs_v1','{}'),('inventory_movements','[]') on conflict do nothing;
    perform 1 from public.store_settings where key in ('product_variants','product_size_stock','product_variant_type','weighted_average_costs_v1','inventory_movements') order by key for update;
    select value::jsonb into costs from public.store_settings where key='weighted_average_costs_v1';
    select value::jsonb into movements from public.store_settings where key='inventory_movements';
    insert into public.purchase_order_entries(id,purchase_order_id,supplier_invoice_number,invoice_date,notes,quantities,
      invoice_lines,invoice_shipping,invoice_total,variance_approved,variance_reason,actor)
      values(receipt_id,po.id,p_data->>'invoiceNumber',(p_data->>'invoiceDate')::date,coalesce(p_data->>'notes',''),receipts,
        invoice_lines,invoice_shipping,invoice_total,variance_found,case when variance_found then variance_reason else '' end,p_actor);
    for item in select * from public.purchase_order_items i where i.purchase_order_id=po.id and receipts ? i.id::text order by i.sku,i.id loop
      qty := (receipts->>item.id::text)::integer;
      select * into strict product from public.products where sku=item.sku for update;
      if product.vendor_id is not null then raise exception 'This product no longer belongs to Fanzzy'; end if;
      inventory_line := jsonb_strip_nulls(jsonb_build_object('productId',item.sku,'quantity',qty,
        'size',case when item.is_size then item.variant end,'variantName',case when not item.is_size then nullif(item.variant,'') end));
      allocation := fanzzy_private.inventory(jsonb_build_object('items',jsonb_build_array(inventory_line)),'adopt')->0;
      prior_qty := product.stock;
      if allocation ? 'sizeKey' then
        select (value::jsonb #>> array[allocation->>'sizeSku',allocation->>'sizeKey'])::integer into prior_qty from public.store_settings where key='product_size_stock';
      elsif allocation ? 'variantIndex' then
        select (value::jsonb #>> array[allocation->>'variantSku',allocation->>'variantIndex','stock'])::integer into prior_qty from public.store_settings where key='product_variants';
      end if;
      perform fanzzy_private.inventory('{}','release',jsonb_build_array(allocation));
      cost_key := item.sku || '::' || item.variant;
      prior_cost := coalesce((costs->cost_key->>'cost')::numeric,product.cost,0);
      invoice_line := invoice_lines->item.id::text;
      unit_amount := round((invoice_line->>'unitPrice')::numeric * qty / item.pieces_per_unit,2);
      discount := round(unit_amount * (invoice_line->>'discountPercent')::numeric / 100,2);
      taxable := unit_amount-discount;
      gst := round(taxable * (invoice_line->>'gstRate')::numeric / 100,2);
      next_cost := round((prior_qty * prior_cost + taxable + case when item.recoverable_gst then 0 else gst end
        + qty * invoice_shipping / accepted_pieces)/(prior_qty+qty),2);
      weighted := jsonb_build_object('quantity',prior_qty+qty,'cost',next_cost,'updatedAt',now());
      costs := costs || jsonb_build_object(cost_key,weighted);
      if item.variant='' then
        costs := costs || jsonb_build_object(item.sku,weighted);
        update public.products set cost=next_cost where sku=item.sku;
      end if;
      select stock into current_total from public.products where sku=item.sku;
      movements := jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'id','receipt-'||receipt_id||'-'||item.id,'transactionId',receipt_id,'productSku',item.sku,'productName',item.product_name,
        'variantName',nullif(item.variant,''),'movementType','Purchase Received','quantityIn',qty,'quantityOut',0,
        'previousStock',product.stock,'updatedStock',current_total,'occurredAt',now(),'reference',po.po_number,'user',p_actor,'remarks','Invoice '||(p_data->>'invoiceNumber')
      ))) || movements;
      update public.purchase_order_items set received=received+qty where id=item.id;
    end loop;
    update public.store_settings set value=costs::text,updated_at=now() where key='weighted_average_costs_v1';
    update public.store_settings set value=movements::text,updated_at=now() where key='inventory_movements';
    next_status := case when exists(select 1 from public.purchase_order_items i where i.purchase_order_id=po.id and i.received<i.quantity*i.pieces_per_unit)
      then 'Partially Received' else 'Fully Received' end;
    update public.purchase_orders set status=next_status,revision=revision+1,updated_at=now() where id=po.id;
    if next_status<>po.status then
      insert into public.purchase_order_history(purchase_order_id,status,actor) values(po.id,next_status,p_actor);
    end if;
  end if;
  select to_jsonb(o) || jsonb_build_object(
    'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.position) from public.purchase_order_items i where i.purchase_order_id=o.id),'[]'),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from public.purchase_order_history h where h.purchase_order_id=o.id),'[]'),
    'receipts',coalesce((select jsonb_agg(to_jsonb(e) order by e.received_at,e.id) from public.purchase_order_entries e where e.purchase_order_id=o.id),'[]')
  ) into result from public.purchase_orders o where o.id=po.id;
  return result;
end;
$$;

revoke all on function public.fanzzy_purchase_order(text,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.fanzzy_purchase_order(text,uuid,text,jsonb) to service_role;
