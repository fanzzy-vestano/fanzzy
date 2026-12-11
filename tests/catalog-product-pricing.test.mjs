import assert from "node:assert/strict";
import test from "node:test";
import {
  getDisplayComparePrice,
  getDisplayDiscountPercent,
} from "../lib/catalog/product-pricing.ts";
import { normalizeProductKey } from "../lib/catalog/product-key.ts";

test("product keys normalize case, whitespace, and punctuation consistently", () => {
  assert.equal(normalizeProductKey(" SKU / AbC-1 "), "skuabc1");
  assert.equal(normalizeProductKey(undefined), "");
  assert.equal(normalizeProductKey("---"), "");
});

test("display discount preserves the catalog mapper's established output", () => {
  assert.equal(getDisplayDiscountPercent({ id: "PUB-1", price: 1000 }), 57);
  assert.equal(getDisplayComparePrice({ id: "PUB-1", price: 1000 }), 2324);
  assert.equal(getDisplayDiscountPercent({ sku: "PUB-1", price: 1000 }), 57);
});

test("display discount keeps the existing below-100 and 100-plus ranges", () => {
  const belowThreshold = getDisplayDiscountPercent({ id: "ring-1", price: 99 });
  const atThreshold = getDisplayDiscountPercent({ id: "ring-1", price: 100 });

  assert.ok(belowThreshold >= 68 && belowThreshold <= 76);
  assert.ok(atThreshold >= 51 && atThreshold <= 60);
});

test("compare price rounds to the selected discount for representative prices", () => {
  for (const product of [
    { id: "ring-1", price: 99 },
    { id: "chain-2", price: 100 },
    { sku: "bracelet-3", price: 1299 },
  ]) {
    const comparePrice = getDisplayComparePrice(product);
    const discount = getDisplayDiscountPercent(product);
    assert.ok(comparePrice > product.price);
    assert.equal(
      Math.round(((comparePrice - product.price) / comparePrice) * 100),
      discount,
    );
  }
});

test("invalid or non-positive sale prices keep existing fallback behavior", () => {
  assert.equal(getDisplayDiscountPercent({ id: "ring-1", price: 0 }), 0);
  assert.equal(getDisplayComparePrice({ id: "ring-1", price: 0 }), 0);
  assert.equal(getDisplayDiscountPercent({ id: "ring-1", price: -10 }), 0);
  assert.equal(getDisplayComparePrice({ id: "ring-1", price: -10 }), -10);
  assert.equal(
    getDisplayDiscountPercent({ id: "ring-1", price: Number.NaN }),
    0,
  );
  assert.ok(Number.isNaN(getDisplayComparePrice({ id: "ring-1", price: Number.NaN })));
});
