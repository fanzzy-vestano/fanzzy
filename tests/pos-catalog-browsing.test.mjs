import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { localPreviewImageSource } from '../lib/local-preview-image.ts';

const displayImage = source => localPreviewImageSource(source, { environment: 'local-test', databaseUrl: 'http://localhost:3038/local-db' });

// Exercise the real POS filtering and JSX without mounting services or effects.
const source = await readFile(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('admin.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const workspace = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'PosWorkspace');
const names = new Set(['posProductPlaceholderImage', 'handlePosProductImageError', 'posCategories', 'visibleProducts']);
const declarations = [];
let categories, results;
function visit(node) {
  if (ts.isVariableDeclaration(node) && names.has(node.name.getText(ast))) declarations.push(`const ${node.getText(ast)};`);
  if (ts.isJsxElement(node) && node.openingElement.attributes.properties.some(a => a.name?.getText(ast) === 'className' && a.initializer?.text === 'pos-category-strip')) categories = node.getText(ast);
  if (ts.isJsxExpression(node) && node.expression?.getText(ast).startsWith('loading ?') && node.expression.getText(ast).includes('pos-product-card')) results = node.expression.getText(ast);
  ts.forEachChild(node, visit);
}
visit(workspace);
assert.equal(declarations.length, 4);
assert.ok(categories && results);
const compiled = ts.transpileModule(`${declarations.join('\n')}\nreturn { categories: (${categories}), results: (${results}), handleImageError: handlePosProductImageError };`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.React },
}).outputText;
const render = new Function('React', 'localPreviewImageSource', 'useMemo', 'products', 'posCategoryFilter', 'productSearch', 'inputValue', 'variantOptions', 'productAvailableStock', 'hasPosSalePrice', 'baseSelection', 'addProduct', 'setPosCategoryFilter', 'loading', 'cartLines', compiled);
const products = Array.from({ length: 35 }, (_, i) => ({ name: `QA Anklet ${i}`, sku: `QA-ANK-${i}`, barcode: `900${i}`, category: 'Anklet', stock: i ? 2 : 0, status: 'Published', price: i === 1 ? '₹0' : '₹150' }));
products.push(...Array.from({ length: 12 }, (_, i) => ({ name: `QA Other ${i}`, sku: `QA-OTHER-${i}`, barcode: `800${i}`, category: `Category ${i}`, stock: 2, status: 'Published', price: '₹200' })));
function screen(category = 'Anklet', query = '', cartLines = [], catalogue = products) {
  const result = render(React, displayImage, fn => fn(), catalogue, category, query, query,
    () => [], p => p.stock, p => Number(p.price.replace('₹', '')) > 0, p => p,
    () => { throw new Error('Read test must not add a product'); }, () => {}, false, cartLines);
  return { categories: renderToStaticMarkup(result.categories), results: renderToStaticMarkup(result.results), handleImageError: result.handleImageError };
}
const buttons = html => (html.match(/<button\b/g) || []).length;

test('category browsing renders every product beyond the old four and 24 limits', () => {
  const before = structuredClone(products);
  const html = screen().results;
  assert.equal(buttons(html), 35);
  assert.match(html, /35 products found/);
  assert.match(html, /QA Anklet 34/);
  assert.deepEqual(products, before);
});

test('all categories remain reachable beyond the first seven', () => {
  assert.equal(buttons(screen().categories), 14);
  assert.match(screen().categories, /Category 11/);
});

test('search and category filters still combine without truncating matches', () => {
  assert.equal(buttons(screen('All', 'QA').results), 47);
  assert.equal(buttons(screen('Anklet', 'QA-ANK-34').results), 1);
  assert.equal(buttons(screen('Anklet', '90034').results), 1);
  assert.equal(buttons(screen('Category 11', 'QA').results), 1);
  assert.equal(buttons(screen('Anklet', 'QA-OTHER').results), 0);
});

test('unavailable products remain visible with disabled sale controls', () => {
  const html = screen().results;
  assert.equal((html.match(/disabled=""/g) || []).length, 2);
  assert.match(html, /Out of stock/);
  assert.match(html, /Set sale price in Admin/);
});

test('initial All view shows image cards with stock, SKU, category and saved price', () => {
  const html = screen('All').results;
  assert.equal(buttons(html), 47);
  assert.equal((html.match(/<img\b/g) || []).length, 47);
  assert.match(html, /class="pos-product-card"/);
  assert.match(html, /src="\/fanzzy-mark.png"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /2 in stock/);
  assert.match(html, /QA-ANK-34/);
  assert.match(html, /Anklet/);
  assert.match(html, /₹150/);
});

test('POS cards display existing local uploads on the current browser origin without changing saved image URLs', () => {
  const path = '/local-db/storage/v1/object/public/fanzzy-assets/products/fixture.jpg';
  const product = { ...products[2], image: 'http://127.0.0.1:3038' + path };
  const before = structuredClone(product);
  const html = screen('All', '', [], [product]).results;
  assert.ok(html.includes(`src="${path}"`));
  assert.deepEqual(product, before);
});


test('failed product images fall back once to a real local asset without changing records', () => {
  const before = structuredClone(products);
  const { handleImageError } = screen();
  let src = 'https://invalid.example/missing.jpg';
  let updates = 0;
  const classes = new Set();
  const image = {
    getAttribute: () => src,
    setAttribute: (name, value) => { assert.equal(name, 'src'); src = value; updates++; },
    classList: { add: value => classes.add(value) },
  };
  handleImageError({ currentTarget: image });
  assert.equal(src, '/fanzzy-mark.png');
  assert.ok(classes.has('is-placeholder'));
  handleImageError({ currentTarget: image });
  assert.equal(updates, 1);
  assert.deepEqual(products, before);
});


test('selected product cards display their total in-bill quantity across variants', () => {
  const html = screen('Anklet', 'QA-ANK-34', [
    { selection: { sku: 'QA-ANK-34', variantName: 'Gold' }, quantity: 1 },
    { selection: { sku: 'QA-ANK-34', variantName: 'Silver' }, quantity: 2 },
    { selection: { sku: 'QA-OTHER-0' }, quantity: 9 },
  ]).results;
  assert.match(html, /is-selected/);
  assert.match(html, /In bill: 3/);
  assert.doesNotMatch(html, /In bill: 9/);
  assert.match(html, /2 in stock/);
});
