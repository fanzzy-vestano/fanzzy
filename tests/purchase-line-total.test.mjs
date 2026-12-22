import assert from "node:assert/strict";
import test from "node:test";
import { baseQuantity, purchaseLineTotal, quantityFromPurchaseLineTotal } from "../lib/purchase-entry.ts";

const line = { id: "line", productSku: "RING", productName: "Ring", quantity: 1, unit: "Pieces", unitPrice: 100, freeQuantity: 0, piecesPerUnit: 1, gstRate: 0, discountPercent: 0, receivedQuantity: 0, recoverableGst: true };
const purchase = { lines: [line], totalDiscount: 0 };

test("total entry derives quantity and quantity entry derives total", () => {
  assert.deepEqual(quantityFromPurchaseLineTotal(purchase, 0, 500), { quantity: 5, error: "" });
  assert.equal(purchaseLineTotal({ ...purchase, lines: [{ ...line, quantity: 3 }] }, 0), 300);
});

test("reverse total includes GST and both line discount modes", () => {
  for (const [patch, target] of [[{ gstRate: 18 }, 354], [{ gstRate: 18, discountPercent: 10 }, 318.6], [{ gstRate: 18, discountAmount: 20 }, 330.4]]) {
    const document = { ...purchase, lines: [{ ...line, ...patch }] };
    assert.equal(quantityFromPurchaseLineTotal(document, 0, target).quantity, 3);
    assert.equal(purchaseLineTotal({ ...document, lines: [{ ...document.lines[0], quantity: 3 }] }, 0), target);
  }
});

test("split invoice discount is recalculated as inferred quantity changes", () => {
  const document = { ...purchase, totalDiscount: 50, splitTotalDiscount: true, lines: [{ ...line, gstRate: 18 }, { ...line, id: "other", unitPrice: 500, gstRate: 3 }] };
  assert.equal(quantityFromPurchaseLineTotal(document, 0, 331.88).quantity, 3);
  const percent = { ...document, totalDiscount: 0, totalDiscountMode: "percent", totalDiscountPercent: 10 };
  assert.equal(quantityFromPurchaseLineTotal(percent, 0, 318.6).quantity, 3);
});

test("free quantities and packing affect stock but are not charged", () => {
  const document = { ...purchase, lines: [{ ...line, freeQuantity: 2, piecesPerUnit: 10 }] };
  const before = JSON.stringify(document);
  const result = quantityFromPurchaseLineTotal(document, 0, 500);
  assert.equal(result.quantity, 5);
  assert.equal(baseQuantity({ ...document.lines[0], quantity: result.quantity }), 70);
  assert.equal(JSON.stringify(document), before);
});

test("unmatched totals never round stock silently", () => {
  const result = quantityFromPurchaseLineTotal({ ...purchase, lines: [{ ...line, unitPrice: 10 }] }, 0, 31);
  assert.equal(result.quantity, null);
  assert.match(result.error, /30\.00.*3 whole units/);
});

test("missing price, invalid totals and fully discounted lines cannot infer quantity", () => {
  assert.equal(quantityFromPurchaseLineTotal({ ...purchase, lines: [{ ...line, unitPrice: 0 }] }, 0, 100).quantity, null);
  for (const total of [0, -1, NaN, Infinity, 1e308]) assert.equal(quantityFromPurchaseLineTotal(purchase, 0, total).quantity, null);
  assert.equal(quantityFromPurchaseLineTotal({ ...purchase, lines: [{ ...line, discountPercent: 100 }] }, 0, 100).quantity, null);
  assert.equal(quantityFromPurchaseLineTotal({ ...purchase, splitTotalDiscount: true, totalDiscountMode: "percent", totalDiscountPercent: 100 }, 0, 100).quantity, null);
});
