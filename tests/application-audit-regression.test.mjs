import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { withOpeningPurchaseCosts, receivePurchase } from '../lib/purchase-entry.ts';
import { createCatalogRefreshQueue, withCatalogTimeout } from '../lib/catalog/refresh-queue.ts';
import { maximumStoreImageBytes, validateStoreImage } from '../lib/store-image-upload.ts';
import ts from 'typescript';
import { activeReportSales } from '../lib/report-sales.ts';
import { sourceHandler } from './helpers/source-handler.mjs';

test('first receipt includes known opening inventory without replacing an existing ledger', () => {
  const opening = [{ productSku: 'RING', stock: 20, cost: 100 }];
  const costs = withOpeningPurchaseCosts({}, opening, '2026-12-21');
  const purchase = { status: 'Confirmed', lines: [{ id: 'one', productSku: 'RING', productName: 'Synthetic ring', quantity: 4, freeQuantity: 1, piecesPerUnit: 1, unitPrice: 100, gstRate: 3, discountPercent: 10, recoverableGst: true, receivedQuantity: 0 }], receipts: [], additionalCharges: 0 };
  const receipt = { id: 'audit-1', receivedAt: '2026-12-21', quantities: { one: 5 } };
  const result = receivePurchase(purchase, receipt, costs);
  assert.equal(result.costs['RING::'].quantity, 25);
  assert.equal(result.costs['RING::'].cost, 94.4);
  assert.equal(receivePurchase(result.purchase, receipt, result.costs).applied, false);
  const existing = { 'RING::': { quantity: 0, cost: 0, updatedAt: 'earlier' } };
  assert.deepEqual(withOpeningPurchaseCosts(existing, opening, 'now'), existing);
  assert.deepEqual(costs['RING::'], { quantity: 20, cost: 100, updatedAt: '2026-12-21' });
});

test('opening variant costs stay isolated and unknown costs are not invented', () => {
  const costs = withOpeningPurchaseCosts({}, [
    { productSku: 'RING', variantName: 'Gold', stock: 3, cost: 50 },
    { productSku: 'RING', variantName: 'Silver', stock: 8, cost: 40 },
    { productSku: 'UNKNOWN', stock: 3, cost: 0 },
    { productSku: 'INVALID', stock: Infinity, cost: 20 },
  ], 'now');
  assert.equal(costs['RING::Gold'].quantity, 3);
  assert.equal(costs['RING::Silver'].cost, 40);
  assert.equal(Object.keys(costs).length, 2);
});

test('catalog refresh bursts run once plus one queued refresh, with no concurrent calls', async () => {
  let release, calls = 0, concurrent = 0, peak = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const queue = createCatalogRefreshQueue(async () => { calls++; concurrent++; peak = Math.max(peak, concurrent); await gate; concurrent--; }, error => { throw error; });
  const first = queue.run();
  for (let index = 0; index < 12; index++) queue.run();
  assert.equal(calls, 1);
  release(); await first;
  assert.equal(calls, 2); assert.equal(peak, 1);
  queue.dispose(); await queue.run(); assert.equal(calls, 2);
});

test('catalog timeout, rejection and queue disposal do not leave an unhandled failure', async () => {
  await assert.rejects(withCatalogTimeout(new Promise(() => {}), 5), /timed out/);
  assert.equal(await withCatalogTimeout(Promise.resolve('ok'), 50), 'ok');
  let errors = 0;
  const queue = createCatalogRefreshQueue(async () => { throw Error('offline'); }, () => errors++);
  await queue.run(); await queue.run(); assert.equal(errors, 2);
  queue.dispose(); await queue.run(); assert.equal(errors, 2);
});

test('upload accepts supported image signatures and rejects spoofed, empty and oversized files', async () => {
  const samples = [
    ['image/png', [137,80,78,71,13,10,26,10]], ['image/jpeg', [255,216,255]],
    ['image/webp', [...Buffer.from('RIFF0000WEBP')]], ['image/gif', [...Buffer.from('GIF89a')]],
  ];
  for (const [type, header] of samples) await validateStoreImage(new File([Uint8Array.from(header)], 'synthetic.image', { type }));
  await assert.rejects(validateStoreImage(new File(['<script>bad</script>'], 'fake.png', { type: 'image/png' })), /valid PNG/);
  await assert.rejects(validateStoreImage(new File([], 'empty.png', { type: 'image/png' })), /non-empty/);
  await assert.rejects(validateStoreImage(new File([new Uint8Array(maximumStoreImageBytes + 1)], 'big.png', { type: 'image/png' })), /10 MB/);
  await assert.rejects(validateStoreImage(new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })), /valid PNG/);
});

