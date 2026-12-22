import assert from 'node:assert/strict';
import test from 'node:test';
import { readOnlyPurchaseOrders } from '../lib/local-readonly-purchase-orders.mjs';
const base = 'http://127.0.0.1:3020/local-db';
function fixture(missing = '', error = null) {
  const calls = [];
  const orders = Array.from({ length: 23 }, (_, index) => ({ id: `qa-${index}`, po_number: `PO-${index}`, supplier_id: 'qa-vendor', supplier: { name: 'QA vendor' }, po_date: '2026-12-20', status: index === 22 ? 'Cancelled' : 'Approved', shipping: 0 }));
  const fetcher = async (input, init) => {
    const url = new URL(input); calls.push({ url, init });
    const table = url.pathname.split('/').at(-1);
    if (error) return Response.json({ code: error }, { status: 403 });
    if (table === missing) return Response.json({ code: 'PGRST205' }, { status: 404 });
    if (table === 'purchase_orders') return Response.json(url.searchParams.has('id') ? orders.filter(o => `eq.${o.id}` === url.searchParams.get('id')) : orders);
    if (table === 'purchase_order_items') return Response.json([{ id: 'qa-line', sku: 'QA-SKU', quantity: 2, unit_price: 50, received: 1 }]);
    if (table === 'purchase_order_history') return Response.json([{ id: 1, status: 'Approved' }]);
    if (table === 'purchase_order_entries') return Response.json([{ id: 'qa-receipt', quantities: { 'qa-line': 1 } }]);
    throw new Error('Unexpected table.');
  };
  return { fetcher, calls };
}
test('PO list reads existing documents and paginates without a transaction', async () => {
  const f = fixture();
  const result = await readOnlyPurchaseOrders(base, 'qa-key', 'list', null, { supplierId: 'qa-vendor', page: 2, receivable: true }, f.fetcher);
  assert.equal(result.total, 22); assert.equal(result.orders.length, 2); assert.equal(result.pageSize, 20);
  assert.equal(result.orders[0].items[0].unit_price, 50);
  assert.ok(f.calls.every(c => c.init.method === 'GET' && !c.url.pathname.includes('/rpc/') && c.init.redirect === 'error'));
});
test('PO detail uses GET-only item, receipt and history reads', async () => {
  const f = fixture();
  const order = await readOnlyPurchaseOrders(base, 'qa-key', 'get', 'qa-0', {}, f.fetcher);
  assert.equal(order.id, 'qa-0'); assert.equal(order.items.length, 1); assert.equal(order.history.length, 1); assert.equal(order.receipts.length, 1);
  assert.ok(f.calls.every(c => c.init.method === 'GET'));
});
test('missing source tables are explicit and never created or replaced with fixtures', async () => {
  const f = fixture('purchase_orders');
  const result = await readOnlyPurchaseOrders(base, 'qa-key', 'list', null, {}, f.fetcher);
  assert.equal(result.sourceAvailable, false); assert.deepEqual(result.orders, []);
  assert.match(result.notice, /not present in the live database/); assert.equal(f.calls.length, 1);
});
test('permission errors and missing item tables cannot masquerade as empty history', async () => {
  await assert.rejects(readOnlyPurchaseOrders(base, 'qa-key', 'list', null, {}, fixture('', '42501').fetcher), /403/);
  await assert.rejects(readOnlyPurchaseOrders(base, 'qa-key', 'get', 'qa-0', {}, fixture('purchase_order_items').fetcher), /items are unavailable/);
});
test('all mutation actions are rejected before any data request', async () => {
  const f = fixture();
  for (const action of ['create', 'edit', 'status', 'receive', 'delete']) await assert.rejects(readOnlyPurchaseOrders(base, 'qa-key', action, 'qa-0', {}, f.fetcher), /changes are disabled/);
  assert.equal(f.calls.length, 0);
});
test('PO viewer cannot target a production URL or an arbitrary proxy', async () => {
  const f = fixture();
  for (const target of ['https://pdrcrkxeyqxqgpwfxqpu.supabase.co', 'http://evil.test:3020/local-db', 'http://localhost/local-db', 'http://user:pass@localhost:3020/local-db']) await assert.rejects(readOnlyPurchaseOrders(target, 'qa-key', 'list', null, {}, f.fetcher), /Loopback/);
  assert.equal(f.calls.length, 0);
});
