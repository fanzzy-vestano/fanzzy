import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const api = {};
new Function('exports', ts.transpileModule(readFileSync(new URL('../lib/offline-category-image.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(api);
const { offlineCategoryImage } = api;
const photo = '/images/offline-snapshot/fixture.jpeg';
const external = 'https://images.unsplash.com/photo-fixture';

test('offline category cards use a cached photo from their own category when the saved image is absent or external', () => {
  const products = [{ category: 'Anklet', image: '/images/offline-snapshot/anklet.jpeg' }, { category: 'Band man', image: photo }];
  for (const image of ['', external]) assert.equal(offlineCategoryImage({ name: 'Band man', image }, products, external, true), photo);
  assert.equal(products[1].image, photo);
});

test('assigned local category images and production rendering remain unchanged', () => {
  const products = [{ category: 'Band man', image: photo }];
  assert.equal(offlineCategoryImage({ name: 'Band man', image: '/category.jpeg' }, products, external, true), '/category.jpeg');
  assert.equal(offlineCategoryImage({ name: 'Band man', image: external }, products, '', false), external);
  assert.equal(offlineCategoryImage({ name: 'Band man' }, products, external, false), external);
});

test('category matching normalizes whitespace and LX labels without confusing normal and L names', () => {
  const products = [{ category: 'Rings', image: '/images/offline-snapshot/normal.jpeg' }, { category: 'Ring L · LX', image: photo }];
  assert.equal(offlineCategoryImage({ name: ' Ring   L ' }, products, external, true), photo);
  assert.equal(offlineCategoryImage({ name: 'Ring' }, products, external, true), '/category-placeholder.svg');
});

test('category fallback never substitutes unrelated, supplier-owned, hidden, draft or uncached product images', () => {
  const products = [
    { category: 'Band man', image: external }, { category: 'Band man', image: photo, vendorId: 'fixture-vendor' },
    { category: 'Band man', image: photo, status: 'Draft' }, { category: 'Band man', image: photo, customerVisible: false },
    { category: 'Anklet', image: photo },
  ];
  const before = structuredClone(products), category = { name: 'Band man', image: '' };
  assert.equal(offlineCategoryImage(category, products, external, true), '/category-placeholder.svg');
  assert.deepEqual(products, before);
  assert.deepEqual(category, { name: 'Band man', image: '' });
});
