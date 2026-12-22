// One-time authorized order-history GET. Never runs from the application server.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseEnvFile } from './dev-test.mjs';

const root = resolve(import.meta.dirname, '..');
const { env, errors } = parseEnvFile(readFileSync(join(root, '.env.local'), 'utf8'));
if (errors.length) throw Error('Cannot parse local credential file');
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).origin !== 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co' || !env.SUPABASE_SERVICE_ROLE_KEY) throw Error('Expected production read configuration unavailable');
const url = new URL('/rest/v1/store_settings', 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co');
url.searchParams.set('select', 'key,value');
url.searchParams.set('or', '(key.eq.orders,key.like.deleted-order:*)');
url.searchParams.set('order', 'key.asc');
const settings = [];
for (let offset = 0; ; offset += 1000) {
  const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, range: `${offset}-${offset + 999}` } });
  if (!response.ok) throw Error(`Order-history read unavailable (${response.status})`);
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.some(row => row.key !== 'orders' && !row.key.startsWith('deleted-order:'))) throw Error('Unexpected order-history response');
  settings.push(...rows);
  if (rows.length < 1000) break;
}
const raw = settings.find(row => row.key === 'orders')?.value;
const orders = typeof raw === 'string' ? JSON.parse(raw) : raw;
if (!Array.isArray(orders)) throw Error('Order history is unavailable');
const copy = { version: 1, source: 'production-orders-read-only', capturedAt: new Date().toISOString(), settings };
const bytes = JSON.stringify(copy);
writeFileSync(join(root, '.local-real-preview/orders-current.json'), bytes, { mode: 0o600 });
console.log(JSON.stringify({ capturedAt: copy.capturedAt, orders: orders.length, deletions: settings.length - 1, latestCreatedAt: orders.map(row => row.createdAt || row.date || '').sort().at(-1), sha256: createHash('sha256').update(bytes).digest('hex'), productionWrites: 0 }));
