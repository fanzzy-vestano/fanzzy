import assert from "node:assert/strict";
import test from "node:test";
import { matchesAdminOrderSearch } from "../lib/admin-order-search.ts";

const order = Object.freeze({
  id: "#FZ-LOCAL-TEST-002", invoiceNumber: "INV-002", customerName: "LOCAL TEST Asha",
  phone: "+91 90000 00002", email: "asha@example.test", userId: "customer-asha",
  items: Object.freeze([
    Object.freeze({ productName: "Local Test Necklace", productId: "LOCAL-NECKLACE", variantName: "Rose Gold", size: "M" }),
    Object.freeze({ name: "Local Test Ring", sku: "LOCAL-RING" }),
  ]),
});

test("orders are searchable by bill, customer identity and formatted or compact phone", () => {
  for (const query of ["test-002", "inv-002", " ASHA ", "asha@example.test", "customer-asha", "+91 90000 00002", "9000000002"]) {
    assert.equal(matchesAdminOrderSearch(order, query), true, query);
  }
});

test("product names, SKUs, variants and words across customer and product fields match", () => {
  for (const query of ["necklace", "local-ring", "rose gold", "Asha necklace", "INV-002 gold"]) {
    assert.equal(matchesAdminOrderSearch(order, query), true, query);
  }
  assert.equal(matchesAdminOrderSearch(order, "asha bangle"), false);
  assert.equal(matchesAdminOrderSearch(order, "yee"), false);
});

test("clearing the search restores all orders and incomplete legacy records are safe", () => {
  assert.equal(matchesAdminOrderSearch(order, "   "), true);
  assert.equal(matchesAdminOrderSearch({}, "asha"), false);
  assert.equal(matchesAdminOrderSearch({ items: [null, "old item", {}] }, "asha"), false);
  assert.equal(matchesAdminOrderSearch({ customerName: "Asha", items: null }, "asha"), true);
});
