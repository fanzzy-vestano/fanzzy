import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const helperSource = await readFile(new URL("../lib/pos-cash-payment.ts", import.meta.url), "utf8");
const helperExports = {};
new Function("exports", ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText)(helperExports);
const { calculateCashPayment, formatPosCurrency } = helperExports;

test("cash received covers the bill and returns only the excess", () => {
  assert.deepEqual(calculateCashPayment(55, "100"), {
    receivedPaise: 10000, changePaise: 4500, shortfallPaise: 0, canConfirm: true,
  });
  assert.deepEqual(calculateCashPayment(55, "55"), {
    receivedPaise: 5500, changePaise: 0, shortfallPaise: 0, canConfirm: true,
  });
  assert.deepEqual(calculateCashPayment(55, "50"), {
    receivedPaise: 5000, changePaise: 0, shortfallPaise: 500, canConfirm: false,
  });
});

test("cash calculation preserves paise and avoids floating point shortfalls", () => {
  assert.deepEqual(calculateCashPayment(55.55, "100"), {
    receivedPaise: 10000, changePaise: 4445, shortfallPaise: 0, canConfirm: true,
  });
  assert.equal(calculateCashPayment(55.55, "55.55").canConfirm, true);
  assert.equal(calculateCashPayment(0.1 + 0.2, ".30").shortfallPaise, 0);
  assert.equal(calculateCashPayment(0.1 + 0.2, ".30").canConfirm, true);
  assert.equal(calculateCashPayment(55.55, "55.54").shortfallPaise, 1);
  assert.equal(formatPosCurrency(55.55), "₹55.55");
  assert.equal(formatPosCurrency(44.5), "₹44.50");
  assert.equal(formatPosCurrency(100000), "₹1,00,000");
});

test("invalid cash input cannot be confirmed or presented as change", () => {
  for (const received of ["", "   ", "abc", "-1", "NaN", "Infinity", "55.001", "1e2", "1..2", "9007199254740991"]) {
    const payment = calculateCashPayment(55, received);
    assert.equal(payment.canConfirm, false, received);
    assert.equal(payment.receivedPaise, null, received);
    assert.equal(payment.changePaise, null, received);
  }
  for (const total of [NaN, Infinity, -1, Number.MAX_VALUE]) {
    assert.equal(calculateCashPayment(total, "100").canConfirm, false, String(total));
  }
});

test("a fully discounted bill requires an explicit zero instead of an empty field", () => {
  assert.equal(calculateCashPayment(0, "").canConfirm, false);
  assert.deepEqual(calculateCashPayment(0, "0"), {
    receivedPaise: 0, changePaise: 0, shortfallPaise: 0, canConfirm: true,
  });
});

// Exercise the current confirmation panel and the actual completion handler.
// Cash calculation remains independently covered above; this flow records the
// amount confirmed at the counter rather than accepting cash as an argument.
import { posHandlerFixture } from "./helpers/pos-handler-fixture.mjs";

test("Continue to payment opens confirmation without creating a sale", () => {
  const sale = posHandlerFixture(); sale.open();
  assert.equal(sale.state.panel, true);
  assert.deepEqual(sale.state.calls, []);
});

test("cash completion rejects missing confirmation, invalid customers and zero totals", async () => {
  for (const overrides of [
    { paymentPanelOpen: false }, { paymentMethodChosen: false },
    { paymentTotal: 0 }, { requireCustomerName: () => false },
    { requireValidCustomerPhone: () => false },
  ]) {
    const sale = posHandlerFixture({ overrides }); await sale.complete();
    assert.deepEqual(sale.state.calls, []);
    assert.equal(sale.state.sale, null);
  }
});

test("confirmed cash saves the itemized bill once even with simultaneous clicks", async () => {
  let release;
  const sale = posHandlerFixture({ gate: new Promise(resolve => { release = resolve; }) });
  const first = sale.complete(), duplicate = sale.complete();
  assert.equal(sale.state.busy, true); assert.equal(sale.state.calls.length, 1);
  assert.equal(sale.state.saved.length, 0);
  release(); await Promise.all([first, duplicate]);
  assert.equal(sale.state.saved.length, 1); assert.equal(sale.state.error, "");
  assert.equal(sale.state.sale.total, "\u20b955");
  assert.equal(sale.state.sale.paymentStatus, "cod_collected");
  assert.equal(sale.state.sale.items[0].productId, "TEST-RING");
  assert.equal(sale.state.sale.items[0].quantity, 1);
  assert.equal(sale.state.panel, false); assert.equal(sale.state.busy, false);
});

test("cash sale completes and clears its cart with full browser storage", async () => {
  const sale = posHandlerFixture({ fullStorage: true }); await sale.complete();
  assert.equal(sale.state.error, ""); assert.equal(sale.state.saved.length, 1);
  assert.equal(sale.state.sale.paymentStatus, "cod_collected");
  assert.deepEqual(sale.state.cart, {}); assert.equal(sale.state.busy, false);
});

test("cash sale never reports success after a backend failure", async () => {
  const sale = posHandlerFixture({ fullStorage: true, fail: true }); await sale.complete();
  assert.equal(sale.state.sale, null); assert.equal(sale.state.saved.length, 0);
  assert.match(sale.state.error, /Sale could not be saved/); assert.equal(sale.state.busy, false);
});
