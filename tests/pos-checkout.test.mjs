import assert from "node:assert/strict";
import test from "node:test";
import { savePendingPosOrder, confirmPosOrder } from "../lib/pos-checkout.ts";

const order = {
  id: "#FZ-POS-TEST01", paymentStatus: "pending", razorpayOrderId: "order_test",
  items: [{ productId: "SKU1", name: "Shirt", variantName: "Blue", size: "M", quantity: 2, price: "₹50", image: "/shirt.png" }],
};
const payment = { razorpay_order_id: "order_test", razorpay_payment_id: "pay_test", razorpay_signature: "signature" };

test("saved product, variant, size and quantity survive payment and order recovery", async () => {
  let stored = [{ id: "#FZ-OTHER", paymentStatus: "pending", items: [{ name: "Other product" }] }];
  const read = async () => ({ data: structuredClone(stored), error: null });
  await savePendingPosOrder(order, read, async (orders) => { stored = structuredClone(orders); return null; });
  assert.deepEqual(stored[0].items, order.items);
  const calls = [];
  const verify = async (body) => {
    calls.push(body);
    if (!body.posSale) stored[0] = { ...stored[0], paymentStatus: "paid", razorpayPaymentId: "pay_test", inventoryAdjusted: true };
    return { verified: true };
  };
  const confirmed = await confirmPosOrder(order.id, 10000, payment, verify, read);
  assert.equal(calls[0].posSale, true);
  assert.equal(calls[0].posAmount, 10000);
  assert.equal(calls[1].posSale, undefined);
  assert.equal(confirmed.order.id, order.id);
  assert.deepEqual(confirmed.order.items, order.items);
  assert.equal(confirmed.orders.length, 2);
  // Retrying confirmation reuses the same order and does not add duplicates.
  await confirmPosOrder(order.id, 10000, payment, verify, read);
  assert.equal(stored.length, 2);
});

test("storage failures block payment preparation without discarding existing orders", async () => {
  let writes = 0;
  const save = async () => { writes++; return new Error("offline"); };
  await assert.rejects(savePendingPosOrder(order, async () => ({ data: null, error: new Error("offline") }), save), /Could not load orders/);
  assert.equal(writes, 0);
  await assert.rejects(savePendingPosOrder(order, async () => ({ data: [], error: null }), save), /Could not save the selected products/);
  assert.equal(writes, 1);
});

test("payment verification failure cannot finalize an order", async () => {
  let calls = 0;
  await assert.rejects(confirmPosOrder(order.id, 10000, payment, async () => { calls++; return { verified: false }; }, async () => { throw new Error("must not read"); }), /could not be verified/);
  assert.equal(calls, 1);
});

test("confirmation requires the saved items and the exact verified payment", async () => {
  for (const bad of [
    { ...order, paymentStatus: "paid", razorpayPaymentId: "pay_test", items: [] },
    { ...order, paymentStatus: "paid", razorpayPaymentId: "pay_other" },
    order,
  ]) {
    await assert.rejects(confirmPosOrder(order.id, 10000, payment, async () => ({ verified: true }), async () => ({ data: [bad], error: null })), /waiting for the saved order/);
  }
});

test("an already-paid order cannot be overwritten by a pending checkout", async () => {
  await assert.rejects(savePendingPosOrder(order, async () => ({ data: [{ ...order, paymentStatus: "paid" }], error: null }), async () => { throw new Error("must not write"); }), /already paid/);
});

// Physical UPI now shares the atomic counter-sale handler. The legacy gateway
// recovery API above remains covered without restoring a removed UI workflow.
import { posHandlerFixture } from "./helpers/pos-handler-fixture.mjs";
const upiFixture = options => posHandlerFixture({ method: "UPI", ...options, overrides: {
  paymentTotal: 100,
  cartLines: [{ product: { sku: "SKU1", name: "Shirt", status: "Published" }, selection: { price: "\u20b950", image: "/shirt.png", variantName: "Blue", size: "M", stock: 5 }, quantity: 2 }],
} });

test("actual physical UPI handler commits selected products before reporting success", async () => {
  let release;
  const harness = upiFixture({ gate: new Promise(resolve => { release = resolve; }) });
  const pending = harness.complete();
  assert.equal(harness.state.calls.length, 1); assert.equal(harness.state.sale, null);
  release(); await pending;
  const sale = harness.state.sale;
  assert.equal(sale.paymentStatus, "paid"); assert.equal(sale.posPaymentMethod, "UPI");
  assert.equal(sale.items[0].productId, "SKU1"); assert.equal(sale.items[0].quantity, 2);
  assert.equal(sale.items[0].variantName, "Blue"); assert.equal(sale.items[0].size, "M");
  assert.equal(sale.inventoryAdjusted, true); assert.equal(sale.razorpayPaymentId, undefined);
  assert.ok(harness.state.events.includes("fanzzy-orders-updated"));
});

test("actual physical UPI handler does not report a sale when saving fails", async () => {
  const harness = upiFixture({ fail: true }); await harness.complete();
  assert.equal(harness.state.sale, null); assert.equal(harness.state.saved.length, 0);
  assert.match(harness.state.error, /Sale could not be saved/);
});

test("physical UPI completes the itemized sale with full browser storage", async () => {
  const harness = upiFixture({ fullStorage: true }); await harness.complete();
  assert.equal(harness.state.error, ""); assert.equal(harness.state.sale.paymentStatus, "paid");
  assert.equal(harness.state.sale.items[0].image, "/shirt.png");
  assert.equal(harness.state.panel, false); assert.equal(harness.state.busy, false);
});
