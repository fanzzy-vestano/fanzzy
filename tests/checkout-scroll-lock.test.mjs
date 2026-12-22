import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let condition, effect;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'modalScrollLocked') condition = node.getText(ast);
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useLayoutEffect' && node.arguments[0]?.getText(ast).includes('if (!modalScrollLocked)')) effect = node.arguments[0];
  ts.forEachChild(node, visit);
}
visit(ast);
assert.ok(condition); assert.ok(effect);
const compiled = ts.transpileModule(`const ${condition}; return (${effect.getText(ast)})();`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

function fixture(quickViewOpen, checkoutOpen) {
  const root = { style: { overflow: 'auto', scrollbarGutter: 'auto', scrollBehavior: 'smooth' } };
  const body = { style: { overflow: 'visible' } };
  const before = structuredClone({ root, body });
  const calls = [];
  const window = { scrollX: 8, scrollY: 460, scrollTo(position) { calls.push(position); this.scrollX = position.left; this.scrollY = position.top; } };
  const cleanup = new Function('quickViewOpen', 'checkoutOpen', 'document', 'window', compiled)(quickViewOpen, checkoutOpen, { documentElement: root, body }, window);
  return { root, body, before, calls, window, cleanup };
}

test('checkout and quick view each freeze the background without removing its scrollbar gutter', () => {
  for (const [quick, checkout] of [[false, true], [true, false], [true, true]]) {
    const f = fixture(quick, checkout);
    assert.equal(f.root.style.overflow, 'hidden');
    assert.equal(f.body.style.overflow, 'hidden');
    assert.equal(f.root.style.scrollbarGutter, 'stable');
    assert.equal(f.root.style.scrollBehavior, 'auto');
    assert.deepEqual(f.calls, [{ left: 8, top: 460, behavior: 'instant' }]);
    f.window.scrollY = 800;
    f.cleanup();
    assert.deepEqual({ root: f.root, body: f.body }, f.before);
    assert.equal(f.window.scrollY, 460);
    assert.equal(f.window.scrollX, 8);
  }
});

test('ordinary browsing remains scrollable and closing a modal without movement does not scroll the page again', () => {
  const idle = fixture(false, false);
  assert.equal(idle.cleanup, undefined);
  assert.deepEqual({ root: idle.root, body: idle.body }, idle.before);
  assert.deepEqual(idle.calls, []);
  const checkout = fixture(false, true);
  checkout.cleanup();
  assert.equal(checkout.calls.length, 1);
  assert.deepEqual({ root: checkout.root, body: checkout.body }, checkout.before);
});
