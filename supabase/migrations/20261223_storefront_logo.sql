-- Allow the storefront to read its uploaded logo without exposing other settings.
create policy "Fanzzy public storefront logo" on public.store_settings
  for select to anon, authenticated using (key = 'store_logo');
