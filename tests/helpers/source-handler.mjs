import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const sources = new Map();
// Run the application's actual handler while replacing only its I/O and state.
export function sourceHandler(file, name, owner) {
  let ast = sources.get(file);
  if (!ast) {
    ast = ts.createSourceFile(file, readFileSync(new URL("../../" + file, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    sources.set(file, ast);
  }
  const base = owner ? ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === owner) : ast;
  assert.ok(base, owner);
  let initializer;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) initializer = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(base);
  assert.ok(initializer, name);
  if (ts.isCallExpression(initializer) && initializer.expression.getText(ast) === "useCallback") initializer = initializer.arguments[0];
  const code = ts.transpileModule(`return (${initializer.getText(ast)});`, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;
  return scope => new Function(...Object.keys(scope), code)(...Object.values(scope));
}
