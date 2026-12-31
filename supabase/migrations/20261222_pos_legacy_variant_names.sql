-- Local preparation only. Do not apply to production without separate approval.
-- POS displays blank legacy names as Option 1, Option 2, etc. Match those exact
-- labels on the server while preserving named variants and all stock checks.
do $migration$
declare
  definition text;
  previous_rule constant text := $rule$coalesce(case when size_name is not null then value->>'size' end, value->>'name', 'Option '||ordinality)$rule$;
  normalized_rule constant text := $rule$coalesce(case when size_name is not null then nullif(trim(value->>'size'),'') end, nullif(trim(value->>'name'),''), 'Option '||ordinality)$rule$;
begin
  select pg_get_functiondef('public.commit_pos_sale(jsonb, boolean)'::regprocedure)
    into definition;
  if position(normalized_rule in definition) > 0 then return; end if;
  if position(previous_rule in definition) = 0 then
    raise exception using errcode = '22023', message = 'Could not upgrade POS legacy variant matching';
  end if;
  execute replace(definition, previous_rule, normalized_rule);
end;
$migration$;
