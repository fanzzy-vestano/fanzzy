import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { posHandlerFixture } from './helpers/pos-handler-fixture.mjs';
import { sourceHandler } from './helpers/source-handler.mjs';

test('each successful POS payment opens printing only after the sale is saved', async () => {
  for (const method of ['Cash', 'UPI', 'Card', 'Split']) {
    let release;
    const sale = posHandlerFixture({ method, gate: new Promise(resolve => { release = resolve; }) });
    const completing = sale.complete();
    assert.equal(sale.state.saleCompleteOpen, false);
    assert.equal(sale.state.sale, null);
    release();
    await completing;
    assert.equal(sale.state.error, '');
    assert.equal(sale.state.saved.length, 1);
    assert.equal(sale.state.saleCompleteOpen, true);
    assert.equal(sale.state.panel, false);
    assert.strictEqual(sale.state.sale, sale.state.saved[0]);
  }
});

test('failed, invalid and read-only checkouts never open sale confirmation', async () => {
  for (const options of [
    { fail: true },
    { overrides: { requireCustomerName: () => false } },
    { overrides: { paymentMethodChosen: false } },
    { overrides: { readOnlyPos: true } },
  ]) {
    const sale = posHandlerFixture(options);
    await sale.complete();
    assert.equal(sale.state.saleCompleteOpen, false);
    assert.equal(sale.state.sale, null);
    assert.equal(sale.state.saved.length, 0);
  }
});

test('retry confirms the saved POS reference without discarding the current bill', async () => {
  const pending = { id: '#FZ-POS-SAVED01', total: '₹55', items: [{ productId: 'TEST-RING', quantity: 1 }] };
  const sale = posHandlerFixture({ overrides: { readPendingPosSale: () => pending } });
  await sale.retry();
  assert.deepEqual(sale.state.calls, [pending]);
  assert.equal(sale.state.sale.id, pending.id);
  assert.equal(sale.state.pending, null);
  assert.equal(sale.state.saleCompleteOpen, true);
  assert.equal(sale.state.cart, null);
  assert.ok(sale.state.events.includes('fanzzy-products-updated'));
});

const componentSource = readFileSync(new URL('../app/admin/PosSaleCompleteDialog.tsx', import.meta.url), 'utf8');
const componentCode = ts.transpileModule(componentSource, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;

// Execute the real component and click handlers with only React state and I/O
// replaced. No app database, checkout endpoint or payment provider is loaded.
function dialogFixture(onPrint) {
  const values = [];
  let index = 0, closed = 0;
  const state = initial => {
    const position = index++;
    if (!(position in values)) values[position] = typeof initial === 'function' ? initial() : initial;
    return [values[position], value => { values[position] = typeof value === 'function' ? value(values[position]) : value; }];
  };
  const react = { ...React, useState: state, useRef: initial => state({ current: initial })[0], useEffect() {} };
  const componentModule = { exports: {} };
  new Function('require', 'module', 'exports', componentCode)(name => {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'lucide-react') return icons;
    if (name.endsWith('.module.css')) return { default: new Proxy({}, { get: (_target, key) => String(key) }) };
    throw Error(`Unexpected dependency: ${name}`);
  }, componentModule, componentModule.exports);
  const order = Object.freeze({ id: '#FZ-POS-SYNTHETIC', total: '₹199' });
  const draw = () => {
    index = 0;
    return componentModule.exports.default({ order, onPrint, onClose: () => { closed++; } });
  };
  const buttons = () => {
    const result = [];
    function visit(node) {
      if (!React.isValidElement(node)) return;
      if (node.type === 'button') result.push(node);
      React.Children.forEach(node.props.children, visit);
    }
    visit(draw());
    return result;
  };
  return { draw, buttons, order, closed: () => closed };
}

test('completed bill displays its saved number and total with Print bill and New sale actions', () => {
  const dialog = dialogFixture(async () => true);
  const html = renderToStaticMarkup(dialog.draw());
  assert.match(html, /Sale completed/);
  assert.match(html, /#FZ-POS-SYNTHETIC/);
  assert.match(html, /₹199/);
  assert.match(html, /Print bill/);
  assert.match(html, /New sale/);
  assert.doesNotMatch(html, /type="submit"|Complete sale|Choose payment/);
  dialog.buttons().find(button => button.props.className === 'next').props.onClick();
  assert.equal(dialog.closed(), 1);
});

test('printing failures keep the saved bill open and allow retry without resubmitting a sale', async () => {
  for (const failure of [() => false, () => { throw Error('Print unavailable'); }]) {
    let attempts = 0;
    const dialog = dialogFixture(async () => ++attempts === 1 ? failure() : true);
    dialog.buttons().find(button => button.props.className === 'print').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(renderToStaticMarkup(dialog.draw()), /role="alert"/);
    assert.match(renderToStaticMarkup(dialog.draw()), /Your sale is already saved/);
    assert.equal(dialog.closed(), 0);
    dialog.buttons().find(button => button.props.className === 'print').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 2);
    assert.doesNotMatch(renderToStaticMarkup(dialog.draw()), /role="alert"/);
    assert.equal(dialog.closed(), 0);
    assert.equal(dialog.order.total, '₹199');
  }
});

test('duplicate print clicks are serialized while the print options open', async () => {
  let release, prints = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const dialog = dialogFixture(async () => { prints++; await gate; return true; });
  const button = dialog.buttons().find(candidate => candidate.props.className === 'print');
  button.props.onClick();
  button.props.onClick();
  assert.equal(prints, 1);
  assert.ok(dialog.buttons().every(candidate => candidate.props.disabled));
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(dialog.buttons().every(candidate => !candidate.props.disabled));
});

test('printing invokes the existing receipt printer synchronously with the saved server order', async () => {
  const printed = [];
  const order = { id: '#FZ-POS-SERVER', total: '₹199', items: [{ name: 'Synthetic item', quantity: 1, price: '₹199' }] };
  const print = sourceHandler('app/admin/page.tsx', 'reprintPosSale', 'PosWorkspace')({
    printOrderBill: candidate => { printed.push(candidate); return true; }, onNotify() {},
  });
  const pending = print(order);
  assert.deepEqual(printed, [order]);
  assert.equal(await pending, true);
});
