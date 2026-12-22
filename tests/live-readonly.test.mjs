import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLiveReadOnlyHandler, readOnlyLocalRequest } from '../scripts/live-readonly-proxy.mjs';

function fixture() {
  const calls = [];
  const proxy = createLiveReadOnlyHandler({
    baseUrl: 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co',
    serviceKey: 'qa-server-secret', publicKey: 'qa-anon', localServiceKey: 'qa-local-server', localPublicKey: 'qa-local-anon', adminSecret: 'qa-cookie-secret', origin: 'http://localhost:3010',
    upstreamFetch: async (url, init) => { calls.push({ url, init }); return new Response('[{"sku":"QA-READ","price":125}]', { headers: { 'content-range': '0-0/1' } }); },
  });
  async function request(method = 'GET', url = '/rest/v1/products?select=sku,price', extra = {}) {
    const output = {};
    await proxy.handler({ method, url, headers: { apikey: 'qa-local-anon', ...extra } }, {
      writeHead(status, headers) { output.status = status; output.headers = headers; },
      end(body) { output.body = String(body); },
    });
    return output;
  }
  return { ...proxy, calls, request };
}

test('mutations including RPC, uploads and auth cannot reach production', async () => {
  const f = fixture();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const path of ['/rest/v1/products', '/rest/v1/store_settings', '/rest/v1/rpc/fanzzy_checkout', '/storage/v1/object/public/file', '/auth/v1/token']) {
      assert.equal((await f.request(method, path)).status, 403);
    }
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.stats.blockedWrites, 20);
});

test('GET is constrained to approved database tables, never RPC or auth', async () => {
  const f = fixture();
  for (const path of ['/rest/v1/rpc/commit_pos_sale', '/auth/v1/user', '/functions/v1/customer-auth', '/rest/v1/vendor_users', '//evil.test/rest/v1/products']) {
    const result = await f.request('GET', path);
    assert.equal(result.status, 403);
  }
  assert.equal(f.calls.length, 0);
});

test('app network preload rejects external fetch and sockets before connecting', () => {
  const guard = fileURLToPath(new URL('../scripts/live-readonly-network.cjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--require', guard, '-e', `
    const assert=require('node:assert/strict');
    assert.throws(()=>fetch('https://example.invalid/pay'),/External network disabled/);
    assert.throws(()=>require('node:https').get('https://example.invalid/pay'),/External network disabled/);
    assert.throws(()=>require('node:net').connect({host:'example.invalid',port:443}),/External sockets disabled/);
  `], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
});

test('anonymous reads never inherit a browser production bearer token', async () => {
  const f = fixture();
  const result = await f.request('GET', '/rest/v1/products?select=sku,price', { authorization: 'Bearer old-production-session' });
  assert.equal(result.status, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer qa-anon');
  assert.deepEqual(JSON.parse(result.body), [{ sku: 'QA-READ', price: 125 }]);
});

test('signed local admin session can read current orders without production login', async () => {
  const f = fixture();
  const signature = createHmac('sha256', 'qa-cookie-secret').update('authenticated').digest('base64url');
  await f.request('GET', '/rest/v1/store_settings?key=eq.orders&select=value', { cookie: `fanzzy_admin_session=authenticated.${signature}` });
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer qa-server-secret');
  assert.equal(f.calls[0].init.method, 'GET');
  assert.equal(f.calls[0].url.searchParams.get('key'), 'eq.orders');
});

test('untrusted origins and credentials cannot access the local data proxy', async () => {
  const f = fixture();
  assert.equal((await f.request('GET', undefined, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await f.request('GET', undefined, { apikey: 'bad' })).status, 401);
  assert.equal(f.calls.length, 0);
});

test('local API blocks automatic payment sync, OTP, checkout and record changes', () => {
  for (const path of ['/api/razorpay/sync-payments', '/api/customer-auth/send-otp', '/api/checkout', '/api/admin/pos-checkout', '/api/admin/local-catalog-schema']) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) assert.equal(readOnlyLocalRequest(method, path), false);
  }
  assert.equal(readOnlyLocalRequest('POST', '/api/admin-auth'), true);
  assert.equal(readOnlyLocalRequest('GET', '/api/admin/orders'), true);
  assert.equal(readOnlyLocalRequest('GET', '/admin'), true);
  assert.equal(readOnlyLocalRequest('PATCH', '/local-db/rest/v1/products'), false);
});

test('viewer access permits local POS authentication and only explicit read routes', () => {
  assert.equal(readOnlyLocalRequest('POST', '/api/pos-auth'), true);
  for (const path of ['/api/admin/pos-refunds', '/api/admin/vendors', '/api/admin/vendor-reports', '/api/admin/vendor-commissions', '/api/admin/vendor-payouts', '/api/admin/vendors/qa-id/products', '/api/admin/vendors/qa-id/orders', '/api/admin/purchase-orders', '/api/admin/purchase-orders/00000000-0000-0000-0000-000000000001']) {
    assert.equal(readOnlyLocalRequest('GET', path), true, path);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(readOnlyLocalRequest(method, path), false, `${method} ${path}`);
  }
  for (const path of ['/api/admin/vendors/qa-id/reset-password', '/api/admin/purchase-orders/00000000-0000-0000-0000-000000000001/receipts', '/api/admin/pos-sales']) assert.equal(readOnlyLocalRequest('GET', path), false);
});
