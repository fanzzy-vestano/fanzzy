import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createOfflineSnapshotHandler } from '../scripts/offline-snapshot-proxy.mjs';

function fixture() {
  const snapshot = { version: 1, capturedAt: '2026-12-08T05:03:53.241Z',
    products: [
      { sku: 'A', name: 'Fixture ring', price: '55.50', stock: 4, status: 'Published', cost: 20, created_at: '2026-01-01', vendor_id: null },
      { sku: 'B', name: 'Fixture draft', price: 80, stock: 0, status: 'Draft', cost: 30, created_at: '2026-01-02', vendor_id: null },
      { sku: 'C', name: 'Fixture vendor ring', price: 100, stock: 1, status: 'Published', vendor_id: 'v', vendor_status: 'Approved', public_vendor_visible: true, created_at: '2026-01-03' },
    ], categories: [{ name: 'Rings', pieces: 3 }],
    vendors: [{ id: 'v', business_name: 'Fixture maker', slug: 'fixture', status: 'Active', store_visibility: 'Visible' }],
    settings: [{ key: 'orders', value: '[{"id":"fixture-order","total":"55.50"}]' }, { key: 'hero_slides', value: '[]' }],
  };
  const before = structuredClone(snapshot);
  const adapter = createOfflineSnapshotHandler({ snapshot, origin: 'http://127.0.0.1:3036', publicKey: 'local-public', serviceKey: 'local-service', adminSecret: 'local-cookie' });
  const cookie = `fanzzy_admin_session=authenticated.${createHmac('sha256', 'local-cookie').update('authenticated').digest('base64url')}`;
  const request = async (path = '/rest/v1/products?select=*', { method = 'GET', admin = false, service = false, headers = {} } = {}) => {
    const output = {};
    await adapter.handler({ method, url: path, headers: { apikey: 'local-public', ...(admin ? { cookie } : {}), ...(service ? { apikey: 'local-service', authorization: 'Bearer local-service' } : {}), ...headers } }, {
      writeHead(status, values) { output.status = status; output.headers = values; }, end(body) { output.raw = body; output.body = body === undefined ? undefined : JSON.parse(body); },
    });
    return output;
  };
  return { request, snapshot, before, stats: adapter.stats };
}

test('offline catalog serves all saved admin products including drafts with exact stored prices', async () => {
  const f = fixture(); const result = await f.request(undefined, { admin: true });
  assert.equal(result.status, 200); assert.deepEqual(result.body, f.before.products);
  assert.equal(result.body[0].price, '55.50'); assert.equal(result.body[1].stock, 0);
  assert.equal(result.headers['content-range'], '0-2/3');
});
test('offline public reads retain visibility and protect costs and saved orders', async () => {
  const f = fixture(); const result = await f.request();
  assert.deepEqual(result.body.map(row => row.sku), ['A', 'C']);
  assert.ok(result.body.every(row => !('cost' in row)));
  assert.ok((await f.request('/rest/v1/products?select=sku,cost')).body.every(row => !('cost' in row)));
  assert.deepEqual((await f.request('/rest/v1/store_settings?key=eq.orders')).body, []);
  assert.equal((await f.request('/rest/v1/store_settings?key=eq.orders', { admin: true })).body[0].value, f.before.settings[0].value);
});
test('offline adapter rejects every mutation and RPC without modifying its source', async () => {
  const f = fixture();
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) for (const path of ['/rest/v1/products', '/rest/v1/store_settings', '/rest/v1/rpc/commit_pos_sale', '/storage/v1/object/file']) assert.equal((await f.request(path, { method, service: true })).status, 403);
  assert.equal(f.stats.blockedWrites, 16); assert.deepEqual(f.snapshot, f.before);
  assert.deepEqual((await f.request(undefined, { admin: true })).body, f.before.products);
  assert.equal((await f.request('/rest/v1/rpc/fanzzy_checkout', { service: true })).status, 404);
});
test('offline read authentication cannot be replaced with an old production token', async () => {
  const f = fixture();
  assert.equal((await f.request(undefined, { headers: { apikey: 'wrong', authorization: 'Bearer production-session' } })).status, 401);
  assert.equal((await f.request(undefined, { headers: { origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await f.request('//other.invalid/rest/v1/products')).status, 403);
  assert.deepEqual((await f.request(undefined, { service: true })).body, f.before.products);
});
test('offline adapter applies SKU, category, status, null and list filters', async () => {
  const f = fixture();
  for (const [query, expected] of [['sku=eq.A', ['A']], ['status=neq.Draft', ['A', 'C']], ['vendor_id=is.null', ['A', 'B']], ['sku=in.(A,C)', ['A', 'C']], ['name=ilike.*RING*', ['A', 'C']]]) assert.deepEqual((await f.request('/rest/v1/products?' + query, { admin: true })).body.map(row => row.sku), expected);
  assert.equal((await f.request('/rest/v1/products?sku=unknown.A', { admin: true })).status, 400);
});
test('offline projection and ordering preserve the saved schema and vendor relationship', async () => {
  const f = fixture();
  const rows = (await f.request('/rest/v1/products?select=sku,price&order=created_at.desc&limit=1', { admin: true })).body;
  assert.deepEqual(rows, [{ sku: 'C', price: 100 }]);
  assert.equal((await f.request('/rest/v1/products?select=*,vendors(business_name,slug)&sku=eq.C', { admin: true })).body[0].vendors.slug, 'fixture');
  const missing = await f.request('/rest/v1/products?select=sku,customer_visible');
  assert.equal(missing.status, 400); assert.equal(missing.body.code, '42703');
  assert.equal((await f.request('/rest/v1/purchase_orders', { service: true })).body.code, 'PGRST205');
});
test('offline ranges are stable and never silently truncate the catalog', async () => {
  const f = fixture();
  const result = await f.request('/rest/v1/products?order=created_at.asc', { admin: true, headers: { range: '1-2' } });
  assert.deepEqual(result.body.map(row => row.sku), ['B', 'C']); assert.equal(result.headers['content-range'], '1-2/3');
  assert.equal((await f.request('/rest/v1/products?offset=-1')).status, 400);
  const head = await f.request(undefined, { method: 'HEAD', admin: true }); assert.equal(head.raw, undefined); assert.equal(head.headers['content-range'], '0-2/3');
});
test('offline saved rows are isolated from changes to the fixture object', async () => {
  const f = fixture(); f.snapshot.products[0].price = 900;
  assert.equal((await f.request(undefined, { admin: true })).body[0].price, '55.50');
});
test('offline launcher reads no environment credentials and starts no database or snapshot refresh', () => {
  const source = readFileSync(new URL('../scripts/start-offline-snapshot.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.env\.local|loadSanitizedEnv|startLocalDatabase|snapshot-production-readonly/);
  assert.match(source, /createOfflineSnapshotHandler/); assert.match(source, /live-readonly-network/);
  const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  assert.match(config, /FANZZY_LOCAL_OFFLINE_SNAPSHOT/); assert.match(config, /\*\*\/\.local-\*\/\*\*/);
});
