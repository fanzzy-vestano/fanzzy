import assert from "node:assert/strict";
import test from "node:test";
import { appendMovement, buildInventoryRows, filterInventoryMovements, manualMovement } from "../lib/inventory-ledger.ts";

test("inventory rows isolate variant stock and WAC", () => {
  const rows = buildInventoryRows([
    { sku: "RING", name: "Ring", category: "Rings", stock: 12, variants: [{ name: "Gold", stock: 5 }, { name: "Silver", stock: 7 }] },
  ], { "RING::Gold": { cost: 100, quantity: 5 }, "RING::Silver": { cost: 120, quantity: 7 } }, { "RING::Gold": 5 });
  assert.deepEqual(rows.map((row) => [row.variantName, row.quantity, row.weightedAverageCost, row.status]), [["Gold", 5, 100, "Low stock"], ["Silver", 7, 120, "In stock"]]);
  assert.equal(rows[0].inventoryValue, 500);
  assert.equal(rows[1].inventoryValue, 840);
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
