-- Customer publication is independent from stock and catalog status. Existing
-- products retain their current public behaviour; new purchase/catalog products
-- can be created hidden and enabled later by an administrator.
alter table public.products
  add column if not exists customer_visible boolean not null default true;

create index if not exists products_customer_visible_idx
  on public.products (customer_visible)
  where customer_visible = true;
