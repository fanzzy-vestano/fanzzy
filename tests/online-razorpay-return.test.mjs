import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { onlineRefundChoices, selectOnlineRefundItems } from "../lib/online-refund-selection.ts";
import { getOnlineReturnEligibility } from "../lib/return-policy.ts";
import { returnReadyForResolution } from "../lib/return-journey.ts";

const deliveredAt = new Date().toISOString();
const order = {
  id: "#FZ-RETURN-PAYMENT-FIXTURE",
  status: "Delivered",
  deliveredAt,
  total: "₹10",
  paymentMethod: "online",
  paymentStatus: "paid",
  razorpayOrderId: "order_return_fixture",
  razorpayPaymentId: "pay_return_fixture",
  items: [{ productId: "RING-FIXTURE", name: "Fixture ring", quantity: 1, price: "₹10" }],
};
const request = {
  id: "#RF-RETURN-PAYMENT-FIXTURE",
  orderId: order.id,
  userId: "fixture-customer",
  status: "Approved",
  createdAt: deliveredAt,
  requestedItems: [{ orderItemId: onlineRefundChoices(order)[0].id, quantity: 1 }],
  returnJourney: {
    returnId: "RET-RETURN-PAYMENT-FIXTURE",
    approvedAt: deliveredAt,
    dispatchDeadline: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    trackingNumber: "FIXTURE-AWB",
    dispatchedOn: deliveredAt.slice(0, 10),
    shipmentVerifiedAt: deliveredAt,
    receivedAt: deliveredAt,
    inspectedAt: deliveredAt,
    inspectionResult: "accepted",
  },
};

