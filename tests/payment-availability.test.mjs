import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function module(file, imports = {}, fetch = () => { throw Error("Unexpected request"); }) {
  const code = ts.transpileModule(readFileSync(new URL("../" + file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", "fetch", code)(exports, name => {
    if (!(name in imports)) throw Error("Unexpected import " + name);
    return imports[name];
  }, fetch);
  return exports;
}
const requests = module("lib/checkout-request.ts");

test("payment availability reads a fresh status without creating an order", async () => {
  const calls = [];
  const payment = module("lib/payment-availability.ts", { "./checkout-request": requests }, async (url, init) => {
    calls.push({ url, init }); return Response.json({ available: true });
  });
  await payment.requireOnlinePaymentAvailability("https://fixture.invalid/status");
  assert.equal(calls.length, 1); assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.body, undefined);
});

test("disabled, failed and invalid payment status return a clear unavailable message", async () => {
  for (const makeResponse of [
    () => Response.json({ available: false }), () => Response.json({ available: "true" }),
    () => Response.json({}, { status: 503 }), () => new Response("unavailable", { status: 502 }),
  ]) {
    const payment = module("lib/payment-availability.ts", { "./checkout-request": requests }, async () => makeResponse());
    await assert.rejects(payment.requireOnlinePaymentAvailability("https://fixture.invalid/status"), /Online payment is temporarily unavailable/);
  }
});

test("a stalled availability check times out without a payment write or retry", async () => {
  let calls = 0, signal;
  const payment = module("lib/payment-availability.ts", { "./checkout-request": requests }, async (_url, init) => {
    calls++; signal = init.signal; return new Promise(() => {});
  });
  await assert.rejects(payment.requireOnlinePaymentAvailability("https://fixture.invalid/status", 10), /took too long/);
  assert.equal(calls, 1); assert.equal(signal.aborted, true);
});

function checkout(paymentMethod) {
  const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let initializer;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "submitCheckout") initializer = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(initializer);
  const state = { availability: 0, saves: 0, paying: false, error: "" };
  const scope = {
    isPaying: false, onlineOffersReady: true, authUser: { id: "customer_fixture", phone: "+919000090000" },
    cartStockIssues: [], cartHasSoldOutItems: false, paymentSettings: { online: true, cod: true }, paymentMethod,
    checkoutForm: { name: "Fixture customer", email: "fixture@example.test", phone: "9000090000", address: "Fixture address", landmark: "Fixture landmark", pincode: "673602" },
    fulfillmentMethod: "delivery", selectedPickupHub: null, setCheckoutErrors() {},
    globalThis: { crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" } },
    orderTotal: 39, formatINR: value => `₹${value}`, salesCouponCode: "", appliedCoupon: null,
    couponDiscount: 0, bogoDiscount: 0, deliveryTotal: 30, codTotal: 0,
    cartItems: [{ id: "RING", sku: "RING", name: "Ring", quantity: 1, image: "/fixture.png" }],
    getCartLinePrice: () => 9, getCustomerPrice: () => 9,
    setIsPaying: value => { state.paying = value; }, setCheckoutPaymentError: value => { state.error = value; }, announce() {},
    razorpayApiUrl: path => `https://fixture.invalid/${path}`,
    requireOnlinePaymentAvailability: async () => { state.availability++; throw Error("Online payment is temporarily unavailable."); },
    persistPendingOrder: async () => { state.saves++; throw Error("Fixture stopped before any server write"); },
  };
  const code = ts.transpileModule(`return (${initializer.getText(ast)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return { state, submit: new Function(...Object.keys(scope), code)(...Object.values(scope)) };
}

test("actual checkout stops disabled online payment before saving an order or reserving inventory", async () => {
  const f = checkout("online"); await f.submit();
  assert.equal(f.state.availability, 1); assert.equal(f.state.saves, 0);
  assert.equal(f.state.paying, false); assert.match(f.state.error, /temporarily unavailable/);
});

test("COD checkout remains independent of online payment availability", async () => {
  const f = checkout("cod"); await f.submit();
  assert.equal(f.state.availability, 0); assert.equal(f.state.saves, 1);
  assert.equal(f.state.paying, false);
});
