import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { savePendingPosOrder, confirmSavedPosOrder } from "../lib/pos-checkout.ts";
import { loadBrowserStorage } from "./helpers/browser-storage-fixture.mjs";

const source = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("admin.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name, scope) {
  const workspace = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "PosWorkspace");
  let initializer;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) initializer = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(workspace);
  assert.ok(initializer, name);
  if (ts.isCallExpression(initializer)) initializer = initializer.arguments[0];
  const code = ts.transpileModule(`return (${initializer.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(scope), code)(...Object.values(scope));
}
const providerOrder = { id: "order_fixture", saleId: "#FZ-POS-FIXTURE001", keyId: "rzp_test_fixture", amount: 9900, currency: "INR" };

function itemRepair({ admin = true, paymentChanges = {}, rpcError = false } = {}) {
  const bill = { id: providerOrder.saleId, total: "₹99", paymentStatus: "paid", razorpayPaymentId: "pay_fixture", razorpayOrderId: "order_fixture", items: [], inventoryAdjusted: false };
  const restored = { ...bill, items: [{ productId: "RING", variantName: "Option 3", quantity: 1 }] };
  const calls = [];
  const payment = { id: "pay_fixture", order_id: "order_fixture", amount: 9900, currency: "INR", status: "captured", captured: true, method: "upi", amount_refunded: 0, ...paymentChanges };
  class CheckoutError extends Error { constructor(message, status = 409) { super(message); this.status = status; } }
  const imports = {
    "../../../../../lib/admin-auth": { isAdminSessionValid: () => admin },
    "../../../../../lib/transactional-checkout": { CheckoutError, readTransactionalOrders: async () => [bill, { id: "PRIVATE-OTHER" }] },
    "../../../../../lib/razorpay-provider": { razorpayRead: async path => { calls.push(path); return payment; } },
    "../../../../../lib/checkout-http": { publicCheckoutOrder: order => order },
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("../app/api/admin/orders/repair-items/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("exports", "require", "fetch", "process", code)(exports, name => imports[name], async (url, init) => {
    assert.equal(url, "https://db.invalid/rest/v1/rpc/repair_pos_bill_items");
    calls.push(JSON.parse(init.body));
    return rpcError ? Response.json({ message: "Items must match bill total" }, { status: 400 }) : Response.json({ order: restored, inventoryPreserved: true });
  }, { env: { NEXT_PUBLIC_SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture-only" } });
  return { bill, restored, calls, save: () => exports.POST(new Request("http://localhost/api/admin/orders/repair-items", { method: "POST", body: JSON.stringify({ orderId: bill.id, items: [{ productId: "RING", variantIndex: 2, quantity: 1, price: "₹99" }] }) })) };
}

test("POS repair requires admin access and a fully captured matching UPI payment", async () => {
  const unauthorized = itemRepair({ admin: false });
  assert.equal((await unauthorized.save()).status, 401); assert.equal(unauthorized.calls.length, 0);
  for (const paymentChanges of [{ id: "pay_other" }, { order_id: "order_other" }, { amount: 100 }, { amount_refunded: 1 }, { captured: false }, { status: "authorized" }, { currency: "USD" }, { method: "card" }]) {
    const fixture = itemRepair({ paymentChanges });
    assert.equal((await fixture.save()).status, 409);
    assert.equal(fixture.calls.length, 1, "unverified payment cannot reach the repair RPC");
  }
});

test("POS repair returns only the saved bill and never reports an unsuccessful database save as repaired", async () => {
  const fixture = itemRepair();
  const response = await fixture.save();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { repaired: true, order: fixture.restored, inventoryPreserved: true });
  assert.equal(fixture.calls[1].p_items[0].variantIndex, 2);
  const failed = await itemRepair({ rpcError: true }).save();
  assert.equal(failed.status, 409);
  assert.deepEqual(await failed.json(), { error: "Items must match bill total" });
});

function fixture({ saveError = false, restoreError = false, inventory = true } = {}) {
  const state = { orders: [], opened: 0, saved: 0, restores: 0, cartCleared: false, lastSale: null, events: [], error: "" };
  const window = {
    localStorage: { getItem: () => null, setItem() { throw new DOMException("Full", "QuotaExceededError"); } },
    dispatchEvent: event => state.events.push(event.type),
  };
  const scope = {
    window, ...loadBrowserStorage(window), Event, AbortSignal,
    posUpiRef: { current: { status: "idle" } }, reportedUpiOrderRef: { current: "" }, posCheckoutRef: { current: null },
    cartLines: [{ product: { sku: "RING", name: "Ring", status: "Published" }, selection: { stock: 5, price: "₹50", variantName: "Gold", image: "/ring.png" }, quantity: 2 }],
    upiAmount: 9900, total: 99, discount: 1, upiCartFingerprint: "gold:2", checkoutBusy: false,
    saleDate: new Date().toISOString().slice(0, 10), customerName: "Walk-in customer", customerPhone: "", appliedPosPromotion: null, computedPosPromotion: null,
    setError: value => { state.error = value; }, formatAdminCurrency: value => `₹${value}`,
    updatePosUpi: value => { scope.posUpiRef.current = value; },
    setLockedPosPromotion() {}, setDiscountValue() {}, setPosCouponCode() {}, setCustomerName() {}, setCustomerPhone() {}, setSaleDate() {}, setLastProduct() {}, onNotify() {},
    setCart: () => { state.cartCleared = true; }, setLastSale: value => { state.lastSale = value; },
    savePendingPosOrder, confirmSavedPosOrder,
    createPosCheckoutOrder: async amount => { assert.equal(amount, 9900); return providerOrder; },
    fetchStoreOrders: async () => ({ data: structuredClone(state.orders), error: null }),
    saveStoreOrders: async orders => { state.saved++; if (saveError) return Error("offline"); state.orders = structuredClone(orders); return null; },
    preparePosCheckout: async () => ({ open() {
      assert.equal(state.orders[0].razorpayOrderId, providerOrder.id);
      assert.deepEqual(state.orders[0].items[0], { productId: "RING", productName: "Ring", name: "Ring · Gold", quantity: 2, price: "₹50", image: "/ring.png", variantName: "Gold", variantImage: "/ring.png", size: undefined });
      assert.equal(state.orders[0].paymentStatus, "pending");
      state.opened++;
    } }),
    readPosCheckoutStatus: async () => ({ status: "paid", paymentId: "pay_fixture", amount: 9900 }),
    adminApiFetch: async (_path, init) => {
      state.restores++;
      assert.deepEqual(JSON.parse(init.body), { razorpayPaymentId: "pay_fixture" });
      if (restoreError) return Response.json({ error: "Payment received; retry confirmation. Do not pay again." }, { status: 503 });
      state.orders[0] = { ...state.orders[0], paymentStatus: "paid", razorpayPaymentId: "pay_fixture", inventoryAdjusted: inventory, status: inventory ? "Delivered" : "Processing" };
      return Response.json({ restored: true, orderId: providerOrder.saleId });
    },
  };
  scope.checkPosUpi = handler("checkPosUpi", scope);
  return { state, scope, start: handler("startPosUpi", scope) };
}

test("POS saves exact products before opening payment, even when native browser storage is full", async () => {
  const f = fixture(); await f.start();
  assert.equal(f.state.opened, 1); assert.equal(f.state.saved, 1);
  assert.equal(f.state.orders[0].total, "₹99");
  assert.equal(f.state.orders[0].inventoryAdjusted, false);
});

test("a failed POS bill save never opens Razorpay or takes payment", async () => {
  const f = fixture({ saveError: true }); await f.start();
  assert.equal(f.state.opened, 0); assert.equal(f.state.cartCleared, false);
  assert.match(f.scope.posUpiRef.current.message, /Could not save the selected products/);
});

test("captured POS payment automatically completes the saved bill and ignores duplicate callbacks", async () => {
  const f = fixture(); await f.start(); const attempt = f.scope.posUpiRef.current.attempt;
  await f.scope.checkPosUpi(attempt, true); await f.scope.checkPosUpi(attempt, true);
  assert.equal(f.state.restores, 1); assert.equal(f.state.cartCleared, true);
  assert.equal(f.state.lastSale.razorpayPaymentId, "pay_fixture");
  assert.equal(f.state.lastSale.items[0].variantName, "Gold");
  assert.equal(f.scope.posUpiRef.current.status, "idle");
  assert.ok(f.state.events.includes("fanzzy-orders-updated"));
  assert.ok(f.state.events.includes("fanzzy-products-updated"));
});

test("failed confirmation retains the captured bill for checking, without opening another payment", async () => {
  const f = fixture({ restoreError: true }); await f.start();
  const attempt = f.scope.posUpiRef.current.attempt;
  await f.scope.checkPosUpi(attempt, true);
  assert.equal(f.state.opened, 1); assert.equal(f.state.cartCleared, false);
  assert.equal(f.scope.posUpiRef.current.attempt, attempt);
  assert.equal(f.scope.posUpiRef.current.status, "pending");
  assert.match(f.scope.posUpiRef.current.message, /Do not pay again/);
});

test("inventory review cannot produce a completed POS receipt", async () => {
  const f = fixture({ inventory: false }); await f.start();
  await f.scope.checkPosUpi(f.scope.posUpiRef.current.attempt, true);
  assert.equal(f.state.cartCleared, false); assert.equal(f.state.lastSale, null);
  assert.match(f.scope.posUpiRef.current.message, /Inventory needs review/);
});
