import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(imports, extras = {}) {
  const source = readFileSync(new URL("../lib/cancellation-razorpay-refunds.ts", import.meta.url), "utf8");
  const exports = {};
  const sandbox = {
    exports,
    module: { exports },
    Buffer,
    Response,
    AbortSignal,
    process: {
      env: {
        FANZZY_ENV: "local-test",
        RAZORPAY_KEY_ID: "rzp_test_fixture",
        RAZORPAY_KEY_SECRET: "fixture-secret",
      },
    },
    fetch: async () => {
      throw new Error("Unmocked provider request");
    },
    require: (name) => {
      if (!(name in imports)) throw new Error(`Unmocked import: ${name}`);
      return imports[name];
    },
    ...extras,
  };
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  return sandbox.module.exports;
}

class CheckoutError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const paidOrder = () => ({
  id: "#FZ-REFUND-01",
  status: "Cancelled",
  paymentMethod: "online",
  paymentStatus: "paid",
  total: "₹22",
  razorpayOrderId: "order_fixture",
  razorpayPaymentId: "pay_fixture",
  cancellationRecords: [
    {
      id: "cancel_fixture",
      itemIndexes: [0],
      refundAmount: 22,
      refundStatus: "Pending",
      reason: "Ordered by mistake",
      createdAt: "2026-11-16T00:00:00.000Z",
      fullOrder: true,
    },
  ],
});

const capturedPayment = {
  id: "pay_fixture",
  order_id: "order_fixture",
  amount: 2200,
  currency: "INR",
  status: "captured",
  captured: true,
};

function refundModule(orders, options = {}) {
  const writes = [];
  const providerReads = [];
  const refundService = load({
    "node:crypto": { createHash },
    "./payment-policy": {
      paymentConfigurationError: () => null,
      assertCapturedPayment: (payment, order) => {
        assert.equal(payment.id, order.razorpayPaymentId);
        assert.equal(payment.status, "captured");
        assert.equal(payment.captured, true);
        assert.equal(payment.currency, "INR");
        assert.equal(payment.order_id, order.razorpayOrderId);
        assert.equal(payment.amount, 2200);
      },
    },
    "./razorpay-provider": {
      razorpayRead: async (path) => {
        providerReads.push(path);
        if (path === "payments/pay_fixture/refunds/rfnd_manual") {
          return options.manualRefund;
        }
        if (path.startsWith("payments/pay_fixture/refunds")) {
          return { items: options.existingRefund ? [options.existingRefund] : [] };
        }
        if (path === "balance") return { balance: options.balance ?? 2200, currency: "INR" };
        if (path === "payments/pay_fixture") return options.payment || capturedPayment;
        throw new Error(`Unexpected read ${path}`);
      },
    },
    "./transactional-checkout": {
      CheckoutError,
      readTransactionalOrders: async () => orders,
      patchTransactionalOrders: async (value) => { writes.push(structuredClone(value)); },
    },
  }, {
    fetch: options.fetch || (async (url, init) => {
      assert.match(url, /payments\/pay_fixture\/refund$/);
      const body = JSON.parse(init.body);
      assert.equal(body.amount, 2200);
      assert.equal(body.notes.fanzzy_order_id, "#FZ-REFUND-01");
      assert.equal(body.notes.fanzzy_cancellation_id, "cancel_fixture");
      assert.equal(init.headers["x-refund-idempotency"], body.receipt);
      return Response.json({
        id: "rfnd_fixture",
        payment_id: "pay_fixture",
        amount: 2200,
        currency: "INR",
        receipt: body.receipt,
        status: "processed",
      });
    }),
  });
  return { refundService, writes, providerReads };
}

test("server-side cancelled-order refund uses the saved cancellation amount and records Razorpay's reference", async () => {
  const orders = [paidOrder()];
  const { refundService, writes } = refundModule(orders);
  const result = await refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture");

  assert.equal(result.refundReference, "rfnd_fixture");
  assert.equal(result.providerStatus, "processed");
  assert.equal(orders[0].cancellationRecords[0].refundStatus, "Completed");
  assert.equal(orders[0].cancellationRecords[0].refundReference, "rfnd_fixture");
  assert.equal(orders[0].refundStatus, "Refunded");
  assert.equal(orders[0].returnStatus, "Refunded");
  assert.equal(writes.length, 1);
});

