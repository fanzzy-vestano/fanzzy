import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { loadBrowserStorage } from "./helpers/browser-storage-fixture.mjs";

const source = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("admin.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(owner, name, scope) {
  const workspace = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === owner);
  let initializer;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) initializer = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(workspace);
  assert.ok(initializer, name);
  const code = ts.transpileModule(`return (${initializer.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(scope), code)(...Object.values(scope));
}

function settings({ ready = true, busy = false, remoteError = null, indexedDB } = {}) {
  const state = { writes: 0, messages: [], busy: false };
  const window = {
    indexedDB, dispatchEvent() {},
    localStorage: { getItem: () => null, setItem() { throw new DOMException("Full", "QuotaExceededError"); } },
  };
  const storage = loadBrowserStorage(window);
  const scope = {
    ...storage, window, settingsReady: ready, settingsSaving: busy,
    profile: { storeName: "Fanzzy", email: "local@example.test", whatsapp: "+919000090000", address: "Test address" },
    shipping: { freeAbove: "500" }, payments: { online: true, cod: true }, billDesign: {}, roles: [],
    sanitizePhoneInput: value => value, isValidPhoneNumber: () => true,
    saveStoreSetting: async () => { state.writes++; return remoteError; },
    setProfile() {}, setSettingsSaving: value => { state.busy = value; },
    onNotify: value => state.messages.push(value),
  };
  return { storage, state, save: handler("SettingsWorkspace", "saveSettings", scope) };
}

test("settings wait for hydration and prevent an overlapping save", async () => {
  for (const options of [{ ready: false }, { busy: true }]) {
    const fixture = settings(options);
    assert.equal(await fixture.save(), false);
    assert.equal(fixture.state.writes, 0);
  }
});

test("settings report a backend save failure without reporting success", async () => {
  const fixture = settings({ remoteError: new Error("offline") });
  assert.equal(await fixture.save(), false);
  assert.equal(fixture.state.writes, 2);
  assert.equal(fixture.state.busy, false);
  assert.deepEqual(fixture.state.messages, ["Store settings could not be saved. Please try again."]);
});

test("settings remain durable with full native storage after both backend saves succeed", async () => {
  const { IDBFactory } = createRequire(import.meta.url)("fake-indexeddb");
  const fixture = settings({ indexedDB: new IDBFactory() });
  assert.equal(await fixture.save(), true);
  assert.equal(fixture.state.writes, 2);
  assert.equal(fixture.storage.browserLocalStorage.isPersistent("fanzzy-store-profile"), true);
  assert.deepEqual(fixture.state.messages, ["Store settings saved"]);
});

test("double clicking POS completion starts only one stock request and releases the guard on failure", async () => {
  let release;
  let writes = 0;
  let error = "";
  const gate = new Promise(resolve => { release = resolve; });
  const ref = { current: false };
  const scope = {
    cartLines: [{ product: { name: "Fixture ring", status: "Published" }, selection: { sku: "RING", stock: 5 }, quantity: 1 }],
    checkoutBusy: false, checkoutBusyRef: ref, paymentMethod: "Cash", upiPaymentConfirmed: false,
    saleDate: new Date().toISOString().slice(0, 10), isSupabaseReady: true,
    setCheckoutBusy() {}, setError: value => { error = value; },
    decrementCatalogStock: async () => { writes++; await gate; return { error: new Error("Stock request failed") }; },
    window: { requestAnimationFrame: callback => callback() }, inputRef: { current: null },
  };
  const complete = handler("PosWorkspace", "completeSale", scope);
  const first = complete();
  await complete();
  assert.equal(writes, 1);
  assert.equal(ref.current, true);
  release();
  await first;
  assert.equal(ref.current, false);
  assert.match(error, /Stock request failed/);
});
