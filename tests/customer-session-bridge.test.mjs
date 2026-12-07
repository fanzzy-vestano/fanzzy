import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as auth from "../lib/customer-sms-auth.ts";
import { loadBrowserModule, loadBrowserStorage } from "./helpers/browser-storage-fixture.mjs";

process.env.CUSTOMER_AUTH_SECRET = "worker-fixture-key";
const phone = "919000090000";
const identity = { id: `phone:${phone}`, phone: `+${phone}` };
const payload = overrides => ({ ...identity, kind: "session", expiresAt: Date.now() + 60_000, ...overrides });
function issuerToken(data) {
  const encoded = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${encoded}.${createHmac("sha256", "edge-fixture-key").update(encoded).digest("base64url")}`;
}
function bridge(fetch) {
  const exports = {};
  const source = readFileSync(new URL("../lib/customer-session-bridge.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("exports", "require", "fetch", code)(exports, () => auth, fetch);
  return request => exports.bridgeCustomerSession(request, "https://issuer.invalid");
}
const request = token => new Request("https://api.invalid/orders/pending", { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": "fixture-request" }, body: JSON.stringify({ order: { id: "fixture" } }) });

test("checkout accepts the live login issuer only after server verification and preserves the request", async () => {
  const token = issuerToken(payload());
  const original = request(token);
  assert.equal(auth.getCustomerSession(original), null, "independent signing keys reproduce the checkout rejection");
  let reads = 0;
  const translated = await bridge(async (url, init) => {
    reads++;
    assert.equal(url, "https://issuer.invalid/functions/v1/customer-auth/session");
    assert.equal(init.headers.authorization, `Bearer ${token}`);
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "manual", "Worker-compatible redirect handling must not forward the token elsewhere");
    return Response.json({ user: identity });
  })(original);
  assert.equal(reads, 1);
  assert.deepEqual(auth.getCustomerSession(translated), identity);
  assert.equal(translated.headers.get("idempotency-key"), "fixture-request");
  assert.deepEqual(await translated.json(), { order: { id: "fixture" } });
});

test("local verified sessions skip remote verification; expired and OTP tokens never become sessions", async () => {
  let reads = 0;
  const translate = bridge(async () => { reads++; throw Error("Must not call issuer"); });
  const local = request(auth.createCustomerSessionToken(phone));
  assert.equal(await translate(local), local);
  for (const data of [payload({ kind: "pending" }), payload({ expiresAt: Date.now() - 1 }), payload({ id: "foreign" }), null]) {
    const original = request(issuerToken(data));
    assert.equal(await translate(original), original);
    assert.equal(auth.getCustomerSession(original), null);
  }
  assert.equal(reads, 0);
});

test("issuer rejection, mismatched accounts and outages cannot authenticate checkout", async () => {
  for (const user of [null, { ...identity, id: "foreign" }, { ...identity, phone: "+919000090001" }]) {
    const original = request(issuerToken(payload()));
    const result = await bridge(async () => Response.json({ user }))(original);
    assert.equal(auth.getCustomerSession(result), null);
  }
  await assert.rejects(bridge(async () => Response.json({}, { status: 503 }))(request(issuerToken(payload()))), /could not verify/);
});

test("a remembered account alone cannot look signed in after its session expires", () => {
  const values = new Map([["fanzzy-customer-remembered-user", JSON.stringify(identity)]]);
  const window = { atob, localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } };
  const storage = loadBrowserStorage(window);
  const client = loadBrowserModule("lib/customer-auth-client.ts", window, { "libphonenumber-js": { getCountries: () => [] } }, storage);
  assert.equal(client.readStoredCustomerAuthUser(), null);
  storage.browserLocalStorage.setItem("fanzzy-customer-session-token", issuerToken(payload()));
  assert.deepEqual(client.readStoredCustomerAuthUser(), identity);
  storage.browserLocalStorage.setItem("fanzzy-customer-session-token", issuerToken(payload({ expiresAt: Date.now() - 1 })));
  assert.equal(client.readStoredCustomerAuthUser(), null);
});

test("session restoration clears a rejected login and retains a valid session during an outage", async () => {
  const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let effect;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "useEffect" && node.arguments[0]?.getText(ast).includes("const loadCustomerSession =")) effect = node.arguments[0];
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(effect);
  const code = ts.transpileModule(`return (${effect.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const rejected of [true, false]) {
    const users = [], cleared = [];
    const scope = {
      prepareBrowserStorage: async () => {},
      readStoredCustomerAuthUser: () => identity,
      readCustomerSessionToken: () => "fixture-token",
      customerAuthRequest: async () => rejected ? Response.json({ user: null }) : Response.json({}, { status: 503 }),
      setAuthUser: user => users.push(user), setCheckoutForm() {}, saveCustomerAuthUser() {},
      clearCustomerAuthTokens: async () => { cleared.push(true); },
    };
    const cleanup = new Function(...Object.keys(scope), code)(...Object.values(scope))();
    await new Promise(resolve => setImmediate(resolve));
    if (rejected) { assert.deepEqual(users, [null]); assert.equal(cleared.length, 1); }
    else { assert.deepEqual(users, [identity]); assert.equal(cleared.length, 0); }
    cleanup();
  }
  let finish, token = "old-token";
  const users = [];
  const scope = {
    prepareBrowserStorage: async () => {},
    readStoredCustomerAuthUser: () => identity, readCustomerSessionToken: () => token,
    customerAuthRequest: () => new Promise(resolve => { finish = resolve; }),
    setAuthUser: user => users.push(user), clearCustomerAuthTokens: () => { throw Error("A fresh login must survive"); },
  };
  const cleanup = new Function(...Object.keys(scope), code)(...Object.values(scope))();
  await new Promise(resolve => setImmediate(resolve));
  token = "fresh-token";
  finish(Response.json({ user: null }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(users, [], "a response for an old token cannot undo a fresh login");
  cleanup();
  const restored = [];
  let hydrated = false;
  const durable = {
    prepareBrowserStorage: async () => { hydrated = true; },
    readStoredCustomerAuthUser: () => { assert.equal(hydrated, true); return identity; },
    readCustomerSessionToken: () => "durable-token",
    customerAuthRequest: async () => { throw Error("Temporary outage"); },
    setAuthUser: user => restored.push(user), setCheckoutForm() {},
  };
  const stop = new Function(...Object.keys(durable), code)(...Object.values(durable))();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(restored, [identity], "a session restored from IndexedDB survives a network failure");
  stop();
});
