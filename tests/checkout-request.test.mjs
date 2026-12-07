import { test } from "node:test";
import assert from "node:assert/strict";
import { compileBrowserModule } from "./helpers/browser-storage-fixture.mjs";
import { readFileSync } from "node:fs";
import ts from "typescript";

const exports = {};
new Function("exports", compileBrowserModule("lib/checkout-request.ts"))(exports);
const { checkoutRequest } = exports;

test("checkout preserves successful and rejected API responses", async () => {
  for (const status of [200, 401, 409, 503]) {
    const response = await checkoutRequest(async () => Response.json({ status }, { status }));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { status });
  }
});

test("checkout aborts a stalled connection without retrying the order", async () => {
  let signal;
  let calls = 0;
  await assert.rejects(checkoutRequest(async value => {
    signal = value;
    calls++;
    return new Promise(() => {});
  }, 10), /Check My orders/);
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
});

test("checkout also times out when headers arrive but the body stalls", async () => {
  await assert.rejects(checkoutRequest(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"saved":')); },
  })), 10), /too long/);
});

test("a failed request does not prevent the next attempt", async () => {
  await assert.rejects(checkoutRequest(async () => { throw new Error("Offline"); }), /Offline/);
  assert.equal((await checkoutRequest(async () => Response.json({ ready: true }))).status, 200);
});

// Exercise the actual storefront script loader with a stalled script tag.
function checkoutLoader(window, document) {
  const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const start = source.indexOf("const loadRazorpayCheckout =");
  const end = source.indexOf("const razorpayApiBaseUrl", start);
  const code = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function("window", "document", "setTimeout", "clearTimeout", code + "\nreturn loadRazorpayCheckout;")(
    window, document, callback => setTimeout(callback, 5), clearTimeout,
  );
}

test("a stalled Razorpay script times out, is removed, and can be retried", async () => {
  const tags = [];
  let removed = 0;
  const load = checkoutLoader({}, {
    createElement: () => ({ remove() { removed++; } }),
    body: { appendChild(script) { tags.push(script); } },
  });
  await assert.rejects(load(), /Secure payment could not load/);
  await assert.rejects(load(), /Secure payment could not load/);
  assert.equal(tags.length, 2);
  assert.equal(removed, 2);
  assert.equal(tags[0].onload, null);
});

test("an already loaded Razorpay checkout opens without another script request", async () => {
  class Razorpay {}
  const load = checkoutLoader({ Razorpay }, {
    createElement() { throw new Error("Must reuse existing checkout"); },
  });
  assert.equal(await load(), Razorpay);
});
