-- Keep the legacy pending-POS path for valid Razorpay bills, but reject a
-- malformed POS creation before it can become an itemless paid order.
begin;

do $$
declare
  definition text;
  anchor text := 'if coalesce(entry->>''id'','''') not like ''#FZ-POS-%'' then raise exception ''Customer orders must use checkout creation''; end if;';
  guard text := 'if jsonb_typeof(entry->''items'') is distinct from ''array'' then raise exception ''POS order must include at least one product item''; end if;
        if jsonb_array_length(entry->''items'') not between 1 and 200 then raise exception ''POS order must include at least one product item''; end if;
        if exists(select 1 from jsonb_array_elements(entry->''items'') line_item where coalesce(trim(line_item->>''productId''),'''')='''' or coalesce(line_item->>''quantity'','''') !~ ''^[1-9][0-9]{0,2}$'') then
          raise exception ''Each POS order item needs a product and valid quantity'';
        end if;';
begin
  select pg_get_functiondef('public.fanzzy_checkout(text,text,text,jsonb)'::regprocedure)
    into definition;

  if position('POS order must include at least one product item' in definition) > 0 then
    return;
  end if;
  if position(anchor in definition) = 0 then
    raise exception using errcode = '22023', message = 'Could not add the POS item guard to transactional checkout';
  end if;

  definition := replace(definition, anchor, anchor || E'\n        ' || guard);
  execute definition;
end
$$;

commit;
