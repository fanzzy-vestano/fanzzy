// Explicitly authorized GET-only refresh of catalog image fields and variant images.
// No order/payment read, mutation, RPC, product price or stock refresh.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnvFile } from './dev-test.mjs';

const root = resolve(import.meta.dirname, '..'), origin = 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co';
const { env, errors } = parseEnvFile(readFileSync(join(root, '.env.local'), 'utf8'));
if (errors.length || new URL(env.NEXT_PUBLIC_SUPABASE_URL).origin !== origin || !env.SUPABASE_SERVICE_ROLE_KEY) throw Error('Expected read configuration unavailable');
const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
const get = async (url, extra = {}) => {
  if (url.origin !== origin || !['/rest/v1/products', '/rest/v1/store_settings'].includes(url.pathname)) throw Error('Unexpected image source');
  const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { ...headers, ...extra } });
  if (!response.ok) throw Error(`Image-reference GET failed (${response.status})`);
  return response.json();
};
const snapshot = JSON.parse(readFileSync(join(root, '.local-real-preview/snapshot.json'), 'utf8'));
const localSkus = new Set(snapshot.products.map(product => product.sku));
const productUrl = new URL('/rest/v1/products', origin);
productUrl.searchParams.set('select', 'sku,image,hover_image'); productUrl.searchParams.set('order', 'sku.asc');
const allProducts = [];
for (let offset = 0; ; offset += 500) {
  const page = await get(productUrl, { range: `${offset}-${offset + 499}` });
  if (!Array.isArray(page) || page.some(row => Object.keys(row).some(key => !['sku', 'image', 'hover_image'].includes(key)))) throw Error('Unexpected product image fields');
  allProducts.push(...page); if (page.length < 500) break;
}
if (new Set(allProducts.map(row => row.sku)).size !== allProducts.length) throw Error('Duplicate live product image rows');
const products = allProducts.filter(row => localSkus.has(row.sku));
const variantUrl = new URL('/rest/v1/store_settings', origin);
variantUrl.searchParams.set('select', 'value'); variantUrl.searchParams.set('key', 'eq.product_variants');
const result = await get(variantUrl);
if (!Array.isArray(result) || result.length > 1) throw Error('Unexpected variant image response');
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
const liveVariants = decode(result[0]?.value || '{}');
const oldVariants = decode(snapshot.settings.find(row => row.key === 'product_variants')?.value || '{}');
const identity = variant => JSON.stringify([String(variant.name || ''), String(variant.size || '')]);
const variantImages = {}, skippedVariantSkus = [];
for (const [sku, previous] of Object.entries(oldVariants)) {
  if (!localSkus.has(sku) || !Array.isArray(previous)) continue;
  const latest = liveVariants[sku];
  if (!Array.isArray(latest)) { if (previous.length) skippedVariantSkus.push(sku); continue; }
  const sameOrder = previous.length === latest.length && previous.every((variant, index) => identity(variant) === identity(latest[index]));
  const updates = [];
  for (const [index, original] of previous.entries()) {
    const key = identity(original);
    const meaningful = Boolean(original.name || original.size);
    const matches = meaningful ? latest.filter(variant => identity(variant) === key) : [];
    const fresh = sameOrder ? latest[index] : matches.length === 1 && previous.filter(variant => identity(variant) === key).length === 1 ? matches[0] : undefined;
    if (!fresh) continue;
    updates.push({ index, name: String(original.name || ''), size: String(original.size || ''), image: typeof fresh.image === 'string' ? fresh.image : '' });
  }
  if (updates.length) variantImages[sku] = updates;
  if (updates.length < previous.length) skippedVariantSkus.push(sku);
}
const copy = { version: 1, source: 'production-product-images-read-only', capturedAt: new Date().toISOString(), scope: 'all-existing-local-products', products, variantImages };
const bySku = new Map(products.map(product => [product.sku, product]));
const report = { capturedAt: copy.capturedAt, liveImageRows: allProducts.length, matchedLocalProducts: products.length, productsWithPrimary: products.filter(product => product.image?.trim()).length, productsWithoutPrimary: products.filter(product => !product.image?.trim()).map(product => ({ sku: product.sku, name: snapshot.products.find(row => row.sku === product.sku)?.name })), changedImageRows: snapshot.products.filter(product => bySku.has(product.sku) && ['image', 'hover_image'].some(key => (product[key] || '') !== (bySku.get(product.sku)[key] || ''))).map(product => product.sku), variantImagesChecked: Object.values(variantImages).reduce((sum, rows) => sum + rows.length, 0), skippedVariantSkus: [...new Set(skippedVariantSkus)], missingLiveSkus: snapshot.products.filter(product => !bySku.has(product.sku)).map(product => product.sku), newLiveSkusNotAdded: allProducts.filter(product => !localSkus.has(product.sku)).length, liveWrites: 0 };
writeFileSync(join(root, '.local-real-preview/product-images-current.json'), JSON.stringify(copy), { mode: 0o600 });
writeFileSync(join(root, 'work/offline-snapshot-preview/all-product-images-read-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
