import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { localPreviewImageSource } from '../lib/local-preview-image.ts';

const displayImage = source => localPreviewImageSource(source, { environment: 'local-test', databaseUrl: 'http://localhost:3038/local-db' });

const source = await readFile(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('admin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const workspace = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'PosWorkspace');
const functions = new Map();
let preview, cartBar;
function visit(node) {
  if (ts.isVariableDeclaration(node)) functions.set(node.name.getText(ast), node.getText(ast));
  if (ts.isJsxExpression(node) && node.expression?.getText(ast).startsWith('readOnlyPos && localBillPreviewOpen')) preview = node.expression.getText(ast);
  if (ts.isJsxExpression(node) && node.expression?.getText(ast).startsWith('readOnlyPos && cartUnits > 0')) cartBar = node.expression.getText(ast);
  ts.forEachChild(node, visit);
}
visit(workspace);
const selection = { key: 'QA-LOCAL', sku: 'QA-LOCAL', productName: 'QA Preview Product', price: '₹200', stock: 3 };
const product = { sku: 'QA-LOCAL', name: selection.productName, status: 'Published', stock: 3, price: '₹200' };
function runtime() {
  const state = { cart: {}, errors: [] };
  const denied = () => { throw new Error('Preview must not persist records, use payments or contact services'); };
  const context = {
    readOnlyPos: true, cart: state.cart, hasPosSalePrice: s => Number(s.price.replace('₹', '')) > 0,
    setError: value => state.errors.push(value),
    setCart: fn => { state.cart = typeof fn === 'function' ? fn(state.cart) : fn; context.cart = state.cart; },
    setLastProduct() {}, setVariantPickerProduct() {}, setLastSale() {}, setPaymentPanelOpen() {},
    setInputValue() {}, setProductSearch() {}, onNotify() {},
    lastAutoLookupRef: { current: '' }, window: { requestAnimationFrame() {} },
    useCallback: fn => fn, persistPosHeldBills: denied, setHeldBills: denied,
    fetch: denied, saveStoreSetting: denied,
  };
  vm.createContext(context);
  const names = ['addSelection', 'completeSale', 'openPaymentPanel', 'holdSale', 'resumeHeldBill', 'saveHeldBills'];
  const code = names.map(name => {
    assert.ok(functions.has(name), name);
    return `const ${functions.get(name)};`;
  }).join('\n') + `\nglobalThis.handlers = { ${names.join(',')} };`;
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { state, ...context.handlers };
}

test('read-only live preview permits only in-memory product selection and keeps stock/prices intact', () => {
  const before = structuredClone({ selection, product });
  const r = runtime();
  r.addSelection(selection, product);
  r.addSelection(selection, product);
  assert.equal(r.state.cart[selection.key].quantity, 2);
  assert.deepEqual({ selection, product }, before);
});

test('local preview still prevents overstock, zero-price and draft selections', () => {
  const r = runtime();
  for (let i = 0; i < 4; i++) r.addSelection(selection, product);
  assert.equal(r.state.cart[selection.key].quantity, 3);
  assert.match(r.state.errors.at(-1), /Only 3/);
  const invalid = runtime();
  invalid.addSelection({ ...selection, price: '₹0' }, product);
  invalid.addSelection(selection, { ...product, status: 'Draft' });
  assert.equal(Object.keys(invalid.state.cart).length, 0);
});

test('sale, payment and saved-bill handlers reject preview requests before side effects', async () => {
  const r = runtime();
  await r.completeSale();
  r.openPaymentPanel();
  r.holdSale();
  r.resumeHeldBill({});
  r.saveHeldBills([]);
  assert.equal(r.state.errors.length, 4);
  assert.match(r.state.errors[0], /Creating orders and payments is disabled/);
});

test('bill preview renders current lines and totals without any submit/payment action', () => {
  assert.ok(preview);
  const code = ts.transpileModule(`const ${functions.get("renderBillPreviewItems")}; return (${preview});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const render = new Function('React', 'localPreviewImageSource', 'readOnlyPos', 'localBillPreviewOpen', 'cartLines', 'cartUnits', 'subtotal', 'discount', 'total', 'parseMoney', 'formatPosPaymentCurrency', 'setLocalBillPreviewOpen', 'updateQuantity', 'clearSale', 'posProductPlaceholderImage', 'handlePosProductImageError', code);
  const changes = [];
  const tree = render(React, displayImage, true, true, [{ selection: { ...selection, image: 'http://127.0.0.1:3038/local-db/storage/v1/object/public/fanzzy-assets/products/fixture.jpg', variantName: 'Gold' }, quantity: 2 }], 2, 400, 50, 350,
    value => Number(value.replace('₹', '')), value => `₹${value}`, () => {}, (item, delta) => changes.push([item.key, delta]), () => {}, '/fanzzy-mark.png', () => {});
  const html = renderToStaticMarkup(tree);
  assert.match(html, /LOCAL PREVIEW/);
  assert.match(html, /QA Preview Product/);
  assert.match(html, /QA-LOCAL · Gold/);
  assert.match(html, /src="\/local-db\/storage\/v1\/object\/public\/fanzzy-assets\/products\/fixture.jpg"/);
  assert.match(html, /Quantity for QA Preview Product/);
  assert.match(html, /₹400/);
  assert.match(html, /₹350/);
  assert.equal((html.match(/<button\b/g) || []).length, 5);
  assert.match(html, /Close preview/);
  assert.doesNotMatch(html, /<form|type="submit"|Complete sale|Pay now/);
  const buttons = [];
  const walk = node => {
    if (!React.isValidElement(node)) return;
    if (node.type === 'button') buttons.push(node);
    React.Children.forEach(node.props.children, walk);
  };
  walk(tree);
  buttons.find(button => button.props['aria-label'] === 'Increase bill preview QA Preview Product').props.onClick();
  buttons.find(button => button.props['aria-label'] === 'Decrease bill preview QA Preview Product').props.onClick();
  buttons.find(button => button.props['aria-label'] === 'Remove bill preview QA Preview Product').props.onClick();
  assert.deepEqual(changes, [['QA-LOCAL', 1], ['QA-LOCAL', -1], ['QA-LOCAL', -2]]);

});


test('dismissing the floating bill bar hides it without changing the selected products', () => {
  assert.ok(cartBar);
  const code = ts.transpileModule(`return (${cartBar});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const render = new Function('React', 'readOnlyPos', 'cartUnits', 'localBillPreviewOpen', 'localCartBarDismissed', 'total', 'formatPosPaymentCurrency', 'setLocalBillPreviewOpen', 'setLocalCartBarDismissed', code);
  const cart = [{ selection, quantity: 3 }];
  const before = structuredClone(cart);
  let dismissed = false;
  const draw = () => render(React, true, 3, false, dismissed, 600, n => `₹${n}`, () => {}, value => { dismissed = value; });
  const tree = draw();
  const close = React.Children.toArray(tree.props.children).find(child => child.props?.['aria-label'] === 'Dismiss bill bar');
  assert.ok(close);
  assert.equal(close.props.type, 'button');
  close.props.onClick();
  assert.equal(dismissed, true);
  assert.equal(draw(), false);
  assert.deepEqual(cart, before);
});
