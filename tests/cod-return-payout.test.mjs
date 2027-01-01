import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const requestId = "#RF-COD-PAYOUT-FIXTURE";
const orderId = "#FZ-COD-PAYOUT-FIXTURE";
const config = { supabaseUrl: "https://fixture.test", supabaseKey: "fixture-service" };
const returnRequest = { id: requestId, orderId, userId: "phone:919000000001", customerName: "Fixture Customer",
  phone: "919000000001", status: "Approved", returnJourney: { returnId: "RET-FIXTURE" } };
const order = { id: orderId, paymentMethod: "cod", status: "Delivered", posSale: false };

function fixture({ simulate = false, databaseUrl = "", live = false, explicitEncoding = false } = {}) {
  const state = { row: null, providerCalls: [], completed: [], patches: [], ready: false, trackingSubmitted: false,
    refundSettingRead: false };
  const env = live
    ? { NODE_ENV: "production", SUPABASE_SERVICE_ROLE_KEY: config.supabaseKey,
      ADMIN_AUTH_SECRET: "synthetic-secret-for-local-only-tests" }
    : { FANZZY_ENV: "local-test", FANZZY_LOCAL_WRITABLE_SANDBOX: "1",
      FANZZY_DATA_MODE: simulate ? "production-snapshot" : "test-fixtures",
      ADMIN_AUTH_SECRET: "synthetic-secret-for-local-only-tests" };
  const fixtureConfig = { ...config, supabaseUrl: databaseUrl || (live
    ? "https://pdrcrkxeyqxqgpwfxqpu.supabase.co"
    : simulate ? "http://127.0.0.1:3038/local-db" : config.supabaseUrl) };
  const imports = {
    "node:crypto": { ...crypto, createCipheriv: (...args) => {
      const cipher = crypto.createCipheriv(...args);
      if (explicitEncoding) {
        const update = cipher.update.bind(cipher);
        cipher.update = (value, encoding) => {
          if (typeof value === "string") assert.equal(encoding, "utf8", "Worker requires string input encoding");
          return update(value, encoding);
        };
      }
      return cipher;
    } },
    "./online-refunds": {
      refundRequestSettingKey: "refund_requests",
      previewOnlineRefund: async () => {
        if (!state.ready) throw new Error("warehouse inspection not complete");
        return { request: returnRequest, order, amount: 1000 };
      },
      completeOnlineRefund: async (...args) => {
        state.completed.push(args);
        return { order, requests: [{ ...returnRequest, status: "Refunded" }], orders: [order] };
      },
    },
    "./transactional-checkout": {
      readTransactionalOrders: async () => [order],
      patchTransactionalOrders: async (orders) => { state.patches.push(orders); },
    },
    "./walk-in-returns": { walkInReturnsConfigFromEnv: () => fixtureConfig },
  };
  const fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/rest/v1/store_settings?")) {
      assert.match(url, /key=eq\.refund_requests(?:&|$)/);
      state.refundSettingRead = true;
      return Response.json([{ value: JSON.stringify([{ ...returnRequest, returnJourney: {
        ...returnRequest.returnJourney, ...(state.trackingSubmitted ? { trackingNumber: "AWB-FIXTURE" } : {}) } }]) }]);
    }
    if (url.includes("/rest/v1/return_payout_details")) {
      if (init.method === "POST") {
        state.row = JSON.parse(init.body)[0];
        return new Response(null, { status: 204 });
      }
      return Response.json(state.row ? [state.row] : []);
    }
    if (url === "https://api.razorpay.com/v1/payouts" && init.method === "POST") {
      const body = JSON.parse(init.body);
      state.providerCalls.push({ body, headers: init.headers });
      return Response.json({ id: "pout_fixture123", amount: 1000, currency: "INR",
        purpose: "refund", reference_id: body.reference_id, status: "processing" });
    }
    if (url === "https://api.razorpay.com/v1/payouts/pout_fixture123") {
      state.providerCalls.push({ method: "GET" });
      return Response.json({ id: "pout_fixture123", amount: 1000, currency: "INR",
        purpose: "refund", reference_id: state.providerCalls[0].body.reference_id, status: "processed" });
    }
    throw Error(`Unexpected network request ${url}`);
  };
  const source = readFileSync(new URL("../lib/cod-return-payouts.ts", import.meta.url), "utf8");
  const exports = {};
  const sandbox = { exports, module: { exports }, Buffer, Response, AbortSignal, URL,
    process: { env }, fetch, require: (name) => imports[name] || (() => { throw Error(`Unmocked import ${name}`); })() };
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox);
  return { ...sandbox.module.exports, state, env };
}

