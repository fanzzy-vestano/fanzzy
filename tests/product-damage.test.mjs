import assert from "node:assert/strict";
import test from "node:test";
import { createDamageSaveTask, validateDamageFields } from "../lib/product-damage.ts";

test("damage rejects fractional, empty, non-finite, negative and zero quantities", () => {
  for (const quantity of ["", " ", "0", "-1", "1.5", "Infinity", "bad", "9007199254740992"]) {
    assert.ok(validateDamageFields(quantity, "Broken").errors.quantity, quantity);
  }
  assert.deepEqual(validateDamageFields("10", " brokern "), { quantity: 10, reason: "brokern", errors: {} });
  assert.ok(validateDamageFields("10", "  ").errors.reason);
});

test("database rejection is visible and retry resumes without repeating the stock adjustment", async () => {
  let stockWrites = 0;
  let historyWrites = 0;
  let failHistory = true;
  const task = createDamageSaveTask([
    { label: "product stock", save: async () => { stockWrites++; return null; } },
    { label: "damage history", save: async () => { historyWrites++; return failHistory ? { message: "Connection lost" } : null; } },
  ]);
  await assert.rejects(task.save(), /Could not save damage history.*Connection lost.*Retry/);
  failHistory = false;
  await task.save();
  assert.equal(stockWrites, 1);
  assert.equal(historyWrites, 2);
  await task.save();
  assert.equal(stockWrites, 1);
  assert.equal(historyWrites, 2);
});

test("simultaneous submissions share the same save and cannot double-deduct stock", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let stockWrites = 0;
  const task = createDamageSaveTask([{ label: "product stock", save: async () => { stockWrites++; await gate; return null; } }]);
  const first = task.save();
  const second = task.save();
  assert.equal(first, second);
  release();
  await Promise.all([first, second]);
  assert.equal(stockWrites, 1);
});

test("thrown network errors stop later writes and allow retry", async () => {
  let fail = true;
  let historyWrites = 0;
  const task = createDamageSaveTask([
    { label: "product stock", save: async () => { if (fail) throw new Error("Offline"); return null; } },
    { label: "damage history", save: async () => { historyWrites++; return null; } },
  ]);
  await assert.rejects(task.save(), /Could not save product stock.*Offline/);
  assert.equal(historyWrites, 0);
  fail = false;
  await task.save();
  assert.equal(historyWrites, 1);
});
