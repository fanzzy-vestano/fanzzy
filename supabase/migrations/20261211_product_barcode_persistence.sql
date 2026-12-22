-- Product barcodes are scanned identifiers, not derived display values.
-- Persist them with the product so browser storage or a delayed setting read
-- can never silently assign a different code after a refresh.
alter table public.products add column if not exists barcode text;
create unique index if not exists products_barcode_unique on public.products(barcode) where barcode is not null;