function setup({ cod = false, balance = 2000, refundStatus = "processed", paymentStatus = "captured", existingRefund = false, manualRefundAmount = 1000 } = {}) {
  const savedOrder = structuredClone(order);
  if (cod) {
    savedOrder.paymentMethod = "cod";
    savedOrder.paymentStatus = "cod_pending";
    delete savedOrder.razorpayOrderId;
    delete savedOrder.razorpayPaymentId;
  }
  const state = { orders: [savedOrder], refund_requests: [structuredClone(request)] };
  const receipt = `fanzzy-return-${createHash("sha256").update(request.id).digest("hex").slice(0, 20)}`;
  const providerCalls = [];
  const inventoryCalls = [];
  const orderPatches = [];
  const source = readFileSync(new URL("../lib/online-refunds.ts", import.meta.url), "utf8");
  const exports = {};
  const transactions = {
    readTransactionalOrders: async () => structuredClone([state.orders[0]]),
    patchTransactionalOrders: async (orders) => { orderPatches.push(structuredClone(orders)); },
  };
  const imports = {
    "node:crypto": { createHash },
    "./inventory-adjustment.ts": { adjustOrderInventory: async (...args) => { inventoryCalls.push(args); return { complete: true }; } },
    "./online-refund-selection.ts": { onlineRefundChoices, selectOnlineRefundItems },
    "./return-policy.ts": { getOnlineReturnEligibility },
    "./return-journey.ts": { returnReadyForResolution },
    "./walk-in-returns.ts": { walkInReturnsConfigFromEnv: () => { throw new Error("Pass fixture config"); } },
    "./payment-policy.ts": {
      paymentConfigurationError: () => null,
      assertCapturedPayment: (payment, savedOrder) => {
        assert.equal(payment.id, savedOrder.razorpayPaymentId);
        assert.equal(payment.status, "captured");
        assert.equal(payment.amount, 1000);
      },
    },
    "./transactional-checkout.ts": transactions,
  };
  const fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method || "GET";
    if (url.startsWith("https://fixture.test/rest/v1/store_settings")) {
      const key = new URL(url).searchParams.get("key")?.slice(3);
      if (method === "GET") return Response.json([{ value: JSON.stringify(state[key]) }]);
      const [{ key: savedKey, value }] = JSON.parse(init.body);
      state[savedKey] = JSON.parse(value);
      return new Response(null, { status: 204 });
    }
    if (url === "https://api.razorpay.com/v1/payments/pay_return_fixture") {
      providerCalls.push({ method, url });
      return Response.json({ id: "pay_return_fixture", order_id: "order_return_fixture", amount: 1000,
        currency: "INR", method: "upi", status: paymentStatus, captured: true });
    }
    if (url === "https://api.razorpay.com/v1/balance") {
      providerCalls.push({ method, url });
      return Response.json({ balance, currency: "INR" });
    }
    if (url === "https://api.razorpay.com/v1/payments/pay_return_fixture/refunds/rfnd_fixture123") {
      providerCalls.push({ method, url });
      return Response.json({ id: "rfnd_fixture123", payment_id: "pay_return_fixture",
        amount: manualRefundAmount, currency: "INR", status: refundStatus });
    }
    if (url.includes("/payments/pay_return_fixture/refunds")) {
      providerCalls.push({ method, url });
      return Response.json({ items: existingRefund ? [{ id: "rfnd_fixture123", payment_id: "pay_return_fixture",
        amount: 1000, currency: "INR", receipt, status: refundStatus }] : [] });
    }
    if (url === "https://api.razorpay.com/v1/payments/pay_return_fixture/refund") {
      const body = JSON.parse(init.body);
      providerCalls.push({ method, url, body, idempotency: init.headers["x-refund-idempotency"] });
      assert.equal(body.amount, 1000);
      assert.equal(body.notes.fanzzy_order_id, order.id);
      assert.equal(body.notes.fanzzy_refund_request_id, request.id);
      assert.equal(init.headers["x-refund-idempotency"], body.receipt);
      return Response.json({ id: "rfnd_fixture123", payment_id: "pay_return_fixture",
        amount: 1000, currency: "INR", receipt: body.receipt, status: refundStatus });
    }
    throw new Error(`Unexpected fixture request: ${method} ${url}`);
  };
  const sandbox = {
    exports,
    module: { exports },
    Buffer,
    Response,
    AbortSignal,
    process: { env: { FANZZY_ENV: "local-test", FANZZY_LOCAL_RAZORPAY_TEST: "1", RAZORPAY_KEY_ID: "rzp_test_fixture", RAZORPAY_KEY_SECRET: "fixture-secret" } },
    fetch,
    require: (name) => {
      if (!(name in imports)) throw new Error(`Unmocked import: ${name}`);
      return imports[name];
    },
  };
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  return { issueRefund: sandbox.module.exports.issueOnlineRazorpayRefund,
    verifyRefund: sandbox.module.exports.verifyOnlineRazorpayRefund,
    state, providerCalls, inventoryCalls, orderPatches };
}

test("Razorpay return refund waits for the product and passed inspection, then records one provider refund", async () => {
  const fixture = setup();
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  const journey = fixture.state.refund_requests[0].returnJourney;
  delete journey.receivedAt;
  await assert.rejects(fixture.issueRefund(request.id, config), /warehouse inspection/);
  assert.equal(fixture.providerCalls.length, 0);
  assert.equal(fixture.inventoryCalls.length, 0);

  journey.receivedAt = deliveredAt;
  delete journey.inspectedAt;
  await assert.rejects(fixture.issueRefund(request.id, config), /warehouse inspection/);
  assert.equal(fixture.providerCalls.length, 0);

  journey.inspectedAt = deliveredAt;
  journey.inspectionResult = "rejected";
  await assert.rejects(fixture.issueRefund(request.id, config), /warehouse inspection/);
  assert.equal(fixture.providerCalls.length, 0);

  journey.inspectionResult = "accepted";
  const result = await fixture.issueRefund(request.id, config);
  assert.equal(result.refundReference, "rfnd_fixture123");
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 1);
  assert.equal(fixture.state.refund_requests[0].status, "Refunded");
  assert.equal(fixture.state.refund_requests[0].refundReference, "rfnd_fixture123");
  assert.equal(fixture.inventoryCalls.length, 1);
  assert.equal(fixture.orderPatches.length, 1);
  assert.equal(fixture.orderPatches[0][0].refundStatus, "Refunded");
  await assert.rejects(fixture.issueRefund(request.id, config), /already been completed/);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 1);
});

