import assert from "node:assert/strict";
import test from "node:test";

import {
  getWalkInReturnOrder,
  processWalkInReturn,
  summarizeReturnableOrder,
  validateReturnSubmission,
} from "../lib/walk-in-returns.ts";
import { onlineRefundChoices, selectOnlineRefundItem, selectOnlineRefundItems } from "../lib/online-refund-selection.ts";
import { completeOnlineRefund } from "../lib/online-refunds.ts";

const config = {
  supabaseUrl: "https://returns.test",
  supabaseKey: "service-test-key",
};

test("online refund approval records only the selected product and quantity", () => {
  const order = {
    id: "#FZ-PARTIAL-RETURN",
    total: "₹850",
    items: [
      { productId: "RING", name: "Test Ring", quantity: 2, price: "₹200" },
      { productId: "NECKLACE", name: "Test Necklace", quantity: 1, price: "₹450" },
    ],
  };
  const ring = onlineRefundChoices(order).find((item) => item.productId === "RING");
  assert.ok(ring);

  const selection = selectOnlineRefundItem(order, ring.id, 1);
  assert.equal(selection.productName, "Test Ring");
  assert.equal(selection.quantity, 1);
  assert.equal(selection.refundAmount, 200);
});
test("online refund approval combines two selected products and preserves each quantity", () => {
  const order = {
    id: "#FZ-MULTI-RETURN",
    total: "₹850",
    items: [
      { productId: "RING", name: "Test Ring", quantity: 2, price: "₹200" },
      { productId: "NECKLACE", name: "Test Necklace", quantity: 1, price: "₹450" },
    ],
  };
  const choices = onlineRefundChoices(order);
  const selections = selectOnlineRefundItems(order, [
    { orderItemId: choices.find((item) => item.productId === "RING").id, quantity: 2 },
    { orderItemId: choices.find((item) => item.productId === "NECKLACE").id, quantity: 1 },
  ]);

  assert.deepEqual(selections.map((selection) => [selection.productName, selection.quantity]), [["Test Ring", 2], ["Test Necklace", 1]]);
  assert.equal(selections.reduce((total, selection) => total + selection.refundAmount, 0), 850);
});

test("online refund excludes shipping and COD charges from the selected item amount", () => {
  const order = {
    id: "#FZ-SHIPPING-RETURN",
    total: "₹900",
    shippingTotal: 100,
    items: [{ productId: "RING", name: "Test Ring", quantity: 2, price: "₹400" }],
  };
  const choice = onlineRefundChoices(order)[0];
  assert.equal(selectOnlineRefundItem(order, choice.id, 1).refundAmount, 400);
});

test("online offer refunds include discounts and preserve paise across partial returns", () => {
  const discounted = { id: "ONLINE-DISCOUNTED", total: "₹299", promotionDiscount: 1, items: [{ name: "Test", productId: "A", quantity: 3, price: "₹100" }] };
  const first = summarizeReturnableOrder(discounted);
  assert.equal(Math.round(first.lines[0].lineTotal * 100), 29900);
  const submission = { orderItemId: first.lines[0].id, quantity: 1, reason: "Other", description: "Test return", refundMethod: "UPI", settlementStatus: "Pending" };
  const refunded = [];
  let amount = 0;
  for (let i = 0; i < 3; i++) {
    const summary = summarizeReturnableOrder(discounted, refunded);
    amount += validateReturnSubmission(submission, summary).refundAmount;
    refunded.push({ orderId: discounted.id, orderItemId: first.lines[0].id, quantity: 1, returnStatus: "Accepted" });
  }
  assert.equal(Math.round(amount * 100), 29900);
});

const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "content-type": "application/json" },
});

const sampleOrder = {
  id: "#FZ-POS-RET-1",
  date: "2026-10-14",
  status: "Delivered",
  total: "₹1,800",
  customerName: "Walk In Customer",
  phone: "+91 90000 00000",
  paymentStatus: "paid",
  paymentMethod: "online",
  posPaymentMethod: "Cash",
  posSale: true,
  items: [
    { name: "Pearl Ring · Size 6", productName: "Pearl Ring", productId: "RING-6", size: "6", quantity: 2, price: "₹900" },
  ],
};