test("existing deterministic Razorpay refund is recorded without another provider write", async () => {
  const orders = [paidOrder()];
  const receipt = `fanzzy-cancel-${createHash("sha256").update("#FZ-REFUND-01:cancel_fixture").digest("hex").slice(0, 20)}`;
  const { refundService, writes, providerReads } = refundModule(orders, {
    existingRefund: {
      id: "rfnd_existing",
      payment_id: "pay_fixture",
      amount: 2200,
      currency: "INR",
      receipt,
      status: "processed",
    },
    fetch: async () => {
      throw new Error("A saved Razorpay refund must not be created twice");
    },
  });

  const result = await refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture");
  assert.equal(result.refundReference, "rfnd_existing");
  assert.equal(writes.length, 1);
  assert.equal(providerReads.some((path) => path.includes("/refunds")), true);
});

test("an issued Razorpay refund stays pending until the provider processes it", async () => {
  const orders = [paidOrder()];
  const receipt = `fanzzy-cancel-${createHash("sha256").update("#FZ-REFUND-01:cancel_fixture").digest("hex").slice(0, 20)}`;
  const { refundService, writes } = refundModule(orders, {
    existingRefund: {
      id: "rfnd_existing", payment_id: "pay_fixture", amount: 2200,
      currency: "INR", receipt, status: "pending",
    },
    fetch: async () => { throw new Error("An existing refund must not be created twice"); },
  });
  const result = await refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture");
  assert.equal(result.providerStatus, "pending");
  assert.equal(orders[0].cancellationRecords[0].refundStatus, "Pending");
  assert.equal(orders[0].cancellationRecords[0].refundReference, "rfnd_existing");
  assert.equal(writes.length, 1);
});

test("a processed manual Razorpay refund is verified and recorded without issuing another refund", async () => {
  const orders = [paidOrder()];
  const { refundService, writes, providerReads } = refundModule(orders, {
    manualRefund: {
      id: "rfnd_manual",
      payment_id: "pay_fixture",
      amount: 2200,
      currency: "INR",
      status: "processed",
    },
    fetch: async () => { throw new Error("Verification must never create a provider refund"); },
  });

  const result = await refundService.verifyCancellationRazorpayRefund(
    "#FZ-REFUND-01", "cancel_fixture", "rfnd_manual",
  );
  assert.equal(result.refundReference, "rfnd_manual");
  assert.equal(orders[0].cancellationRecords[0].refundStatus, "Completed");
  assert.equal(orders[0].refundStatus, "Refunded");
  assert.equal(writes.length, 1);
  assert.equal(providerReads.includes("payments/pay_fixture/refunds/rfnd_manual"), true);
  assert.equal(providerReads.includes("balance"), false);
});

test("a fully refunded payment can be verified after Razorpay clears its captured flag", async () => {
  const orders = [paidOrder()];
  const { refundService, writes } = refundModule(orders, {
    payment: { ...capturedPayment, status: "refunded", captured: false },
    manualRefund: {
      id: "rfnd_manual", payment_id: "pay_fixture", amount: 2200,
      currency: "INR", status: "processed",
    },
    fetch: async () => { throw new Error("Verification must not issue another refund"); },
  });

  const result = await refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual");
  assert.equal(result.providerStatus, "processed");
  assert.equal(orders[0].refundStatus, "Refunded");
  assert.equal(writes.length, 1);
});

test("an uncaptured payment cannot be verified using a matching refund ID", async () => {
  const { refundService, writes } = refundModule([paidOrder()], {
    payment: { ...capturedPayment, status: "authorized", captured: false },
    manualRefund: {
      id: "rfnd_manual", payment_id: "pay_fixture", amount: 2200,
      currency: "INR", status: "processed",
    },
  });
  await assert.rejects(
    () => refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual"),
    /captured/,
  );
  assert.equal(writes.length, 0);
});

