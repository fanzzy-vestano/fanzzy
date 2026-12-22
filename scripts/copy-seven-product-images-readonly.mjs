// Authorized image-field GET for exactly these seven SKUs. Never runs in the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnvFile } from './dev-test.mjs';
import { missingImageSkus as skus } from './offline-preview-data.mjs';

const root = resolve(import.meta.dirname, '..');
const { env, errors } = parseEnvFile(readFileSync(join(root, '.env.local'), 'utf8'));
const origin = 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co';
if (errors.length || new URL(env.NEXT_PUBLIC_SUPABASE_URL).origin !== origin || !env.SUPABASE_SERVICE_ROLE_KEY) throw Error('Expected read configuration unavailable');
const url = new URL('/rest/v1/products', origin);
url.searchParams.set('select', 'sku,image,hover_image');
url.searchParams.set('sku', `in.(${skus.join(',')})`);
url.searchParams.set('order', 'sku.asc');
const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } });
if (!response.ok) throw Error(`Product image read failed (${response.status})`);
const products = await response.json();
if (!Array.isArray(products) || products.some(row => !skus.includes(row.sku) || Object.keys(row).some(key => !['sku', 'image', 'hover_image'].includes(key))) || new Set(products.map(row => row.sku)).size !== products.length) throw Error('Unexpected image-field response');
const copy = { version: 1, source: 'production-product-images-read-only', capturedAt: new Date().toISOString(), requestedSkus: skus, products };
writeFileSync(join(root, '.local-real-preview/product-images-current.json'), JSON.stringify(copy), { mode: 0o600 });
const snapshot = JSON.parse(readFileSync(join(root, '.local-real-preview/snapshot.json'), 'utf8'));
console.log(JSON.stringify({ capturedAt: copy.capturedAt, products: skus.map(sku => ({ sku, name: snapshot.products.find(row => row.sku === sku)?.name, found: products.some(row => row.sku === sku), hasPrimary: Boolean(products.find(row => row.sku === sku)?.image?.trim()), hasHover: Boolean(products.find(row => row.sku === sku)?.hover_image?.trim()) })), liveWrites: 0 }, null, 2));