const normalVariantOrder = {
  id: "#FZ-POS-RET-2",
  date: "2026-10-14",
  status: "Delivered",
  total: "₹500",
  customerName: "Variant Customer",
  paymentStatus: "paid",
  paymentMethod: "online",
  posPaymentMethod: "Card",
  posSale: true,
  items: [
    { name: "Stud Earrings · Gold", productName: "Stud Earrings", productId: "STUD-1", variantName: "Gold", quantity: 1, price: "₹500" },
    { name: "Stud Earrings · Silver", productName: "Stud Earrings", productId: "STUD-1", variantName: "Silver", quantity: 1, price: "₹500" },
  ],
};

const installReturnsApi = (t, state) => {
  const originalFetch = globalThis.fetch;
  const writes = [];
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = String(init.method || "GET").toUpperCase();

    if (method === "GET" && url.includes("/store_settings?key=eq.")) {
      const key = decodeURIComponent(url.match(/key=eq\.([^&]+)/)?.[1] || "");
      const values = {
        orders: state.orders || [],
        refund_requests: state.refundRequests || [],
        refundRequests: state.refundRequests || [],
        walk_in_returns: state.returns || [],
        pos_refunds: state.posRefunds || [],
        local_test_pos_refunds: state.posRefunds || [],
        product_damages: state.damages || {},
        product_variants: state.variants || {},
        product_size_stock: state.sizeStock || {},
        product_variant_type: state.variantTypes || {},
      };
      return jsonResponse([{ value: JSON.stringify(values[key] ?? {}) }]);
    }

    if (method === "GET" && url.includes("/products?select=sku,stock")) {
      return jsonResponse(state.products || []);
    }

    if (method === "POST" && url.includes("/rpc/fanzzy_checkout")) {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.p_action !== "patch") throw new Error(`Unexpected checkout action: ${body.p_action}`);
      writes.push({ kind: "order-patch", body });
      for (const patch of body.p_data?.patches || []) {
        const index = (state.orders || []).findIndex((order) => order?.id === patch.id);
        if (index < 0) return jsonResponse({ message: "Saved order was not found" }, 400);
        state.orders[index] = { ...state.orders[index], ...patch.changes };
      }
      return jsonResponse(state.orders || []);
    }

    if (method === "POST" && url.includes("/store_settings?on_conflict=key")) {
      if (state.failSettingWrite) return new Response("write failed", { status: 500 });
      const body = JSON.parse(String(init.body || "[]"));
      writes.push({ kind: "setting", body });
      for (const row of body) {
        if (row.key === "walk_in_returns") state.returns = JSON.parse(row.value);
        if (row.key === "orders") state.orders = JSON.parse(row.value);
        if (row.key === "refundRequests") state.refundRequests = JSON.parse(row.value);
        if (row.key === "refund_requests") state.refundRequests = JSON.parse(row.value);
        if (row.key === "product_damages") state.damages = JSON.parse(row.value);
        if (row.key === "product_size_stock") state.sizeStock = JSON.parse(row.value);
        if (row.key === "product_variants") state.variants = JSON.parse(row.value);
      }
      return new Response(null, { status: 204 });
    }

    if (method === "PATCH" && url.includes("/products?sku=eq.")) {
      if (state.failProductPatch) return new Response("patch failed", { status: 500 });
      writes.push({ kind: "product", url, body: JSON.parse(String(init.body || "{}")) });
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected returns request: ${method} ${url}`);
  };

  return writes;
};

test("completing an online refund restores only the customer-selected stock", async (t) => {
  const deliveredAt = new Date().toISOString();
  const onlineOrder = {
    id: "#FZ-ONLINE-STOCK-1",
    status: "Delivered",
    deliveredAt,
    total: "₹300",
    customerName: "Online Customer",
    paymentMethod: "online",
    paymentStatus: "paid",
    items: [
      { productId: "RING-1", name: "Gold Ring · Gold", productName: "Gold Ring", variantName: "Gold", quantity: 2, price: "₹100" },
      { productId: "NECKLACE-1", name: "Silver Necklace", productName: "Silver Necklace", quantity: 1, price: "₹100" },
    ],
  };
  const goldRing = onlineRefundChoices(onlineOrder).find((choice) => choice.productId === "RING-1");
  assert.ok(goldRing);
  const request = {
    id: "#RF-ONLINE-STOCK-1",
    orderId: onlineOrder.id,
    userId: "customer-1",
    customerName: "Online Customer",
    phone: "9000000000",
    amount: "₹0",
    status: "Approved",
    returnJourney: {
      returnId: "RET-RFONLINESTOCK1",
      approvedAt: deliveredAt,
      dispatchDeadline: new Date(Date.parse(deliveredAt) + 7 * 86_400_000).toISOString(),
      courierName: "Fixture courier",
      trackingNumber: "FIXTURE123",
      dispatchedOn: deliveredAt.slice(0, 10),
      trackingSubmittedAt: deliveredAt,
      shipmentVerifiedAt: deliveredAt,
      receivedAt: deliveredAt,
      inspectedAt: deliveredAt,
      inspectionResult: "accepted",
    },
    reason: "Customer requested a refund",
    createdAt: deliveredAt,
    requestedItems: [{ orderItemId: goldRing.id, quantity: 1 }],
  };
  const state = {
    orders: [structuredClone(onlineOrder)],
    refundRequests: [structuredClone(request)],
    products: [
      { sku: "RING-1", stock: 1 },
      { sku: "NECKLACE-1", stock: 4 },
    ],
    variants: { "RING-1": [{ name: "Gold", stock: 1 }] },
    variantTypes: { "RING-1": "normal" },
  };
  const writes = installReturnsApi(t, state);

  delete state.refundRequests[0].returnJourney.shipmentVerifiedAt;
  await assert.rejects(
    completeOnlineRefund(request.id, config, { reference: "rfnd_online_fixture", status: "processed" }),
    /shipment verification/,
  );
  assert.equal(writes.length, 0);
  state.refundRequests[0].returnJourney.shipmentVerifiedAt = deliveredAt;

  delete state.refundRequests[0].returnJourney.receivedAt;
  await assert.rejects(
    completeOnlineRefund(request.id, config, { reference: "rfnd_online_fixture", status: "processed" }),
    /warehouse inspection/,
  );
  assert.equal(writes.length, 0);
  state.refundRequests[0].returnJourney.receivedAt = deliveredAt;

  delete state.refundRequests[0].returnJourney.inspectedAt;
  await assert.rejects(
    completeOnlineRefund(request.id, config, { reference: "rfnd_online_fixture", status: "processed" }),
    /warehouse inspection/,
  );
  assert.equal(writes.length, 0);
  state.refundRequests[0].returnJourney.inspectedAt = deliveredAt;

  const result = await completeOnlineRefund(request.id, config, {
    reference: "rfnd_online_fixture",
    status: "processed",
  });

  assert.equal(result.inventoryRestored, true);
  assert.equal(state.variants["RING-1"][0].stock, 2);
  assert.equal(state.refundRequests[0].status, "Refunded");
  assert.equal(state.refundRequests[0].refundReference, "rfnd_online_fixture");
  assert.equal(state.orders[0].refundReference, "rfnd_online_fixture");
  assert.equal(state.refundRequests[0].selections[0].productName, "Gold Ring");
  assert.equal(state.orders[0].returnStatus, "Refunded");
  assert.equal(state.orders[0].refundStatus, "Refunded");
  const productWrites = writes.filter((write) => write.kind === "product");
  assert.equal(productWrites.length, 1);
  assert.match(productWrites[0].url, /RING-1/);
  assert.equal(productWrites[0].body.stock, 2);

  const retry = await completeOnlineRefund(request.id, config);
  assert.equal(retry.inventoryRestored, false);
  assert.equal(state.variants["RING-1"][0].stock, 2);
});

test("Other return reason requires a non-empty description", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Other",
    description: "   ",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
  }, summary), /Please provide a description/);
});

test("unsupported return reasons are rejected", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Store credit",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
  }, summary), /supported return reason/);
});

test("completed UPI refunds may be recorded without a transaction reference", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const result = validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product not as expected",
    refundMethod: "UPI",
    settlementStatus: "Completed",
    refundReference: "",
  }, summary);

  assert.equal(result.refundReference, "");
});

test("cash refunds cannot be marked completed below the eligible amount", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product quality issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 899,
  }, summary), /Cash amount handed back/);
});

test("pending UPI refund can be recorded without a transaction reference", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const result = validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product not as expected",
    refundMethod: "UPI",
    settlementStatus: "Pending",
  }, summary);

  assert.equal(result.refundAmount, 900);
  assert.equal(result.settlementStatus, "Pending");
});

test("completed card refunds require a terminal reference", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);

  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product not as expected",
    refundMethod: "Card",
    settlementStatus: "Completed",
    refundReference: "",
  }, summary), /card refund reference/);

  const result = validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product not as expected",
    refundMethod: "Card",
    settlementStatus: "Completed",
    refundReference: "TERMINAL-123",
  }, summary);

  assert.equal(result.refundMethod, "Card");
  assert.equal(result.refundReference, "TERMINAL-123");
});

test("an exchange must apply the full returned value as credit", () => {
  const summary = summarizeReturnableOrder(sampleOrder, []);
  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Size or variant issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 50,
    returnMode: "Exchange",
    exchangeCreditApplied: 850,
  }, summary), /Exchange credit must cover the full returned product value/);
});

test("an exchange return restocks the item with its full value applied as credit", async (t) => {
  const writes = installReturnsApi(t, {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    sizeStock: { "RING-6": { "6": 3 } },
    variantTypes: { "RING-6": "size" },
    products: [{ sku: "RING-6", stock: 3 }],
  });
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const record = await processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Size or variant issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 0,
    returnMode: "Exchange",
    exchangeCreditApplied: 900,
    clientRequestId: "exchange-return-1",
  }, config);

  assert.equal(record.returnMode, "Exchange");
  assert.equal(record.exchangeCreditApplied, 900);
  assert.equal(record.refundAmount, 0);
  assert.equal(record.refundStatus, "Exchange completed");
  const sizeWrite = writes.find((write) => write.kind === "setting" && write.body[0].key === "product_size_stock");
  assert.equal(JSON.parse(sizeWrite.body[0].value)["RING-6"]["6"], 4);
});

test("a replacement consumes the full returned value without recording a cash refund", async (t) => {
  const writes = installReturnsApi(t, {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    sizeStock: { "RING-6": { "6": 3 } },
    variantTypes: { "RING-6": "size" },
    products: [{ sku: "RING-6", stock: 3 }],
  });
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const record = await processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product quality issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 0,
    returnMode: "Replacement",
    exchangeCreditApplied: 900,
    clientRequestId: "replacement-return-1",
  }, config);

  assert.equal(record.returnMode, "Replacement");
  assert.equal(record.exchangeCreditApplied, 900);
  assert.equal(record.refundAmount, 0);
  assert.equal(record.refundStatus, "Replacement completed");
  const sizeWrite = writes.find((write) => write.kind === "setting" && write.body[0].key === "product_size_stock");
  assert.equal(JSON.parse(sizeWrite.body[0].value)["RING-6"]["6"], 4);
});

test("non-POS orders cannot be refunded from the POS workspace", async (t) => {
  const onlineOrder = { ...sampleOrder, id: "#FZ-WEB-1", posSale: false, posPaymentMethod: undefined };
  const writes = installReturnsApi(t, {
    orders: [onlineOrder],
    returns: [],
    products: [{ sku: "RING-6", stock: 3 }],
  });
  const summary = summarizeReturnableOrder(onlineOrder, []);

  await assert.rejects(() => processWalkInReturn({
    orderId: onlineOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product quality issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
  }, config), /Only POS sales/);

  assert.equal(writes.length, 0);
});

test("remaining quantity accounts for previous partial returns", () => {
  const firstSummary = summarizeReturnableOrder(sampleOrder, []);
  const summary = summarizeReturnableOrder(sampleOrder, [{
    id: "RET-1",
    clientRequestId: "one",
    orderId: sampleOrder.id,
    orderItemId: firstSummary.lines[0].id,
    orderItemIndex: 0,
    productId: "RING-6",
    productName: "Pearl Ring",
    sku: "RING-6",
    variantName: "",
    size: "6",
    quantity: 1,
    reason: "Size or variant issue",
    description: "",
    damaged: false,
    refundAmount: 900,
    refundMethod: "Cash",
    refundReference: "",
    refundStatus: "Refund Completed",
    returnStatus: "Return Received",
    settlementStatus: "Completed",
    createdAt: "2026-10-14T00:00:00.000Z",
    staffMember: "Admin",
    inventoryAdjustment: { adjusted: true, damagedQuantity: 0, restockedQuantity: 1, stockScope: "Size 6" },
  }]);

  assert.equal(summary.lines[0].previouslyReturned, 1);
  assert.equal(summary.lines[0].remainingEligible, 1);
  assert.throws(() => validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 2,
    reason: "Size or variant issue",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 1800,
  }, summary), /remaining eligible/);
});

test("a fully refunded POS sale marks its products as already returned in Admin", async (t) => {
  installReturnsApi(t, {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    posRefunds: [{
      id: "POS-RFD-TERMINAL-001",
      orderId: sampleOrder.id,
      customerName: sampleOrder.customerName,
      amount: 1800,
      paymentMethod: "Cash",
      reason: "Returned at POS counter",
      createdAt: "2026-11-28T04:30:00.000Z",
    }],
  });

  const summary = await getWalkInReturnOrder(sampleOrder.id, config);
  assert.ok(summary);
  assert.equal(summary.terminalRefundIsFullOrder, true);
  assert.equal(summary.terminalRefundAmount, 1800);
  assert.deepEqual(summary.lines.map((line) => line.remainingEligible), [0]);
  assert.equal(summary.returns[0].id.startsWith("POS-RFD-"), true);

  await assert.rejects(() => processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Customer changed their mind",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
  }, config), /already been fully returned/);
});

test("non-damaged return restocks the exact size and records the refund", async (t) => {
  const state = {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    sizeStock: { "RING-6": { "6": 3 } },
    variantTypes: { "RING-6": "size" },
    products: [{ sku: "RING-6", stock: 3 }],
  };
  const writes = installReturnsApi(t, state);
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const record = await processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Size or variant issue",
    damaged: false,
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
    staffMember: "Counter",
    clientRequestId: "restock-once",
  }, config);

  assert.equal(record.refundAmount, 900);
  assert.equal(record.inventoryAdjustment.adjusted, true);
  assert.equal(record.inventoryAdjustment.restockedQuantity, 1);
  const sizeWrite = writes.find((write) => write.kind === "setting" && write.body[0].key === "product_size_stock");
  assert.equal(JSON.parse(sizeWrite.body[0].value)["RING-6"]["6"], 4);
  assert.equal(state.orders[0].returnStatus, "Partially returned");
  assert.equal(state.orders[0].refundStatus, "Refund completed");
  assert.equal(writes.some((write) => write.kind === "order-patch"), true);
});

test("damaged return records damage without increasing sellable stock", async (t) => {
  const writes = installReturnsApi(t, {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    sizeStock: { "RING-6": { "6": 3 } },
    variantTypes: { "RING-6": "size" },
    products: [{ sku: "RING-6", stock: 3 }],
  });
  const summary = summarizeReturnableOrder(sampleOrder, []);

  const record = await processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product quality issue",
    damaged: true,
    refundMethod: "UPI",
    refundReference: "UPI123",
    settlementStatus: "Completed",
    staffMember: "Counter",
    clientRequestId: "damage-once",
  }, config);

  assert.equal(record.inventoryAdjustment.damagedQuantity, 1);
  assert.equal(writes.some((write) => write.kind === "product"), false);
  const damageWrite = writes.find((write) => write.kind === "setting" && write.body[0].key === "product_damages");
  assert.equal(JSON.parse(damageWrite.body[0].value)["RING-6"][0].returnId, record.id);
});

test("duplicate client request id returns the existing record without double restocking", async (t) => {
  const state = {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    sizeStock: { "RING-6": { "6": 3 } },
    variantTypes: { "RING-6": "size" },
    products: [{ sku: "RING-6", stock: 3 }],
  };
  const writes = installReturnsApi(t, state);
  const summary = summarizeReturnableOrder(sampleOrder, []);
  const request = {
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Size or variant issue",
    damaged: false,
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
    clientRequestId: "same-click",
  };

  const first = await processWalkInReturn(request, config);
  const second = await processWalkInReturn(request, config);

  assert.equal(second.id, first.id);
  const sizeWrites = writes.filter((write) => write.kind === "setting" && write.body[0].key === "product_size_stock");
  assert.equal(sizeWrites.length, 1);
});

test("normal variant return restocks only the selected variant", async (t) => {
  const writes = installReturnsApi(t, {
    orders: [structuredClone(normalVariantOrder)],
    returns: [],
    variants: { "STUD-1": [{ name: "Gold", stock: 2 }, { name: "Silver", stock: 4 }] },
    variantTypes: { "STUD-1": "normal" },
    products: [{ sku: "STUD-1", stock: 6 }],
  });
  const summary = summarizeReturnableOrder(normalVariantOrder, []);

  const record = await processWalkInReturn({
    orderId: normalVariantOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Wrong product received",
    damaged: false,
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 500,
    clientRequestId: "variant-restock",
  }, config);

  assert.equal(record.variantName, "Gold");
  const variantWrite = writes.find((write) => write.kind === "setting" && write.body[0].key === "product_variants");
  assert.deepEqual(JSON.parse(variantWrite.body[0].value)["STUD-1"], [{ name: "Gold", stock: 3 }, { name: "Silver", stock: 4 }]);
});

test("free promotional item refunds zero and still observes quantity limits", () => {
  const promoOrder = {
    ...sampleOrder,
    items: [{ ...sampleOrder.items[0], quantity: 1, price: "₹0", promotion: { role: "free", label: "BOGO", linePrice: 0, regularPrice: 900 } }],
  };
  const summary = summarizeReturnableOrder(promoOrder, []);
  const result = validateReturnSubmission({
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Product not as expected",
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 0,
  }, summary);

  assert.equal(result.refundAmount, 0);
  assert.equal(summary.lines[0].remainingEligible, 1);
});

test("inventory failure does not leave a return record behind", async (t) => {
  const writes = installReturnsApi(t, {
    orders: [structuredClone(sampleOrder)],
    returns: [],
    products: [],
  });
  const summary = summarizeReturnableOrder(sampleOrder, []);

  await assert.rejects(() => processWalkInReturn({
    orderId: sampleOrder.id,
    orderItemId: summary.lines[0].id,
    quantity: 1,
    reason: "Size or variant issue",
    damaged: false,
    refundMethod: "Cash",
    settlementStatus: "Completed",
    cashAmount: 900,
    clientRequestId: "fail-inventory",
  }, config), /restocked|inventory|stock/i);

  assert.equal(writes.some((write) => write.kind === "setting" && write.body[0].key === "walk_in_returns"), false);
});