test("COD returns cannot use the original-payment refund API", async () => {
  const fixture = setup({ cod: true });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.issueRefund(request.id, config), /Only captured online payments/);
  assert.equal(fixture.providerCalls.length, 0);
  assert.equal(fixture.inventoryCalls.length, 0);
});

test("a provider refund still pending does not mark the return refunded or restore stock", async () => {
  const fixture = setup({ refundStatus: "pending" });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.issueRefund(request.id, config), /rfnd_fixture123 is pending/);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 1);
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
  assert.equal(fixture.inventoryCalls.length, 0);
  assert.equal(fixture.orderPatches.length, 0);
});

test("a retry records a matching processed refund after Razorpay marks the payment refunded", async () => {
  const fixture = setup({ paymentStatus: "refunded", existingRefund: true });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  const result = await fixture.issueRefund(request.id, config);
  assert.equal(result.refundReference, "rfnd_fixture123");
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.state.refund_requests[0].status, "Refunded");
  assert.equal(fixture.inventoryCalls.length, 1);
  assert.equal(fixture.orderPatches.length, 1);
});

test("an already refunded payment without this return receipt cannot be refunded again", async () => {
  const fixture = setup({ paymentStatus: "refunded" });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.issueRefund(request.id, config), /no refund matches this return request/);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
  assert.equal(fixture.inventoryCalls.length, 0);
});

test("a matching refund still pending does not complete the return on retry", async () => {
  const fixture = setup({ paymentStatus: "refunded", existingRefund: true, refundStatus: "pending" });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.issueRefund(request.id, config), /rfnd_fixture123 is pending/);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
  assert.equal(fixture.inventoryCalls.length, 0);
});

test("a processed Dashboard refund is verified and recorded without issuing another refund", async () => {
  const fixture = setup({ paymentStatus: "refunded" });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  const result = await fixture.verifyRefund(request.id, "rfnd_fixture123", config);
  assert.equal(result.providerStatus, "processed");
  assert.equal(fixture.state.refund_requests[0].status, "Refunded");
  assert.equal(fixture.state.refund_requests[0].refundReference, "rfnd_fixture123");
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.inventoryCalls.length, 1);
  assert.equal(fixture.orderPatches.length, 1);
});

test("a pending Dashboard refund stays pending until Razorpay processes it", async () => {
  const fixture = setup({ paymentStatus: "refunded", refundStatus: "pending" });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  const result = await fixture.verifyRefund(request.id, "rfnd_fixture123", config);
  assert.equal(result.providerStatus, "pending");
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
  assert.equal(fixture.state.refund_requests[0].refundReference, "rfnd_fixture123");
  assert.equal(fixture.inventoryCalls.length, 0);
  assert.equal(fixture.orderPatches.length, 0);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
});

test("a Dashboard refund for a different amount is rejected", async () => {
  const fixture = setup({ paymentStatus: "refunded", manualRefundAmount: 200 });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.verifyRefund(request.id, "rfnd_fixture123", config), /no matching refund/);
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
  assert.equal(fixture.inventoryCalls.length, 0);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
});

test("low Razorpay Test Mode balance explains the shortfall before requesting a refund", async () => {
  const fixture = setup({ balance: 998 });
  const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-key" };
  await assert.rejects(fixture.issueRefund(request.id, config), /balance is ₹9\.98; ₹10\.00 is needed/);
  assert.equal(fixture.providerCalls.filter((call) => call.method === "POST").length, 0);
  assert.equal(fixture.inventoryCalls.length, 0);
  assert.equal(fixture.state.refund_requests[0].status, "Approved");
});