test("a pending manual refund is linked without marking the cancellation complete, then can be rechecked", async () => {
  const orders = [paidOrder()];
  const manualRefund = {
    id: "rfnd_manual", payment_id: "pay_fixture", amount: 2200, currency: "INR", status: "pending",
  };
  const { refundService, writes } = refundModule(orders, {
    manualRefund,
    payment: { ...capturedPayment, status: "refunded" },
    fetch: async () => { throw new Error("Verification must never create a provider refund"); },
  });
  const pending = await refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual");
  assert.equal(pending.providerStatus, "pending");
  assert.equal(orders[0].cancellationRecords[0].refundStatus, "Pending");
  assert.equal(orders[0].cancellationRecords[0].refundReference, "rfnd_manual");
  assert.equal(orders[0].refundStatus, "Pending");
  assert.equal(writes.length, 1);

  await refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual");
  assert.equal(writes.length, 1);
  manualRefund.status = "processed";
  const completed = await refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual");
  assert.equal(completed.providerStatus, "processed");
  assert.equal(orders[0].cancellationRecords[0].refundStatus, "Completed");
  assert.equal(writes.length, 2);
});

test("a mismatched or failed manual refund cannot be attached to a cancellation", async () => {
  for (const manualRefund of [
    { id: "rfnd_manual", payment_id: "pay_fixture", amount: 2100, currency: "INR", status: "processed" },
    { id: "rfnd_manual", payment_id: "pay_other", amount: 2200, currency: "INR", status: "processed" },
    { id: "rfnd_manual", payment_id: "pay_fixture", amount: 2200, currency: "INR", status: "failed" },
  ]) {
    const { refundService, writes } = refundModule([paidOrder()], {
      manualRefund,
      fetch: async () => { throw new Error("Verification must never create a provider refund"); },
    });
    await assert.rejects(
      () => refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual"),
      /no matching refund|refund is failed/,
    );
    assert.equal(writes.length, 0);
  }
});

test("a manual Razorpay refund ID cannot be reused for another cancellation", async () => {
  const priorOrder = paidOrder();
  priorOrder.id = "#FZ-REFUND-02";
  priorOrder.cancellationRecords[0].refundStatus = "Completed";
  priorOrder.cancellationRecords[0].refundReference = "rfnd_manual";
  const { refundService, writes, providerReads } = refundModule([paidOrder(), priorOrder]);
  await assert.rejects(
    () => refundService.verifyCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture", "rfnd_manual"),
    /already linked to an order/,
  );
  assert.equal(writes.length, 0);
  assert.equal(providerReads.length, 0);
});

test("cancelled-order admin action opens Razorpay and verifies the refund instead of issuing it", () => {
  const source = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const workspace = source.split("function CancelledOrdersWorkspace(")[1].split("function RefundRequestsWorkspace(")[0];
  assert.match(workspace, /href=\{razorpayPaymentDashboardUrl\(order\.razorpayPaymentId\)\}/);
  assert.match(source, /dashboard\.razorpay\.com\/app\/payments\/\$\{encodeURIComponent\(paymentId\)\}\?init_page=Payments/);
  assert.match(workspace, /action: "verify"/);
  assert.doesNotMatch(workspace, /issueCancellationRazorpayRefund|issueRazorpayRefund/);
});

test("insufficient Razorpay balance is explained before a refund is sent", async () => {
  const orders = [paidOrder()];
  const { refundService, writes } = refundModule(orders, {
    balance: 2199,
    fetch: async () => {
      throw new Error("A refund must not be sent when the available balance is too low");
    },
  });
  await assert.rejects(
    () => refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture"),
    /Test Mode balance is below the ₹22 refund amount/,
  );
  assert.equal(writes.length, 0);
});

test("COD or uncaptured orders are rejected before Razorpay is called", async () => {
  const order = paidOrder();
  order.paymentMethod = "cod";
  const { refundService, writes, providerReads } = refundModule([order]);
  await assert.rejects(
    () => refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture"),
    /Only captured online payments/,
  );
  assert.equal(writes.length, 0);
  assert.equal(providerReads.length, 0);
});

test("old local placeholder payments are never sent to Razorpay", async () => {
  const order = paidOrder();
  order.razorpayPaymentId = "pay_local_cancel_razorpay_001";
  const { refundService, writes, providerReads } = refundModule([order]);
  await assert.rejects(
    () => refundService.issueCancellationRazorpayRefund("#FZ-REFUND-01", "cancel_fixture"),
    /local sample cancellation/,
  );
  assert.equal(writes.length, 0);
  assert.equal(providerReads.length, 0);
});
