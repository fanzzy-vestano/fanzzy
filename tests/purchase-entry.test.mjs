import assert from "node:assert/strict";
import test from "node:test";
import { baseQuantity, cancelPurchase, normalizePurchaseLineUnit, purchaseInvoiceDiscount, purchaseLineAmounts, purchaseTotals, receivePurchase } from "../lib/purchase-entry.ts";

const purchase = {
  id: "PUR-2026-00000001", supplierName: "Kerala Gold", supplierInvoiceNumber: "INV-1",
  purchaseDate: "2026-11-17", supplierState: "Kerala", companyState: "Kerala", additionalCharges: 20, roundOff: 0,
  status: "Confirmed", createdAt: "2026-11-17T00:00:00.000Z", payments: [], receipts: [],
  lines: [
    { id: "ring", productSku: "RING", productName: "Ring", unit: "Box", quantity: 2, freeQuantity: 1, piecesPerUnit: 10, unitPrice: 100, gstRate: 18, discountPercent: 10, recoverableGst: true, receivedQuantity: 0 },
    { id: "chain", productSku: "CHAIN", productName: "Chain", variantName: "Gold", unit: "Pieces", quantity: 1, freeQuantity: 0, piecesPerUnit: 1, unitPrice: 500, gstRate: 3, discountPercent: 0, recoverableGst: false, receivedQuantity: 0 },
  ],
};

test("a discount entered before product prices applies once prices are added", () => {
  const draft = { ...purchase, additionalCharges: 0, lines: [{ ...purchase.lines[1], unitPrice: 0, gstRate: 0 }], totalDiscount: 10, totalDiscountMode: "amount" };
  assert.equal(purchaseInvoiceDiscount(draft), 0);
  assert.equal(purchaseTotals(draft).grandTotal, 0);
  const priced = { ...draft, lines: [{ ...draft.lines[0], unitPrice: 100 }] };
  assert.equal(purchaseInvoiceDiscount(priced), 10);
  assert.equal(purchaseTotals(priced).grandTotal, 90);
  const excess = { ...priced, totalDiscount: 150 };
  assert.equal(purchaseInvoiceDiscount(excess), 100);
  assert.equal(purchaseTotals(excess).grandTotal, 0);
});

test("switching packed units to Pieces resets stock conversion without changing billing", () => {
  const packed = { ...purchase.lines[0], unit: "Boxes" };
  assert.equal(baseQuantity(packed), 30);
  const pieces = normalizePurchaseLineUnit({ ...packed, unit: "Pieces" });
  assert.equal(pieces.piecesPerUnit, 1);
  assert.equal(baseQuantity(pieces), 3);
  assert.deepEqual(purchaseLineAmounts(pieces), purchaseLineAmounts(packed));
  assert.equal(normalizePurchaseLineUnit({ ...pieces, piecesPerUnit: 10 }).piecesPerUnit, 1);
  assert.equal(packed.piecesPerUnit, 10);
});

test("Pairs use two pieces per unit including free pairs without changing billing", () => {
  const packed = { ...purchase.lines[0], unit: "Boxes", quantity: 3, freeQuantity: 1 };
  const pairs = normalizePurchaseLineUnit({ ...packed, unit: "Pairs" });
  assert.equal(pairs.piecesPerUnit, 2);
  assert.equal(baseQuantity(pairs), 8);
  assert.deepEqual(purchaseLineAmounts(pairs), purchaseLineAmounts(packed));
  assert.equal(normalizePurchaseLineUnit({ ...pairs, piecesPerUnit: 10 }).piecesPerUnit, 2);
  assert.equal(normalizePurchaseLineUnit({ ...pairs, unit: "Pieces" }).piecesPerUnit, 1);
  assert.equal(packed.piecesPerUnit, 10);
});

test("Sets and Boxes keep their editable pack sizes", () => {
  for (const unit of ["Sets", "Boxes"]) {
    const line = normalizePurchaseLineUnit({ ...purchase.lines[0], unit, piecesPerUnit: 10 });
    assert.equal(line.piecesPerUnit, 10);
    assert.equal(baseQuantity(line), 30);
  }
});

test("purchase totals separate CGST and SGST and retain partial payment", () => {
  const totals = purchaseTotals({ ...purchase, payments: [{ id: "p1", amount: 100, method: "UPI", paidAt: "2026-11-17" }] });
  assert.equal(totals.subtotal, 700);
  assert.equal(totals.discount, 20);
  assert.equal(totals.cgst, 23.7);
  assert.equal(totals.sgst, 23.7);
  assert.equal(totals.igst, 0);
  assert.equal(totals.paymentStatus, "Partial");
});

test("purchase-level discount is applied once across multiple product lines", () => {
  const totals = purchaseTotals({ ...purchase, totalDiscount: 50 });
  assert.equal(totals.discount, 70);
  assert.equal(totals.taxableAmount, 650);
  assert.equal(totals.grandTotal, 693.91);
});

test("purchase-level percentage discount is mutually exclusive with the amount", () => {
  const totals = purchaseTotals({ ...purchase, totalDiscount: 50, totalDiscountPercent: 10 });
  assert.equal(totals.discount, 88);
  assert.equal(totals.taxableAmount, 632);
});

test("receipt is idempotent, supports partial receipt and excludes recoverable GST from WAC", () => {
  const first = receivePurchase(purchase, { id: "receipt-one", receivedAt: "2026-11-17T10:00:00.000Z", quantities: { ring: 10, chain: 1 } }, {});
  assert.equal(first.purchase.status, "Partially Received");
  assert.equal(first.purchase.lines[0].receivedQuantity, 10);
  assert.equal(first.costs["RING::"].cost, 6.65);
  assert.equal(first.costs["CHAIN::Gold"].cost, 515.65);
  const retried = receivePurchase(first.purchase, { id: "receipt-one", receivedAt: "2026-11-17T10:00:00.000Z", quantities: { ring: 10 } }, first.costs);
  assert.equal(retried.applied, false);
  assert.equal(retried.purchase.lines[0].receivedQuantity, 10);
  const second = receivePurchase(first.purchase, { id: "receipt-two", receivedAt: "2026-11-18T10:00:00.000Z", quantities: { ring: 20 } }, first.costs);
  assert.equal(second.purchase.status, "Received");
});

test("cancelling a received purchase describes the exact stock reversal", () => {
  const received = receivePurchase(purchase, { id: "all", receivedAt: "2026-11-17T10:00:00.000Z", quantities: { ring: 30, chain: 1 } }, {}).purchase;
  const cancelled = cancelPurchase(received);
  assert.equal(cancelled.purchase.status, "Cancelled");
  assert.deepEqual(cancelled.reversal, { "RING::": 30, "CHAIN::Gold": 1 });
});
