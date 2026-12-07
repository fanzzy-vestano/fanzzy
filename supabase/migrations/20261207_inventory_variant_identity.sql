-- REVIEWED SOURCE ONLY. Do not apply to a live project without release approval.
-- Preserve the existing allocator and its privileges; fix JSON selection before
-- removing the stock field from a saved variant identity. No data is rewritten.
begin;
create or replace function fanzzy_private.inventory(o jsonb, mode text, saved jsonb default null)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare
  variants jsonb; sizes jsonb; types jsonb; allocations jsonb := '[]'; line jsonb; a jsonb;
  sku_key text; size_sku text; variant_sku text; size_key text; label text; product_sku text;
  pv jsonb; candidate jsonb; vi integer; line_index integer; quantity integer; current_stock integer; delta integer;
  has_size boolean; has_variant boolean; available integer; aggregate integer; matches integer;
begin
  if mode<>'release' and (jsonb_typeof(o->'items') is distinct from 'array' or jsonb_array_length(o->'items') not between 1 and 200) then
    raise exception 'Itemized bill is required before inventory can be updated';
  end if;
  select value::jsonb into variants from public.store_settings where key='product_variants' for update;
  select value::jsonb into sizes from public.store_settings where key='product_size_stock' for update;
  select value::jsonb into types from public.store_settings where key='product_variant_type' for update;
  for line,line_index in select value,(ordinality-1)::integer from jsonb_array_elements(case when mode='release' then saved else o->'items' end) with ordinality loop
    if mode='release' then
      a := line; product_sku := a->>'sku'; quantity := (a->>'quantity')::integer;
      select stock into strict current_stock from public.products where sku=product_sku for update;
      size_sku := a->>'sizeSku'; size_key := a->>'sizeKey'; variant_sku := a->>'variantSku'; vi := (a->>'variantIndex')::integer;
      has_size := size_key is not null; has_variant := vi is not null;
      if has_variant then
        -- A catalog edit can reorder variants between reserve and release.
        -- Resolve the exact saved option instead of crediting its old index.
        pv:=coalesce(variants->variant_sku,'[]'::jsonb);
        select count(*)::integer,min((ordinality-1)::integer) into matches,vi
          from jsonb_array_elements(pv) with ordinality where value-'stock'=a->'variantIdentity';
        if matches<>1 then raise exception 'Reserved variant changed; inventory needs review'; end if;
      end if;
    else
      quantity := (line->>'quantity')::integer;
      if quantity is null or quantity < 1 or quantity > 10000 or jsonb_typeof(line->'quantity') is distinct from 'number' then raise exception 'Invalid item quantity'; end if;
      select p.sku,p.stock into strict product_sku,current_stock from public.products p
        where lower(regexp_replace(p.sku,'[^a-zA-Z0-9]','','g'))=lower(regexp_replace(line->>'productId','[^a-zA-Z0-9]','','g')) for update;
      select key into size_sku from jsonb_each(sizes) where lower(regexp_replace(key,'[^a-zA-Z0-9]','','g'))=lower(regexp_replace(product_sku,'[^a-zA-Z0-9]','','g'));
      select key into variant_sku from jsonb_each(variants) where lower(regexp_replace(key,'[^a-zA-Z0-9]','','g'))=lower(regexp_replace(product_sku,'[^a-zA-Z0-9]','','g'));
      select key into sku_key from jsonb_each(types) where lower(regexp_replace(key,'[^a-zA-Z0-9]','','g'))=lower(regexp_replace(product_sku,'[^a-zA-Z0-9]','','g'));
      size_key := null; vi := null; has_size := false; has_variant := false;
      pv := coalesce(variants->variant_sku,'[]'::jsonb);
      if nullif(line->>'size','') is not null then
        label := lower(trim(line->>'size'));
        select key into size_key from jsonb_each(coalesce(sizes->size_sku,'{}'::jsonb)) where lower(trim(key))=label;
        select count(*)::integer,min((ordinality-1)::integer) into matches,vi from jsonb_array_elements(pv) with ordinality
          where lower(trim(coalesce(value->>'size',value->>'name')))=label
          and (nullif(line->>'variantName','') is null or lower(trim(value->>'name'))=lower(trim(line->>'variantName')));
        if matches>1 then raise exception 'Selected size is ambiguous'; end if;
        has_size := size_key is not null;
        has_variant := vi is not null and jsonb_typeof(pv->vi->'stock')='number';
        if not has_size and not has_variant then raise exception 'Selected size is unavailable'; end if;
      elsif nullif(line->>'variantName','') is not null then
        select count(*)::integer,min((ordinality-1)::integer) into matches,vi from jsonb_array_elements(pv) with ordinality
          where lower(trim(coalesce(nullif(value->>'name',''),'Option '||ordinality)))=lower(trim(line->>'variantName'));
        if matches>1 then raise exception 'Selected variant is ambiguous'; end if;
        has_variant := vi is not null and jsonb_typeof(pv->vi->'stock')='number';
        if not has_variant then raise exception 'Selected variant is unavailable'; end if;
      elsif jsonb_array_length(pv)>0 or types->>sku_key='size' then
        raise exception 'Select the product size or variant';
      end if;
      a := jsonb_strip_nulls(jsonb_build_object('sku',product_sku,'quantity',quantity,
        'sizeSku',case when has_size then size_sku end,'sizeKey',case when has_size then size_key end,
        'variantSku',case when has_variant then variant_sku end,'variantIndex',case when has_variant then vi end,
        'variantIdentity',case when has_variant then (pv->vi)-'stock' end,
        'lineIndex',line_index));
    end if;
    allocations := allocations || jsonb_build_array(a);
    if mode='adopt' then continue; end if;
    delta := case when mode='release' then quantity else -quantity end;
    if has_size then
      available := (sizes #>> array[size_sku,size_key])::integer;
      if available is null or available+delta<0 then raise exception 'Selected size does not have enough stock'; end if;
      sizes := jsonb_set(sizes,array[size_sku,size_key],to_jsonb(available+delta),false);
    end if;
    if has_variant then
      available := (variants #>> array[variant_sku,vi::text,'stock'])::integer;
      if available is null or available+delta<0 then raise exception 'Selected variant does not have enough stock'; end if;
      variants := jsonb_set(variants,array[variant_sku,vi::text,'stock'],to_jsonb(available+delta),false);
    end if;
    if has_size then
      select sum(value::text::integer)::integer into aggregate from jsonb_each(sizes->size_sku);
    elsif has_variant then
      select sum((value->>'stock')::integer)::integer into aggregate from jsonb_array_elements(variants->variant_sku);
    else
      aggregate := current_stock+delta;
    end if;
    if aggregate is null or aggregate<0 then raise exception 'Product does not have enough stock'; end if;
    update public.products set stock=aggregate,updated_at=now() where sku=product_sku;
  end loop;
  if mode<>'adopt' then
    update public.store_settings set value=variants::text,updated_at=now() where key='product_variants';
    update public.store_settings set value=sizes::text,updated_at=now() where key='product_size_stock';
  end if;
  return allocations;
end $$;
commit;
