import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { hasValidSellingPrice, hasUnavailablePurchasePrice } from "../lib/catalog/purchase-eligibility.js";
const load = (file, imports, fetch) => {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("../"+file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("exports", "require", "fetch", code)(exports, name => { assert.ok(name in imports, name); return imports[name]; }, fetch);
  return exports;
};
test("purchase eligibility rejects missing, zero, negative and invalid prices without changing them", () => {
  for (const price of [0, -1, NaN, Infinity, null, undefined, "", " ", "invalid", false, true]) assert.equal(hasValidSellingPrice(price), false);
  for (const price of [0.01, 59, 100, "59.50"]) assert.equal(hasValidSellingPrice(price), true);
});
test("free promotion lines use the underlying catalogue price and support normalized SKU keys", () => {
  const products = [{ sku: "FZ-PAID-1", price: 59 }, { sku: "FZ-GIFT-1", price: 99 }];
  const items = [{ productId: "fz-paid-1", quantity: 1, price: "₹59" }, { productId: "fz-gift-1", quantity: 1, price: "₹0" }];
  const before = structuredClone(products);
  assert.equal(hasUnavailablePurchasePrice(items, products), false);
  assert.equal(hasUnavailablePurchasePrice(items, [{ ...products[0], price: 0 }, products[1]]), true);
  assert.equal(hasUnavailablePurchasePrice(items, []), true); assert.deepEqual(products, before);
});
function inventory(rows) {
  const requests = [];
  const server = load("lib/inventory-adjustment.ts", { "./catalog/purchase-eligibility.js": { hasUnavailablePurchasePrice } }, async (url, init = {}) => {
    requests.push({ url, method: init.method || "GET" });
    assert.equal(init.method || "GET", "GET", "Preflight failures must not issue writes");
    return Response.json(url.includes("/products?") ? rows : [{ value: "{}" }]);
  });
  return { requests, adjust: order => server.adjustOrderInventory(order, { supabaseUrl: "https://fixture.invalid", supabaseKey: "synthetic" }, "decrement", true) };
}
test("shared server inventory preflight rejects a zero-price item before writes", async () => {
  const server = inventory([{ sku: "ZERO", price: 0, stock: 10 }]);
  const result = await server.adjust({ items: [{ productId: "ZERO", quantity: 1, price: "₹0" }] });
  assert.deepEqual(result, { complete: false, reason: "One or more products are currently unavailable for purchase." });
  assert.equal(server.requests.length, 4); assert.ok(server.requests.every(call => call.method === "GET"));
});
test("server preflights a later shortage before writing an earlier product", async () => {
  const server = inventory([{ sku: "FIRST", price: 100, stock: 5 }, { sku: "LAST", price: 100, stock: 1 }]);
  const result = await server.adjust({ items: [{ productId: "FIRST", quantity: 1 }, { productId: "LAST", quantity: 2 }] });
  assert.deepEqual(result, { complete: false, reason: "One or more products do not have enough stock." });
  assert.equal(server.requests.length, 4); assert.ok(server.requests.every(call => call.method === "GET"));
});
test("reservation endpoint returns conflicts and authenticates before calling inventory", async () => {
  for (const authenticated of [true, false]) {
    let calls = 0;
    const route = load("app/api/razorpay/reserve-stock/route.ts", {
      "../../../../lib/razorpay-payment-sync": { reserveOrderInventory: async (id, identity) => {
        calls++; assert.equal(id, "#FZ-TEST-1"); assert.equal(identity.id, "synthetic");
        throw Error("One or more products are currently unavailable for purchase.");
      } },
      "../../../../lib/customer-sms-auth": { getCustomerSession: () => authenticated ? { id: "synthetic" } : null },
    });
    const response = await route.POST(new Request("https://fixture.invalid/reserve-stock", { method: "POST", body: JSON.stringify({ fanzzyOrderId: "#FZ-TEST-1" }) }));
    assert.equal(response.status, authenticated ? 409 : 401);
    assert.equal(calls, authenticated ? 1 : 0);
  }
});
