import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { localOrderViewConfig } from '../scripts/local-order-view-config.mjs';

const compiled = ts.transpileModule(readFileSync(new URL('../lib/local-order-view.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const api = {};
new Function('exports', compiled)(api);
const context = { environment: 'local-test', mode: 'production-snapshot', view: 'copied-live-only', copiedIds: '["COPIED","COPIED-TEST-NAME"]', pathname: '/admin' };

test('copied admin view excludes local-only orders without mutating, reordering or reclassifying copied records', () => {
  const orders = [{ id: 'LOCAL-ONLY', total: '55' }, { id: 'COPIED-TEST-NAME', customer: 'Test customer', historyRemoved: true }, { id: 'COPIED', status: 'Cancelled' }];
  const before = structuredClone(orders);
  const result = api.filterLocalOrderView(orders, context);
  assert.deepEqual(result.map(order => order.id), ['COPIED-TEST-NAME', 'COPIED']);
  assert.deepEqual(orders, before);
  assert.equal(result[0], orders[1]);
});

test('production, ordinary fixtures, customer history and POS keep their complete order list', () => {
  const orders = [{ id: 'LOCAL-ONLY' }];
  for (const patch of [{ environment: 'production' }, { mode: 'test-fixtures' }, { view: '' }, { view: 'all-local-orders' }, { pathname: '/' }, { pathname: '/pos' }, { pathname: '/administrator' }]) {
    assert.equal(api.filterLocalOrderView(orders, { ...context, ...patch }), orders);
  }
});

test('missing or malformed copied IDs fail explicitly instead of displaying a mixed list', () => {
  for (const copiedIds of ['', 'bad JSON', '{}', '[1]', '[""]']) {
    assert.throws(() => api.filterLocalOrderView([], { ...context, copiedIds }));
  }
  assert.deepEqual(api.filterLocalOrderView([{ id: 'LOCAL-ONLY' }], { ...context, copiedIds: '[]' }), []);
});

test('explicit local admin view includes new test purchases even when a tab retained the copied-only environment', () => {
  const orders=[{id:'NEW-PAID-LOCAL'},{id:'COPIED'}];
  assert.equal(api.filterLocalOrderView(orders,{...context,search:'?local-orders=all'}),orders);
  assert.equal(api.resolveLocalOrderView({...context,search:'?local-orders=all'}),'all-local-orders');
  for(const patch of [{environment:'production'},{mode:'test-fixtures'},{pathname:'/'},{pathname:'/pos'}]) {
    assert.equal(api.resolveLocalOrderView({...context,...patch,search:'?local-orders=all'}),'');
  }
});

test('non-local build configuration never reads private local files or embeds copied IDs', () => {
  const read = () => { throw Error('Local data must not be read'); };
  for (const env of [{}, { FANZZY_ENV: 'production' }, { FANZZY_ENV: 'local-test', FANZZY_LOCAL_WRITABLE_SANDBOX: '1', NEXT_PUBLIC_FANZZY_DATA_MODE: 'test-fixtures' }]) {
    assert.deepEqual(localOrderViewConfig('/unused', env, read), { view: '', copiedIds: '[]' });
  }
});

test('all local orders view requires local sandbox opt-in and does not read copied customer IDs', () => {
  const env = { FANZZY_ENV: 'local-test', FANZZY_LOCAL_WRITABLE_SANDBOX: '1', NEXT_PUBLIC_FANZZY_DATA_MODE: 'production-snapshot', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3038/local-db' };
  const read = path => { assert.ok(path.endsWith('order-view.json')); return '{"mode":"all-local-orders"}'; };
  assert.deepEqual(localOrderViewConfig('/fixture',env,read),{view:'all-local-orders',copiedIds:'[]'});
});

test('copied admin configuration is opt-in and reads IDs only from the existing saved copy', () => {
  const env = { FANZZY_ENV: 'local-test', FANZZY_LOCAL_WRITABLE_SANDBOX: '1', NEXT_PUBLIC_FANZZY_DATA_MODE: 'production-snapshot', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3038/local-db' };
  const paths = [];
  const read = path => {
    paths.push(path);
    return path.endsWith('order-view.json') ? '{"mode":"copied-live-only"}'
      : JSON.stringify({ version: 1, source: 'production-orders-read-only', settings: [{ key: 'orders', value: '[{"id":"COPIED"}]' }] });
  };
  assert.deepEqual(localOrderViewConfig('/fixture', env, read), { view: 'copied-live-only', copiedIds: '["COPIED"]' });
  assert.equal(paths.length, 2);
  assert.throws(() => localOrderViewConfig('/fixture', { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' }, read), /loopback/);
});
