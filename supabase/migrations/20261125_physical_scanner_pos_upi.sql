-- Counter UPI is collected on a physical scanner, not through the online
-- Razorpay checkout. Existing databases already have the original atomic POS
-- function, so update its validation rule in place without changing its
-- verified-Razorpay path used by older pending sales.
do $$
declare
  definition text;
  previous_rule constant text :=
    'not (p_order->>''posPaymentMethod'' in (''Cash'', ''Card'') or (p_verified_upi and p_order->>''posPaymentMethod''=''UPI''))';
  physical_scanner_rule constant text :=
    'p_order->>''posPaymentMethod'' not in (''Cash'', ''Card'', ''UPI'')';
  split_payment_rule constant text :=
    'p_order->>''posPaymentMethod'' not in (''Cash'', ''Card'', ''UPI'', ''Split'')';
begin
  select pg_get_functiondef('public.commit_pos_sale(jsonb, boolean)'::regprocedure)
    into definition;

  if position(physical_scanner_rule in definition) > 0 or position(split_payment_rule in definition) > 0 then
    return;
  end if;

  if position(previous_rule in definition) = 0 then
    raise exception using errcode = '22023', message = 'Could not upgrade POS scanner payment validation';
  end if;

  execute replace(definition, previous_rule, physical_scanner_rule);
end;
$$;
