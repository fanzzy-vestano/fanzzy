-- A split payment is a counter-only Cash + physical UPI collection. It must
-- be complete and balanced before the atomic POS function changes stock.
do $$
declare
  definition text;
  prior_payment_rule constant text :=
    'p_order->>''posPaymentMethod'' not in (''Cash'', ''Card'', ''UPI'')';
  split_payment_rule constant text :=
    'p_order->>''posPaymentMethod'' not in (''Cash'', ''Card'', ''UPI'', ''Split'')';
  validation_anchor constant text :=
    'or jsonb_typeof(p_order->''items'') is distinct from ''array''';
  split_validation constant text := $validation$
or (p_order->>'posPaymentMethod'='Split' and (
      jsonb_typeof(p_order->'posSplitPayment') is distinct from 'object'
      or case when coalesce(p_order->'posSplitPayment'->>'cash','') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p_order->'posSplitPayment'->>'cash')::numeric else -1 end <= 0
      or case when coalesce(p_order->'posSplitPayment'->>'upi','') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p_order->'posSplitPayment'->>'upi')::numeric else -1 end <= 0
      or round(
        case when coalesce(p_order->'posSplitPayment'->>'cash','') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p_order->'posSplitPayment'->>'cash')::numeric else -1 end
        + case when coalesce(p_order->'posSplitPayment'->>'upi','') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p_order->'posSplitPayment'->>'upi')::numeric else -1 end,
        2
      ) <> round(
        case when regexp_replace(coalesce(p_order->>'total',''), '[^0-9.-]', '', 'g') ~ '^[0-9]+(\.[0-9]{1,2})?$' then regexp_replace(p_order->>'total', '[^0-9.-]', '', 'g')::numeric else -1 end,
        2
      )
    ))
    $validation$;
  prior_payment_method_rule constant text :=
    '''paymentMethod'',case when p_order->>''posPaymentMethod''=''Cash'' then ''cod'' else ''online'' end';
  split_payment_method_rule constant text :=
    '''paymentMethod'',case when p_order->>''posPaymentMethod'' in (''Cash'',''Split'') then ''cod'' else ''online'' end';
  prior_payment_status_rule constant text :=
    '''paymentStatus'',case when p_order->>''posPaymentMethod''=''Cash'' then ''cod_collected'' else ''paid'' end';
  split_payment_status_rule constant text :=
    '''paymentStatus'',case when p_order->>''posPaymentMethod'' in (''Cash'',''Split'') then ''cod_collected'' else ''paid'' end';
begin
  select pg_get_functiondef('public.commit_pos_sale(jsonb, boolean)'::regprocedure)
    into definition;

  if position(split_payment_rule in definition) = 0 then
    if position(prior_payment_rule in definition) = 0 then
      raise exception using errcode = '22023', message = 'Could not upgrade POS split payment validation';
    end if;
    definition := replace(definition, prior_payment_rule, split_payment_rule);
  end if;

  if position('posSplitPayment' in definition) = 0 then
    if position(validation_anchor in definition) = 0 then
      raise exception using errcode = '22023', message = 'Could not install POS split payment validation';
    end if;
    definition := replace(definition, validation_anchor, split_validation || E'\n    ' || validation_anchor);
  end if;

  if position(split_payment_method_rule in definition) = 0 then
    if position(prior_payment_method_rule in definition) = 0 then
      raise exception using errcode = '22023', message = 'Could not update POS split payment storage';
    end if;
    definition := replace(definition, prior_payment_method_rule, split_payment_method_rule);
  end if;

  if position(split_payment_status_rule in definition) = 0 then
    if position(prior_payment_status_rule in definition) = 0 then
      raise exception using errcode = '22023', message = 'Could not update POS split payment status';
    end if;
    definition := replace(definition, prior_payment_status_rule, split_payment_status_rule);
  end if;

  execute definition;
end;
$$;
