import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function worker({ admin = true } = {}) {
  const source = readFileSync(new URL("../worker/site-api.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {}, calls = [];
  const require = name => {
    if (name === "../lib/customer-session-bridge") return { bridgeCustomerSession: async request => request };
    if (name === "../lib/runtime-safety") return { assertLocalTestServerSafety() {}, isLocalTestEnvironment: () => false };
    if (name === "../lib/admin-auth") return { createAdminSessionCookie: () => "unit-admin=verified" };
    const run = async request => {
      calls.push({ name, method: request.method, cookie: request.headers.get("cookie") });
      return Response.json({ route: name });
    };
    if (name === "./razorpay-api") return { default: { fetch: run } };
    return { GET: run, POST: run, PATCH: run, DELETE: run };
  };
  const fetch = async url => {
    assert.equal(url, "https://db.invalid/auth/v1/user");
    return Response.json({ email: admin ? "fanzzy@vestanoretail.com" : "someone@example.test" });
  };
  new Function("exports", "require", "fetch", code)(exports, require, fetch);
  const env = { SUPABASE_URL: "https://db.invalid", SUPABASE_PUBLISHABLE_KEY: "public_fixture", ADMIN_LOGIN_EMAIL: "fanzzy@vestanoretail.com" };
  return { calls, run: (path, authorized = false, method = "POST") => exports.default.fetch(new Request("https://worker.invalid" + path, { method, headers: { origin: "https://fanzzy.in", ...(authorized && { authorization: "Bearer fixture" }) } }), env) };
}

test("public payment availability reaches the read-only route through either API base", async () => {
  for (const path of ["/status", "/razorpay/status"]) {
    const f = worker(); const response = await f.run(path, false, "GET");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).route, "../app/api/razorpay/status/route");
  }
});

test("live customer cancellation reaches the existing authenticated route with CORS", async () => {
  const f = worker(); const response = await f.run("/orders/cancel");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).route, "../app/api/orders/cancel/route");
  assert.equal(response.headers.get("access-control-allow-origin"), "https://fanzzy.in");
});

test("refund routes reject missing and foreign admin identities before invoking any handler", async () => {
  for (const path of ["/admin/cancelled-order-refunds", "/admin/online-refunds"]) {
    for (const authorized of [false, true]) {
      const f = worker({ admin: false });
      assert.equal((await f.run(path, authorized)).status, 401);
      assert.equal(f.calls.length, 0);
    }
  }
});

test("only the Fanzzy admin can reach each existing refund handler", async () => {
  for (const path of ["/admin/cancelled-order-refunds", "/admin/online-refunds"]) {
    const f = worker(); const response = await f.run(path, true);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).route, `../app/api${path}/route`);
    assert.equal(f.calls[0].cookie, "unit-admin=verified");
  }
});
