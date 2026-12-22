import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { receivePurchase } from '../lib/purchase-entry.ts';

const source = readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('admin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && ['saveProduct', 'toCatalogProduct'].includes(node.name.getText(ast))) declarations.set(node.name.getText(ast), node);
  ts.forEachChild(node, visit);
}
visit(ast);
const compiled = ts.transpileModule(`const ${declarations.get('toCatalogProduct').getText(ast).replace(/^toCatalogProduct/, 'convertCatalogProduct')};
const toCatalogProduct = product => { captureProduct(product); return convertCatalogProduct(product); };
const ${declarations.get('saveProduct').getText(ast)};\nreturn saveProduct;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

async function captureCreation(overrides = {}, adjustmentsEnabled = false) {
  let payload, createdProduct;
  const draft = {
    name: 'Synthetic creation only', sku: 'SYNTHETIC-CREATION', barcode: '', hsnCode: '7117', category: 'Rings',
    stock: '99', cost: '₹100', price: '₹150', priceMode: 'manual', gstRate: '0', markup: '50',
    supplierName: '', billName: '', description: '', unit: 'Pieces', returnEligible: true, customerVisible: true,
    variantType: 'normal', sizes: '', sizeStock: {}, variants: [], ...overrides,
  };
  const before = structuredClone(draft);
  const dependencies = {
    newProduct: draft, products: [], createProductBarcode: () => '12345',
    newProductImage: '/synthetic.png', newProductHoverImage: '/synthetic-hover.png', newProductFile: null, newProductHoverFile: null,
    parseProductSizes: value => value.split(',').map(size => size.trim()).filter(Boolean),
    calculatePricing: () => ({ price: '₹150', costWithGst: '₹100' }), normalizeWholeSellingPrice: value => value,
    normalizeSizeStock: value => value, newVariantAdjustmentsEnabled: adjustmentsEnabled,
    newImageAdjustmentsEnabled: false, newHoverAdjustmentsEnabled: false, defaultImageAdjustments: { zoom: 1 },
    isSupabaseReady: true,
    captureProduct: product => { createdProduct = structuredClone(product); },
    saveCatalogProduct: async row => { payload = structuredClone(row); return new Error('Synthetic capture; no database write'); },
    onNotify: () => {},
  };
  await new Function(...Object.keys(dependencies), compiled)(...Object.values(dependencies))();
  assert.deepEqual(draft, before);
  assert.ok(payload);
  assert.equal(payload.stock, 0);
  assert.equal(payload.status, 'Draft');
  assert.equal(createdProduct.stock, 0);
  assert.equal(createdProduct.status, 'Draft');
  return createdProduct;
}

test('creation ignores stale colour-variant and aggregate stock even when a manual price and visibility are enabled', async () => {
  for (const enabled of [false, true]) {
    const variants = [{ name: 'Rose gold', stock: 16, image: '/rose.png', adjustments: { zoom: 2 } }, { name: 'Silver', stock: 6 }];
    const saved = await captureCreation({ variants }, enabled);
    assert.deepEqual(saved.variants.map(row => row.stock), [0, 0]);
    assert.deepEqual(saved.variants.map(row => row.name), ['Rose gold', 'Silver']);
    assert.equal(saved.variants[0].image, '/rose.png');
    assert.equal(saved.variants[0].adjustments.zoom, enabled ? 2 : 1);
  }
});

test('size variants and legacy size lists also save zero opening quantities', async () => {
  const explicit = await captureCreation({ variantType: 'size', variants: [{ name: 'Gold', size: '6', stock: 9 }, { name: 'Silver', size: '7', stock: 12 }], sizeStock: { 6: 9, 7: 12 } });
  assert.deepEqual(explicit.sizes, ['6', '7']);
  assert.deepEqual(explicit.variants.map(row => row.stock), [0, 0]);
  assert.deepEqual(explicit.sizeStock, { 6: 0, 7: 0 });
  const legacy = await captureCreation({ variantType: 'size', sizes: '6, 7', sizeStock: { 6: 9, 7: 12 } });
  assert.deepEqual(legacy.sizes, ['6', '7']);
  assert.deepEqual(legacy.sizeStock, { 6: 0, 7: 0 });
  await captureCreation();
});

test('all creation stock controls are read-only zero fields with purchase-entry guidance', () => {
  const inputs = [];
  function find(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'input'
      && node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'aria-describedby' && attribute.initializer?.getText(ast) === '"new-product-stock-help"')) inputs.push(node);
    ts.forEachChild(node, find);
  }
  find(ast);
  assert.equal(inputs.length, 2);
  for (const input of inputs) {
    const attributes = new Map(input.attributes.properties.filter(ts.isJsxAttribute).map(attribute => [attribute.name.getText(ast), attribute.initializer?.getText(ast)]));
    assert.ok(attributes.has('readOnly'));
    assert.equal(attributes.get('value'), '{0}');
    assert.equal(attributes.has('onChange'), false);
  }
  assert.match(source, /Stock starts at 0\. Add stock by confirming a Purchase Entry\./);
});

test('a subsequent purchase receipt adds its received quantity once to zero opening stock', async () => {
  const saved = await captureCreation({ variants: [{ name: 'Gold', stock: 10 }] });
  const purchase = { id: 'SYNTHETIC-PURCHASE', status: 'Confirmed', additionalCharges: 0, totalDiscount: 0, payments: [], receipts: [], lines: [
    { id: 'line', productSku: saved.sku, productName: saved.name, variantName: 'Gold', unit: 'Pieces', quantity: 10, freeQuantity: 0, piecesPerUnit: 1, unitPrice: 100, gstRate: 0, discountPercent: 0, recoverableGst: true, receivedQuantity: 0 },
  ] };
  const receipt = { id: 'SYNTHETIC-RECEIPT', receivedAt: '2026-12-22T00:00:00.000Z', quantities: { line: 10 } };
  const received = receivePurchase(purchase, receipt, {});
  assert.equal(saved.stock + received.purchase.lines[0].receivedQuantity, 10);
  assert.equal(Object.values(received.costs)[0].quantity, 10);
  assert.equal(receivePurchase(received.purchase, receipt, received.costs).applied, false);
});
