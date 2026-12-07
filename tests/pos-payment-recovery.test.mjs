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