test('every local-test layout omits analytics and isolated audit blocks external browser requests', () => {
  const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /!localTest && <script defer/);
  const plugin = readFileSync(new URL('../scripts/isolated-audit-plugin.mjs', import.meta.url), 'utf8');
  assert.match(plugin, /Content-Security-Policy/);
  assert.match(plugin, /default-src 'self'/);
  const launcher = readFileSync(new URL('../scripts/start-isolated-audit.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(launcher, /readFileSync|loadSanitizedEnv/);
  assert.match(launcher, /if \(existsSync\(resolve\(directory\)\)\)/);
});

function posHarness({ readOnly = false, invalidCustomer = false, fail = false, gate = Promise.resolve() } = {}) {
  const source = readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('admin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const workspace = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'PosWorkspace');
  let handler;
  function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'completeSale') handler = node.initializer; ts.forEachChild(node, visit); }
  visit(workspace); assert.ok(handler);
  const code = ts.transpileModule(`return (${handler.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const state = { calls: [], error: '', sale: null, busy: false };
  const product = { sku: 'AUDIT-RING', name: 'Synthetic ring', status: 'Published', stock: 5 };
  const noop = () => {};
  const scope = {
    readOnlyPos: readOnly, paymentPanelOpen: true, paymentMethodChosen: true, cartLines: [{ product, selection: { stock: 5, price: '₹55' }, quantity: 2 }], products: [product],
    checkoutBusy: false, checkoutBusyRef: { current: false }, paymentTotal: 100, total: 100, discount: 10,
    requireCustomerName: () => !invalidCustomer, requireValidCustomerPhone: () => true,
    paymentMethod: 'Cash', splitPaymentIsComplete: true, posExchangeReceipt: null, customerName: 'SYNTHETIC', customerPhone: '',
    appliedPosCoupon: null, appliedPosPromotion: null, roundOffAmount: 0, splitCashPaise: null, splitUpiPaise: null,
    parseMoney: value => Number(String(value).replace(/[^\d.]/g, '')), formatPosPaymentCurrency: value => `₹${value}`,
    commitAtomicPosSale: async order => { state.calls.push(order); await gate; if (fail) throw Error('Synthetic save failed'); return { order, orders: [order], products: [{ sku: product.sku, stock: 3, status: 'Published' }] }; },
    setError: value => { state.error = value; }, setCheckoutBusy: value => { state.busy = value; }, setLastSale: value => { state.sale = value; },
    readPendingPosSale: () => null, setPendingPosSale: noop,
    setSaleCompleteOpen: noop,
    window: { dispatchEvent: noop, requestAnimationFrame: callback => callback() }, inputRef: { current: { focus: noop } },
    browserLocalStorage: { setItem: () => false }, dataCacheKey: value => value, prepareBrowserStorage: async () => {},
    readPosSales: () => [], persistPosSales: async () => {}, setPosSales: noop, setProducts: noop, persistCatalog: noop,
    setCart: noop, setDiscountValue: noop, setPosCouponCode: noop, setPaymentPanelOpen: noop, setSplitCashAmount: noop, setSplitUpiAmount: noop,
    setCustomerName: noop, setCustomerPhone: noop, setCustomerPhoneInvalid: noop, setLastProduct: noop, setPosExchangeReceipt: noop,
    setPaymentMethodChosen: noop, setRoundOffOverride: noop, onNotify: noop,
  };
  scope.finishCommittedSale = sourceHandler('app/admin/page.tsx', 'finishCommittedSale', 'PosWorkspace')(scope);
  const complete = new Function(...Object.keys(scope), code)(...Object.values(scope));
  return { complete, state, lock: scope.checkoutBusyRef };
}

test('current POS checkout rejects read-only and invalid customer requests without writes', async () => {
  for (const options of [{ readOnly: true }, { invalidCustomer: true }]) {
    const harness = posHarness(options); await harness.complete();
    assert.equal(harness.state.calls.length, 0); assert.equal(harness.state.sale, null);
  }
});

test('current POS checkout serializes simultaneous clicks and keeps itemized totals', async () => {
  let release;
  const harness = posHarness({ gate: new Promise(resolve => { release = resolve; }) });
  const first = harness.complete(); const second = harness.complete();
  assert.equal(harness.state.calls.length, 1); assert.equal(harness.lock.current, true);
  release(); await Promise.all([first, second]);
  assert.equal(harness.state.calls.length, 1); assert.equal(harness.state.error, '');
  assert.equal(harness.state.sale.total, '₹100'); assert.equal(harness.state.sale.items[0].quantity, 2);
  assert.equal(harness.state.sale.paymentStatus, 'cod_collected'); assert.equal(harness.lock.current, false);
});

test('current POS checkout unlocks after backend failure without reporting success', async () => {
  const harness = posHarness({ fail: true }); await harness.complete();
  assert.equal(harness.state.sale, null); assert.match(harness.state.error, /Synthetic save failed/);
  assert.equal(harness.lock.current, false); assert.equal(harness.state.busy, false);
});

test('cancelled orders and lines do not inflate sales while history remains intact', () => {
  const orders = [
    { id: 'active', status: 'Delivered', total: 500, items: [{ quantity: 2 }, { quantity: 3, cancelled: true }] },
    { id: 'cancelled', status: 'Cancelled', total: 330, items: [{ quantity: 2 }] },
  ];
  const before = structuredClone(orders);
  const sales = activeReportSales(orders);
  assert.equal(sales.reduce((sum, order) => sum + order.total, 0), 500);
  assert.equal(sales[0].items.reduce((sum, item) => sum + item.quantity, 0), 2);
  assert.deepEqual(orders, before); assert.equal(orders.length, 2);
});

test('editing existing products persists the same total as variant and size stock summaries', () => {
  const source = readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('admin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let helper;
  function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'getReportStockSummary') helper = node.initializer; ts.forEachChild(node, visit); }
  visit(ast); assert.ok(helper);
  const code = ts.transpileModule(`return (${helper.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const summarize = new Function(code)();
  assert.equal(summarize({ stock: 0, variants: [{ name: 'Gold', stock: 3 }, { name: 'Silver', stock: 0 }] }).stock, 3);
  assert.equal(summarize({ stock: 99, variants: [{ name: 'Gold', stock: 0 }] }).stock, 0);
  assert.equal(summarize({ stock: 0, variantType: 'size', sizes: ['M', 'L'], sizeStock: { M: 2, L: 3 } }).stock, 5);
  assert.equal(summarize({ stock: 10 }).stock, 10);
  // New-product creation starts at zero and is covered by the executable save
  // handler tests in product-creation-stock.test.mjs. Existing edits keep their
  // current variant/size totals.
  assert.match(source, /stock: editedProductStock,/);
});
