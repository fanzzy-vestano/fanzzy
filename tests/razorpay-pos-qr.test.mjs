import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const routePath = "app/api/admin/pos-checkout/route.ts";
const saleId = "#FZ-POS-0123456789AB";
const amount = 5500;
const providerOrder = {
  id: "order_counter1", amount, currency: "INR", receipt: saleId.slice(1),
  status: "attempted", notes: { fanzzy_order_id: saleId, fanzzy_payment_source: "pos_checkout" },
};
const captured = {
  id: "pay_counter1", order_id: providerOrder.id, status: "captured",
  captured: true, method: "upi", currency: "INR", amount,
};

function load(path, imports = {}, globals = {}) {
  const exports = {};
  const source = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports, Buffer, Request, Response, URL, URLSearchParams, AbortSignal,
    process: { env: { FANZZY_ENV: "local-test", RAZORPAY_KEY_ID: "rzp_test_counter", RAZORPAY_KEY_SECRET: "fixture-secret" } },
    require(name) {
      assert.ok(Object.hasOwn(imports, name), `Unmocked import: ${name}`);
      return imports[name];
    },
    ...globals,
  });
  return exports;
}

function fixture({ order = providerOrder, payments = [captured], allowed = true, providerError } = {}) {
  const reads = [];
  const creates = [];
  const route = load(routePath, {
    "../../../../lib/admin-auth": { isAdminSessionValid: () => allowed },
    "../../../../lib/payment-policy": load("lib/payment-policy.ts"),
    "../../../../lib/razorpay-provider": {
      async razorpayRead(path) {
        reads.push(path);
        if (path === `orders/${providerOrder.id}`) return order;
        assert.equal(path, `orders/${providerOrder.id}/payments`);
        return { items: payments };
      },
    },
  }, {
    fetch: async (url, init) => {
      assert.equal(url, "https://api.razorpay.com/v1/orders");
      assert.equal(init.method, "POST");
      assert.match(init.headers.authorization, /^Basic /);
      creates.push(JSON.parse(init.body));
      return providerError ? Response.json({ error: { description: providerError } }, { status: 400 })
        : Response.json(order);
    },
  });
  return { route, reads, creates };
}

const origin = "https://isolated.invalid";
const checkoutUrl = `${origin}/api/admin/pos-checkout`;
const createRequest = (value = { saleId, amount }) => new Request(checkoutUrl, { method: "POST", body: JSON.stringify(value) });
const statusRequest = (id = saleId) => new Request(`${checkoutUrl}?${new URLSearchParams({ saleId: id, id: providerOrder.id })}`);

test("unauthenticated requests and invalid bills never reach Razorpay", async () => {
  const unauthorized = fixture({ allowed: false });
  assert.equal((await unauthorized.route.POST(createRequest())).status, 401);
  assert.equal((await unauthorized.route.GET(statusRequest())).status, 401);
  assert.deepEqual([...unauthorized.creates, ...unauthorized.reads], []);

  const { route, creates } = fixture();
  for (const value of [null, { saleId: "customer-order", amount }, { saleId, amount: 99 }, { saleId, amount: 500.5 }]) {
    assert.equal((await route.POST(createRequest(value))).status, 400);
  }
  assert.deepEqual(creates, []);
});

test("opens UPI-only Checkout with the exact bill and checks the same order after dismissal", async () => {
  const { route, creates, reads } = fixture();
  let options;
  let closed = false;
  const client = load("lib/pos-upi-client.ts", {
    "./site-api-client": {
      adminApiFetch(path, init) {
        const request = new Request(`${origin}/api${path}`, init);
        return init.method === "POST" ? route.POST(request) : route.GET(request);
      },
    },
  }, {
    crypto: { randomUUID: () => "01234567-89ab-cdef-0123-456789abcdef" },
    window: { Razorpay: class {
      constructor(input) { options = input; }
      open() {}
    } },
  });

  const order = await client.createPosCheckoutOrder(amount);
  assert.equal(order.id, providerOrder.id);
  assert.equal(order.keyId, "rzp_test_counter");
  assert.equal(order.amount, amount);
  assert.equal(order.saleId, saleId);
  assert.deepEqual(creates, [{
    amount, receipt: providerOrder.receipt, currency: "INR", partial_payment: false, notes: providerOrder.notes,
  }]);
  const checkout = await client.preparePosCheckout(order, { name: "", phone: "" }, () => {}, () => { closed = true; });
  checkout.open();
  assert.equal(options.order_id, providerOrder.id);
  assert.equal(options.amount, amount);
  assert.equal(options.config.display.blocks.posupi.instruments[0].method, "upi");
  assert.equal(options.config.display.preferences.show_default_blocks, false);
  options.modal.ondismiss();
  assert.ok(closed);
  const result = await client.readPosCheckoutStatus(order);
  assert.equal(result.status, "paid");
  assert.equal(result.paymentId, captured.id);
  assert.equal(result.amount, amount);
  assert.deepEqual(reads, [`orders/${providerOrder.id}`, `orders/${providerOrder.id}/payments`]);
});

