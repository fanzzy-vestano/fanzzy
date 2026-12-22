import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Execute the actual selection effect; replace only React state setters and
// product-stock accessors. No browser, live service or business record writes.
const source = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect;
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('const requestedSelection = requestedProductSelection.current')) effect = node.arguments[0];
  ts.forEachChild(node, visit);
}
visit(ast); assert.ok(effect);
const code = ts.transpileModule(`return (${effect.getText(ast)});`, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;
function fixture() {
  const selected = { variant: null, size: null }, quickSelectionProductKey = { current: null }, requestedProductSelection = { current: null };
  const apply = (quickProduct, request) => {
    if (request) requestedProductSelection.current = request;
    const scope = { quickProduct, quickSelectionProductKey, requestedProductSelection,
      getProductVariantType: product => product.variantType || 'normal', getVariantStock: (_product, variant) => variant.stock || 0,
      getProductSizes: product => product.sizes || [], getSelectionStock: (product, _variant, size) => product.sizeStock?.[size] || 0,
      setSelectedVariant: update => { selected.variant = typeof update === 'function' ? update(selected.variant) : update; },
      setSelectedSize: update => { selected.size = typeof update === 'function' ? update(selected.size) : update; },
      setSelectedPromotion() {}, setSelectedFreeSelections() {}, setSelectedBundleSelections() {},
    };
    new Function(...Object.keys(scope), code)(...Object.values(scope))();
  };
  return { selected, apply, quickSelectionProductKey };
}
const product = { id: 'FIXTURE', sku: 'FIXTURE', variants: [{ name: 'Silver', image: '/silver.jpeg', stock: 2 }, { name: 'Rose', image: '/rose.jpeg', stock: 3 }] };

test('customer-selected variant photo survives a catalog/focus refresh and adopts updated image bytes', () => {
  const f = fixture(); f.apply(product); assert.equal(f.selected.variant.name, 'Silver');
  f.selected.variant = product.variants[1];
  const refreshed = structuredClone(product); refreshed.variants[1].image = '/rose-latest.jpeg'; refreshed.variants[1].stock = 1;
  f.apply(refreshed);
  assert.equal(f.selected.variant.name, 'Rose'); assert.equal(f.selected.variant.image, '/rose-latest.jpeg'); assert.equal(f.selected.variant.stock, 1);
});
test('switching products, removed options and an explicit requested option choose the appropriate photo', () => {
  const f = fixture(); f.apply(product); f.selected.variant = product.variants[1];
  f.apply({ ...product, id: 'OTHER', sku: 'OTHER' }); assert.equal(f.selected.variant.name, 'Silver');
  f.apply(product, { variantName: 'Rose' }); assert.equal(f.selected.variant.name, 'Rose');
  f.apply({ ...product, variants: [product.variants[0]] }); assert.equal(f.selected.variant.name, 'Silver');
});
test('selected size survives a catalog refresh while new product views keep their default selection', () => {
  const f = fixture(), sized = { id: 'SIZE', sku: 'SIZE', variantType: 'size', sizes: ['6', '7'], sizeStock: { 6: 2, 7: 3 } };
  f.apply(sized); f.selected.size = '7'; f.apply(structuredClone(sized)); assert.equal(f.selected.size, '7');
  f.quickSelectionProductKey.current = null; f.apply(sized); assert.equal(f.selected.size, '6');
});
test('saved quick views restore after mount instead of rendering browser-only state during hydration', () => {
  let initialState;
  function find(node) {
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.name.elements[0]?.name?.getText(ast) === 'quickProduct') initialState = node.initializer.arguments[0];
    ts.forEachChild(node, find);
  }
  find(ast);
  assert.equal(initialState?.kind, ts.SyntaxKind.NullKeyword);
  assert.match(source, /const storedProduct = readOverlayProduct\(\);/);
});
