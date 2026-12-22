// Read-only audit: GET local endpoints and fixed-origin source REST tables;
// POST only to local admin sign-in. No production mutation/RPC/auth requests.
// Persist aggregate results only, never customer/order bodies or credentials.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnvFile } from './dev-test.mjs';

const origin = 'http://127.0.0.1:3020';
const fingerprint = rows => createHash('sha256').update(JSON.stringify([...rows].sort((a, b) => String(a.sku || a.id).localeCompare(String(b.sku || b.id))))).digest('hex');
async function localGet(path, headers = {}) {
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new Error('Only the local preview may be audited.');
  const response = await fetch(url, { method: 'GET', headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Local read failed: ${url.pathname} (${response.status}).`);
  return response;
}
const health = await (await localGet('/local-db/health')).json();
if (health.mode !== 'live-read-only') throw new Error('Read-only preview required.');
const sourceEnv = parseEnvFile(readFileSync(resolve('.env.local'), 'utf8')).env;
const sourceOrigin = new URL(sourceEnv.NEXT_PUBLIC_SUPABASE_URL || '').origin;
if (sourceOrigin !== 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co') throw new Error('Unexpected baseline origin.');
if (!sourceEnv.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Read-only baseline credentials unavailable.');
const login = await fetch(`${origin}/api/admin-auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'local-admin@fanzzy.test', password: 'FanzzyLocal3020!' }), redirect: 'error', signal: AbortSignal.timeout(60000) });
if (!login.ok) throw new Error('Local admin sign-in failed.');
const cookie = login.headers.get('set-cookie')?.split(';')[0];
async function rows(table, select, filter = '') {
  if (!['products', 'store_settings', 'vendors'].includes(table)) throw new Error('Baseline table not allowed.');
  const response = await fetch(`${sourceOrigin}/rest/v1/${table}?select=${encodeURIComponent(select)}${filter}`, {
    method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
    headers: { apikey: sourceEnv.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${sourceEnv.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  if (!response.ok) throw new Error(`GET-only baseline read failed at ${table} (${response.status}).`);
  return response.json();
}
const keys = ['product_variants', 'product_variant_type', 'product_sizes', 'product_size_stock', 'collections', 'agents', 'customers', 'product_damages', 'purchase_entries', 'purchase_vendor_profiles_v1', 'suppliers', 'sales_promotions', 'promotional_offers', 'weighted_average_costs_v1', 'inventory_movements'];
const [raw, savedSettings, vendors, orderResponse, catalogResponse, cacheModule] = await Promise.all([
  rows('products', '*', '&order=sku.asc'),
  rows('store_settings', 'key,value', `&key=in.(${keys.join(',')})`),
  rows('vendors', 'id,status,store_visibility'),
  localGet('/api/admin/orders', { cookie }), localGet('/api/catalog/public'),
  localGet('/lib/catalog/data-cache-key.ts'),
]);
const orders = (await orderResponse.json()).orders;
const catalog = await catalogResponse.json();
const rawBySku = new Map(raw.map(p => [p.sku, p]));
const publicVendors = new Set(vendors.filter(v => v.status === 'Active' && v.store_visibility === 'Visible').map(v => v.id));
const readSetting = key => {
  try { const value = savedSettings.find(s => s.key === key)?.value; return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
};
const variants = readSetting('product_variants') || {};
const sizes = readSetting('product_sizes') || {};
const sizeStock = readSetting('product_size_stock') || {};
const types = readSetting('product_variant_type') || {};
const checkCounts = { priceMismatches: 0, mrpMismatches: 0, discountMismatches: 0, stockMismatches: 0, draftLeaks: 0, hiddenLeaks: 0, vendorVisibilityLeaks: 0, unknownProducts: 0, privateFieldLeaks: 0, unsafeImageUrls: 0 };
const safeImage = source => {
  if (!source) return true;
  if (/^\/(?:images|assets)\//.test(source)) return true;
  try { const u = new URL(source); return u.protocol === 'https:' && !u.username && !u.password && !u.port && ((u.hostname === 'pdrcrkxeyqxqgpwfxqpu.supabase.co' && u.pathname.startsWith('/storage/v1/object/public/fanzzy-assets/')) || (u.hostname === 'images.unsplash.com' && u.pathname.startsWith('/photo-'))); } catch { return false; }
};
const positive = value => Math.max(0, Math.floor(Number(value) || 0));
for (const p of catalog.products) {
  const source = rawBySku.get(p.sku);
  if (!source) { checkCounts.unknownProducts++; continue; }
  if (p.price !== Number(source.price)) checkCounts.priceMismatches++;
  const compare = Number(source.compare_at) > Number(source.price) && Number(source.price) > 0 ? Number(source.compare_at) : Number(source.price);
  if (p.displayCompareAt !== compare) checkCounts.mrpMismatches++;
  if (p.displayDiscountPercent !== (compare > Number(source.price) ? Math.round((compare - Number(source.price)) / compare * 100) : 0)) checkCounts.discountMismatches++;
  if (source.status === 'Draft') checkCounts.draftLeaks++;
  if (source.customer_visible === false) checkCounts.hiddenLeaks++;
  if (source.vendor_id && (source.vendor_status !== 'Approved' || source.public_vendor_visible !== true || !publicVendors.has(source.vendor_id))) checkCounts.vendorVisibilityLeaks++;
  if (['cost', 'barcode', 'supplierName', 'customer_email', 'login_email', 'account_number'].some(key => key in p)) checkCounts.privateFieldLeaks++;
  const vv = variants[p.sku] || [];
  const ss = sizes[p.sku] || [...new Set(vv.map(v => v.size).filter(Boolean))];
  const sizeMap = Object.keys(sizeStock[p.sku] || {}).length ? sizeStock[p.sku] : Object.fromEntries(vv.filter(v => v.size && v.stock !== undefined).map(v => [v.size, v.stock]));
  const type = types[p.sku] || (ss.length ? 'size' : 'normal');
  const expectedStock = type === 'size' && ss.length ? ss.reduce((n, s) => n + positive(sizeMap[s]), 0) : type === 'normal' && vv.length ? vv.reduce((n, v) => n + positive(v.stock), 0) : positive(source.stock);
  if (p.stock !== expectedStock) checkCounts.stockMismatches++;
  for (const img of [p.images.primary, p.images.hover, ...p.variants.map(v => v.image)]) if (!safeImage(img)) checkCounts.unsafeImageUrls++;
}
for (const category of catalog.categories) if (!safeImage(category.image)) checkCounts.unsafeImageUrls++;
for (const vendor of catalog.vendors) {
  if (!safeImage(vendor.logoUrl)) checkCounts.unsafeImageUrls++;
  if (!safeImage(vendor.coverUrl)) checkCounts.unsafeImageUrls++;
}
const report = {
  checkedAt: new Date().toISOString(), origin, mode: health.mode,
  counts: { sourceProducts: raw.length, publicProducts: catalog.products.length, publicGeneralProducts: catalog.products.filter(p => !p.vendor).length, publicVendorProducts: catalog.products.filter(p => p.vendor).length, visibleOrders: orders.length, sourceDrafts: raw.filter(p => p.status === 'Draft').length, sourceZeroStock: raw.filter(p => Number(p.stock) === 0).length, publicVariantProducts: catalog.products.filter(p => p.variants.length).length, publicSizeProducts: catalog.products.filter(p => p.sizes.length).length, publicMissingImages: catalog.products.filter(p => !p.images.primary).length, missingImagesAlreadyAbsentInSource: catalog.products.filter(p => !p.images.primary && !rawBySku.get(p.sku)?.image).length, publicNonpositivePrices: catalog.products.filter(p => p.price <= 0).length },
  catalog: checkCounts,
  noStoreHeaders: /no-store/.test(catalogResponse.headers.get('cache-control') || '') && /no-store/.test(orderResponse.headers.get('cache-control') || ''),
  cacheModuleServed: cacheModule.status === 200,
  settingsCoverage: keys.map(key => { const value = readSetting(key); return { key, present: value !== undefined && value !== null, records: Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0 }; }),
};
const [afterProducts, afterOrderResponse] = await Promise.all([rows('products', '*', '&order=sku.asc'), localGet('/api/admin/orders', { cookie })]);
report.recordsUnchangedDuringAudit = { products: fingerprint(raw) === fingerprint(afterProducts), visibleOrders: fingerprint(orders) === fingerprint((await afterOrderResponse.json()).orders) };
report.proxyAfter = await (await localGet('/local-db/health')).json();
const folder = resolve('work/live-readonly-audit'); mkdirSync(folder, { recursive: true });
writeFileSync(resolve(folder, 'results.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