test("keeps authorized payments pending and permits retry when no payment is in flight", async () => {
  const authorized = fixture({ payments: [{ ...captured, status: "authorized", captured: false }] });
  assert.equal((await (await authorized.route.GET(statusRequest())).json()).status, "pending");
  const failed = fixture({ payments: [{ ...captured, status: "failed", captured: false }] });
  assert.equal((await (await failed.route.GET(statusRequest())).json()).status, "waiting");
  const awaitingCapture = fixture({ order: { ...providerOrder, status: "paid" }, payments: [] });
  assert.equal((await (await awaitingCapture.route.GET(statusRequest())).json()).status, "pending");
});

test("only a captured INR UPI payment for the saved POS order and amount confirms the bill", async () => {
  for (const change of [{ method: "card" }, { amount: 100 }, { currency: "USD" }, { captured: false }]) {
    const { route } = fixture({ payments: [{ ...captured, ...change }] });
    assert.equal((await (await route.GET(statusRequest())).json()).status, "review");
  }
  const unrelated = fixture({ order: { ...providerOrder, notes: { ...providerOrder.notes, fanzzy_payment_source: "storefront" } } });
  assert.equal((await unrelated.route.GET(statusRequest())).status, 409);
  assert.equal(unrelated.reads.length, 1);
});

test("surfaces provider errors and rejects a mismatched Checkout order", async () => {
  const rejected = fixture({ providerError: "Razorpay rejected this request." });
  const response = await rejected.route.POST(createRequest());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /rejected this request/);
  const mismatch = fixture({ order: { ...providerOrder, amount: 100 } });
  assert.equal((await mismatch.route.POST(createRequest())).status, 502);
});

test("the POS screen commits counter payments locally while the protected UPI route stays isolated", () => {
  const adminPage = read("app/admin/page.tsx");
  const worker = read("worker/site-api.ts");
  const styles = read("app/admin/admin-polish.css");
  assert.match(adminPage, /const committed = await commitAtomicPosSale\(order\)/);
  assert.match(adminPage, /Cash, card, physical UPI, and cash \+ physical UPI splits use the same/);
  assert.match(adminPage, /const minimumPosPayment = subtotal > 0/);
  assert.match(adminPage, /paymentTotal <= 0/);
  assert.doesNotMatch(adminPage, /preparePosCheckout\(/);
  assert.doesNotMatch(adminPage, /createPosCheckoutOrder\(/);
  assert.doesNotMatch(adminPage, /adminRazorpayApiUrl\("pos-qr"\)/);
  assert.match(worker, /path === "\/admin\/pos-checkout"\) return adminRoute\(request, env, posCheckoutRoute\)/);
  assert.match(styles, /\.pos-upi-qr-error-icon\s*\{/);
  assert.doesNotMatch(styles, /\.pos-upi-qr-error\s*\{/);
});

test("an exchange POS bill prints its return, new items, credit, and collection total", () => {
  let markup = "";
  const frameWindow = {
    document: { open() {}, write(value) { markup = value; }, close() {} },
    addEventListener() {}, focus() {}, print() {},
  };
  const receipt = load("lib/order-bill.ts", {
    "./browser-storage": { browserLocalStorage: { getItem: () => null } },
    "qrcode-generator": { default: () => ({ addData() {}, make() {}, getModuleCount: () => 1, isDark: () => true }) },
  }, {
    document: {
      body: { appendChild() {} },
      createElement: () => ({ setAttribute() {}, tabIndex: -1, style: {}, contentWindow: frameWindow, remove() {} }),
    },
    window: { setTimeout() {} },
  });

  assert.equal(receipt.printOrderBill({
    id: "#FZ-POS-EXCHANGE1",
    invoiceNumber: "POS-EXCHANGE1",
    date: "2026-12-02",
    status: "Delivered",
    total: "₹100",
    customerName: "POS QA",
    phone: "9876543210",
    fulfillmentMethod: "pickup",
    pickupHubName: "In-store POS",
    paymentStatus: "cod_collected",
    paymentMethod: "cod",
    posPaymentMethod: "Cash",
    couponDiscount: 200,
    items: [{ name: "New necklace", productId: "NEW-NECK", quantity: 1, price: "₹300", gstRate: 3 }],
    posExchange: {
      originalOrderId: "#FZ-POS-ORIGINAL1",
      returnedValue: 200,
      exchangeCreditApplied: 200,
      reason: "Size or variant issue",
      returnedItems: [{ name: "Returned bangle", productId: "RETURN-BANGLE", quantity: 1, price: "₹200" }],
    },
  }), true);
  assert.match(markup, /EXCHANGE ORDER/);
  assert.match(markup, /Original POS bill: #FZ-POS-ORIGINAL1/);
  assert.match(markup, /Items returned/);
  assert.match(markup, /Returned bangle/);
  assert.match(markup, /New items issued/);
  assert.match(markup, /New necklace/);
  assert.match(markup, /Exchange credit applied/);
  assert.match(markup, /Amount collected/);
});

test("the replacement workflow labels a zero-stock like-for-like item as out of stock", () => {
  const adminPage = read("app/admin/page.tsx");
  assert.match(adminPage, /is out of stock for replacement/);
  assert.match(adminPage, /Only \$\{selection\.stock\} unit/);
});