test("customer COD destination is private and validated", async () => {
  const app = fixture();
  await assert.rejects(app.saveCustomerCodDestination(requestId, "other-user", { method: "UPI", upiId: "test@bank" }), /not ready/);
  await assert.rejects(app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "invalid" }), /valid UPI ID/);
  await assert.rejects(app.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "Bank", holderName: "Fixture Customer", accountNumber: "123456789", ifsc: "BAD" }), /IFSC/);
  const result = await app.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "UPI", upiId: "fixture@bank" });
  assert.match(result.maskedDestination, /UPI/);
  assert.equal(app.state.row.encrypted_details.includes("fixture@bank"), false);
  assert.equal(app.state.row.user_id, returnRequest.userId);
  assert.equal(app.state.refundSettingRead, true);
  assert.equal(app.state.providerCalls.length, 0);
});

test("an older COD return may add its first payout destination after tracking, then cannot change it", async () => {
  const app = fixture();
  app.state.trackingSubmitted = true;
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  assert.match((await app.customerCodDestinationStatus(requestId, returnRequest.userId)).maskedDestination, /UPI/);
  assert.equal(await app.customerCodDestinationStatus(requestId, "other-user"), null);
  await assert.rejects(app.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "UPI", upiId: "changed@bank" }), /already submitted/);
});

test("manual Test Mode payout requires a processed confirmation and completed inspection", async () => {
  const app = fixture({ simulate: true });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  await assert.rejects(app.recordManualCodPayout(requestId, "pout_fixture123", false), /Confirm the payout/);
  await assert.rejects(app.recordManualCodPayout(requestId, "bad-id", true), /payout ID/);
  await assert.rejects(app.recordManualCodPayout(requestId, "pout_fixture123", true), /warehouse inspection/);
  assert.equal(app.state.completed.length, 0);
  assert.equal(app.state.providerCalls.length, 0);
});

test("manual Test Mode payout records the supplied ID without contacting RazorpayX", async () => {
  const app = fixture({ simulate: true });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  assert.equal((await app.codDestinationStatus(requestId)).destination.upiId, "fixture@bank");
  assert.equal((await app.customerCodDestinationStatus(requestId, returnRequest.userId)).destination, undefined);
  app.state.ready = true;
  const result = await app.recordManualCodPayout(requestId, "pout_fixture123", true);
  assert.equal(result.completed, true);
  assert.equal(result.status, "manual_test_recorded");
  assert.equal(result.payoutId, "pout_fixture123");
  assert.equal(app.state.row.payout_status, "manual_test_recorded");
  assert.equal(app.state.providerCalls.length, 0);
  assert.equal(app.state.completed[0][2].codPayout.method, "UPI");
  assert.equal(app.state.completed[0][2].codPayout.status, "manual_test_recorded");
  assert.equal(app.state.patches.length, 1);
});

test("manual bank payout keeps the customer destination private", async () => {
  const app = fixture({ simulate: true });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "Bank", holderName: "Fixture Customer", accountNumber: "123456789012", ifsc: "HDFC0001234" });
  assert.equal((await app.codDestinationStatus(requestId)).destination.accountNumber, "123456789012");
  assert.equal((await app.customerCodDestinationStatus(requestId, returnRequest.userId)).destination, undefined);
  app.state.ready = true;
  await app.recordManualCodPayout(requestId, "pout_fixture456", true);
  assert.equal(app.state.completed[0][2].codPayout.method, "Bank");
  assert.equal(app.state.providerCalls.length, 0);
});

test("manual payout recording refuses a nonlocal database", async () => {
  const app = fixture({ simulate: true, databaseUrl: "https://fixture.test" });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  app.state.ready = true;
  await assert.rejects(app.recordManualCodPayout(requestId, "pout_fixture123", true), /sandbox database/);
  assert.equal(app.state.providerCalls.length, 0);
  assert.equal(app.state.completed.length, 0);
});

test("live manual payout records a processed ID without initiating a payment", async () => {
  const app = fixture({ live: true });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  app.state.ready = true;
  await assert.rejects(app.recordManualCodPayout(requestId, "pout_fixture123", false), /Confirm the payout/);
  const result = await app.recordManualCodPayout(requestId, "pout_fixture123", true);
  assert.equal(result.status, "manual_recorded");
  assert.equal(app.state.row.payout_status, "manual_recorded");
  assert.equal(app.state.providerCalls.length, 0);
});

test("live private payout storage refuses a missing service role key or wrong project", async () => {
  const missingKey = fixture({ live: true });
  delete missingKey.env.SUPABASE_SERVICE_ROLE_KEY;
  await assert.rejects(missingKey.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "UPI", upiId: "fixture@bank" }), /not configured/);
  const wrongProject = fixture({ live: true, databaseUrl: "https://unrelated.supabase.co" });
  await assert.rejects(wrongProject.saveCustomerCodDestination(requestId, returnRequest.userId,
    { method: "UPI", upiId: "fixture@bank" }), /not configured/);
});

test("customer payout submission supplies UTF-8 for the Worker cipher", async () => {
  const app = fixture({ live: true, explicitEncoding: true });
  await app.saveCustomerCodDestination(requestId, returnRequest.userId, { method: "UPI", upiId: "fixture@bank" });
  assert.equal((await app.codDestinationStatus(requestId)).destination.upiId, "fixture@bank");
});
