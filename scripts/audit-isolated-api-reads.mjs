import { readFileSync, writeFileSync } from 'node:fs';
await import('./live-readonly-network.cjs');
const runtime = JSON.parse(readFileSync('work/application-audit/runtime.json', 'utf8'));
if (runtime.origin !== 'http://127.0.0.1:3035' || runtime.mode !== 'synthetic-only' || !/^\.local-application-audit-\d+$/.test(runtime.directory)) throw Error('Isolated audit runtime required.');
const inventory = JSON.parse(readFileSync('work/application-audit/module-route-inventory.json', 'utf8'));
const results = [];
// Read-only, unauthenticated boundary checks. Synthetic identifiers only.
for (const route of inventory.routes.filter(route => route.methods.includes('GET'))) {
  const path = route.path.replace(/\[[^\]]+\]/g, 'synthetic-audit-missing');
  try {
    const response = await fetch(runtime.origin + path, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    const contentType = response.headers.get('content-type') || '';
    const body = await response.text();
    let error;
    if (contentType.includes('application/json')) { try { error = JSON.parse(body).error; } catch { error = 'Invalid JSON response'; } }
    results.push({ path, status: response.status, contentType, error: typeof error === 'string' ? error : undefined });
  } catch (error) { results.push({ path, error: error.message }); }
}
writeFileSync('work/application-audit/api-read-boundaries.json', JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
