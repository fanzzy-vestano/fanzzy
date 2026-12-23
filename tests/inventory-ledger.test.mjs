import assert from "node:assert/strict";
import test from "node:test";
import { appendMovement, buildInventoryRows, filterInventoryMovements, inventoryProductBuckets, manualMovement, planInventoryAdjustment } from "../lib/inventory-ledger.ts";

test("inventory rows isolate variant stock and WAC", () => {
  const rows = buildInventoryRows([
    { sku: "RING", name: "Ring", category: "Rings", stock: 12, variants: [{ name: "Gold", stock: 5 }, { name: "Silver", stock: 7 }] },
  ], { "RING::Gold": { cost: 100, quantity: 5 }, "RING::Silver": { cost: 120, quantity: 7 } }, { "RING::Gold": 5 });
  assert.deepEqual(rows.map((row) => [row.variantName, row.quantity, row.weightedAverageCost, row.status]), [["Gold", 5, 100, "Low stock"], ["Silver", 7, 120, "In stock"]]);
  assert.equal(rows[0].inventoryValue, 500);
  assert.equal(rows[1].inventoryValue, 840);
});

test("size corrections update the size balance used by the storefront and the product total", () => {
  const product = { sku: "RING", name: "Ring", category: "Rings", stock: 8 };
  const variants = { RING: [{ name: "Small", size: "4", stock: 3 }, { name: "Large", size: "6", stock: 5 }] };
  const sizeStock = { RING: { "4": 2, "6": 5 } };
  const types = { RING: "size" };
  const before = buildInventoryRows([inventoryProductBuckets(product, variants, sizeStock, types)], {});
  assert.equal(before[0].quantity, 2);

  const change = planInventoryAdjustment({ product, variantName: "4", delta: 2, variants, sizeStock, variantTypes: types });
  assert.equal(change.variants.RING[0].stock, 4);
  assert.equal(change.sizeStock.RING["4"], 4);
  assert.equal(change.stock, 9);
  assert.equal(buildInventoryRows([inventoryProductBuckets({ ...product, stock: change.stock }, change.variants, change.sizeStock, types)], {})[0].quantity, 4);
  assert.equal(sizeStock.RING["4"], 2);
});

test("normal variant corrections update the selected bucket and reject a missing one", () => {
  const product = { sku: "RING", name: "Ring", category: "Rings", stock: 10 };
  const variants = { "ring": [{ name: "Gold", stock: 3 }, { name: "Silver", stock: 7 }] };
  const change = planInventoryAdjustment({ product, variantName: "Gold", delta: -1, variants, sizeStock: {}, variantTypes: { RING: "normal" } });
  assert.deepEqual(change.variants.ring.map((variant) => variant.stock), [2, 7]);
  assert.equal(change.stock, 9);
  assert.equal(buildInventoryRows([inventoryProductBuckets(product, change.variants, {}, { RING: "normal" })], {})[0].quantity, 2);
  assert.throws(() => planInventoryAdjustment({ product, variantName: "Missing", delta: 1, variants, sizeStock: {}, variantTypes: {} }), /no longer exists/);
});

test("a product with only size balances remains adjustable without inventing a variant", () => {
  const product = { sku: "SIZE-ONLY", name: "Bangle", category: "Bangles", stock: 5 };
  const sizes = { "sizeonly": { "Size 4": 2, "6": 3 } };
  const rows = buildInventoryRows([inventoryProductBuckets(product, {}, sizes, { "SIZE-ONLY": "size" })], {});
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.variantName, row.quantity])), { "6": 3, "Size 4": 2 });
  const change = planInventoryAdjustment({ product, variantName: "Size 4", delta: 1, variants: {}, sizeStock: sizes, variantTypes: { "SIZE-ONLY": "size" } });
  assert.equal(change.variantChanged, false);
  assert.equal(change.sizeStockChanged, true);
  assert.equal(change.sizeStock.sizeonly["Size 4"], 3);
  assert.equal(change.stock, 6);
});

test("a new variant with no recorded stock can receive a manual opening balance", () => {
  const product = { sku: "NEW", name: "New bangle", category: "Bangles", stock: 0 };
  const variants = { NEW: [{ name: "Gold" }, { name: "Silver", stock: 0 }] };
  const rows = buildInventoryRows([inventoryProductBuckets(product, variants, {}, { NEW: "normal" })], {});
  assert.equal(rows[0].quantity, 0);
  const change = planInventoryAdjustment({ product, variantName: "Gold", delta: 3, variants, sizeStock: {}, variantTypes: { NEW: "normal" } });
  assert.equal(change.variants.NEW[0].stock, 3);
  assert.equal(change.stock, 3);
});

test("unnamed choices keep distinct Option 1 and Option 2 stock buckets", () => {
  const product = { sku: "CHOICES", name: "Chain", category: "Chains", stock: 3 };
  const variants = { CHOICES: [{ name: "", stock: 1 }, { name: "", stock: 2 }] };
  const rows = buildInventoryRows([inventoryProductBuckets(product, variants, {}, { CHOICES: "normal" })], {});
  assert.deepEqual(rows.map((row) => [row.variantName, row.quantity]), [["Option 1", 1], ["Option 2", 2]]);
  const change = planInventoryAdjustment({ product, variantName: "Option 2", delta: 1, variants, sizeStock: {}, variantTypes: { CHOICES: "normal" } });
  assert.deepEqual(change.variants.CHOICES.map((variant) => variant.stock), [1, 3]);
  assert.equal(change.stock, 4);
});

test("manual adjustments need a non-zero quantity and produce an auditable delta", () => {
  const movement = manualMovement({ transactionId: "ADJ-1", productSku: "RING", productName: "Ring", movementType: "Manual Adjustment", previousStock: 5, occurredAt: "2026-11-17T00:00:00.000Z", user: "Admin", remarks: "Counted", delta: -2 });
  assert.equal(movement.quantityOut, 2);
  assert.equal(movement.updatedStock, 3);
  assert.throws(() => manualMovement({ ...movement, delta: -6 }), /negative/);
});

test("a retried inventory event does not duplicate the ledger", () => {
  const movement = manualMovement({ transactionId: "ADJ-1", productSku: "RING", productName: "Ring", movementType: "Manual Adjustment", previousStock: 5, occurredAt: "2026-11-17T00:00:00.000Z", user: "Admin", delta: 1 });
  assert.equal(appendMovement(appendMovement([], movement), movement).length, 1);
});

test("ledger history filters by text, movement type, and inclusive dates", () => {
  const movements = [
    manualMovement({ transactionId: "ADJ-ONE", productSku: "RING", productName: "Gold Ring", movementType: "Manual Adjustment", previousStock: 5, occurredAt: "2026-12-01T09:00:00.000Z", user: "Admin", remarks: "Counted", delta: 1 }),
    manualMovement({ transactionId: "ADJ-TWO", productSku: "CHAIN", productName: "Silver Chain", movementType: "Damaged Stock", previousStock: 5, occurredAt: "2026-12-18T09:00:00.000Z", user: "Admin", remarks: "Damaged clasp", delta: -1 }),
  ];

  assert.deepEqual(filterInventoryMovements(movements, { search: "clasp" }).map((item) => item.transactionId), ["ADJ-TWO"]);
  assert.deepEqual(filterInventoryMovements(movements, { movementType: "Manual Adjustment", from: "2026-12-01", to: "2026-12-01" }).map((item) => item.transactionId), ["ADJ-ONE"]);
});
