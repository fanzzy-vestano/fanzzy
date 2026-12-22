import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { offlinePreviewData } from '../scripts/offline-preview-data.mjs';
import { createOfflineSnapshotHandler } from '../scripts/offline-snapshot-proxy.mjs';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync(new URL('../lib/transactional-checkout.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const origin = 'http://127.0.0.1:3036';

function fixture() {
  const orders = [
    { id: 'KEEP', date: '2026-10-16', total: '193', status: 'Delivered', paymentStatus: 'cod_collected', paymentMethod: 'cod' },
    { id: 'OLD-HIDDEN', date: '2026-10-16', total: '1', status: 'Delivered', paymentStatus: 'paid', paymentMethod: 'online' },
    { id: 'PENDING-COD', date: '2026-10-08', total: '100', status: 'Processing', paymentStatus: 'cod_pending', paymentMethod: 'cod' },
  ];
  const source = { version: 1, products: [], categories: [], vendors: [], settings: [
    { key: 'orders', value: JSON.stringify(orders) },
    ...orders.slice(1).map(order => ({ key: `deleted-order:${order.id}`, value: JSON.stringify({ order, deletedAt: '2026-10-17' }) })),
  ] };
  const before = structuredClone(source);
  const preview = offlinePreviewData(source);
  const adapter = createOfflineSnapshotHandler({ snapshot: preview.snapshot, publicKey: 'fixture-public', serviceKey: 'fixture-service', adminSecret: 'fixture-admin', origin });
  const calls = [];
  const env = { FANZZY_ENV: 'local-test', FANZZY_LOCAL_LIVE_READ_ONLY: '1', NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`, SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' };
  const fetcher = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, origin);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    calls.push({ url, init });
    let response;
    await adapter.handler({ method: init.method, url: url.pathname.replace('/local-db', '') + url.search, headers: init.headers }, {
      writeHead(status, headers) { response = { status, headers }; },
      end(body) { response.body = body; },
    });
    return new Response(response.body, { status: response.status, headers: response.headers });
  };
  const api = {};
  let safetyChecks = 0;
  new Function('exports', 'require', 'process', 'fetch', 'URL', compiled)(api, name => {
    if (name === './runtime-safety') return { assertLocalTestServerSafety(value) { assert.equal(value, env); safetyChecks++; } };
    if (name === 'node:crypto') return require(name);
    throw Error(`Unexpected dependency: ${name}`);
  }, { env }, fetcher, URL);
  return { api, orders, source, before, calls, adapter, safetyChecks: () => safetyChecks };
}

test('offline browser setting and authenticated server order reads retain the same complete live order array', async () => {
  const f = fixture();
  const actual = await f.api.readTransactionalOrders();
  assert.deepEqual(actual, f.orders);
  assert.equal(actual.filter(order => order.paymentStatus === 'cod_pending').length, 1);
  assert.equal(actual.filter(order => order.paymentStatus !== 'cod_pending').reduce((sum, order) => sum + Number(order.total), 0), 194);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url.searchParams.get('key'), 'eq.orders');
  assert.equal(f.calls[0].url.searchParams.has('or'), false);
  assert.equal(f.safetyChecks(), 1);
  assert.deepEqual(f.source, f.before);
  assert.equal(f.adapter.stats.blockedWrites, 0);
});
