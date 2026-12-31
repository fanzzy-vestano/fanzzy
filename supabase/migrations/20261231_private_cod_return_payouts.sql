-- Customer payout destinations for approved COD returns. Never expose this table
-- through the public or authenticated Supabase API roles.
create table if not exists public.return_payout_details (
  request_id text primary key,
  user_id text not null,
  order_id text not null,
  masked_destination text not null,
  encrypted_details text not null,
  payout_id text,
  payout_status text,
  payout_amount_paise integer,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists return_payout_details_payout_id_unique
  on public.return_payout_details (payout_id) where payout_id is not null;

alter table public.return_payout_details enable row level security;
revoke all on public.return_payout_details from public, anon, authenticated;
grant select, insert, update on public.return_payout_details to service_role;
