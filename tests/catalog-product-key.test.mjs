import assert from "node:assert/strict";
import test from "node:test";
import {
  getProductSetting,
  matchesProductKey,
  normalizeProductKey,
} from "../lib/catalog/product-key.ts";

test("product key normalization keeps the existing case and punctuation rules", () => {
  assert.equal(normalizeProductKey(" SKU / AbC-1 "), "skuabc1");
  assert.equal(normalizeProductKey(undefined), "");
  assert.equal(normalizeProductKey("---"), "");
});

test("product identity matching accepts normalized id or SKU and rejects empty keys", () => {
  const product = { id: "Product / 1", sku: "FZ-001" };
  assert.equal(matchesProductKey(product, "product-1"), true);
  assert.equal(matchesProductKey(product, "fz 001"), true);
  assert.equal(matchesProductKey(product, ""), false);
  assert.equal(matchesProductKey(product, "unknown"), false);
});

test("setting lookup prefers exact SKU then exact ID before normalized fallback", () => {
  const settings = {
    "SKU-1": "sku exact",
    "ID-1": "id exact",
    SKU1: "sku normalized",
  };

  assert.equal(getProductSetting(settings, "SKU-1", "ID-1"), "sku exact");
  assert.equal(getProductSetting(settings, "missing", "ID-1"), "id exact");
});

test("normalized fallback preserves the first matching settings entry", () => {
  const settings = {
    "SKU.1": "first match",
    "sku-1": "second match",
  };

  assert.equal(getProductSetting(settings, "SKU 1"), "first match");
  assert.equal(getProductSetting(settings, "not-present"), undefined);
});

test("normalized fallback preserves an undefined value in the first matching entry", () => {
  const settings = { "SKU-1": undefined, SKU1: "normalized value" };
  assert.equal(getProductSetting(settings, "SKU-1"), undefined);
});
