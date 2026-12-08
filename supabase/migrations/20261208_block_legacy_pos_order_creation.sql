-- POS sales must be committed through public.commit_pos_sale so that item
-- validation, inventory adjustment and the order record are one transaction.
-- This updates databases that had the former admin_patch POS-create fallback.
begin;

do $$
declare
  definition text;
  create_branch_start integer;
  patch_loop_start integer;
begin
  select pg_get_functiondef('public.fanzzy_checkout(text,text,text,jsonb)'::regprocedure)
    into definition;

  if position('POS sales must use the protected checkout' in definition) > 0 then
    return;
  end if;

  create_branch_start := position('if p_action=''admin_patch'' then' in definition);
  patch_loop_start := position('for entry in select value from jsonb_array_elements(coalesce(p_data->''patches''' in definition);
  if create_branch_start = 0 or patch_loop_start = 0 or patch_loop_start <= create_branch_start then
    raise exception using errcode = '22023', message = 'Could not secure legacy POS order creation';
  end if;

  definition := left(definition, create_branch_start - 1)
    || 'if p_action=''admin_patch'' and jsonb_array_length(coalesce(p_data->''created'',''[]''::jsonb)) <> 0 then
      raise exception ''POS sales must use the protected checkout'';
    end if;
    '
    || substr(definition, patch_loop_start);
  execute definition;
end
$$;

commit;
