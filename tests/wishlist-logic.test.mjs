import assert from "node:assert/strict";
import test from "node:test";
import { hasWishlistId, toggleWishlistId } from "../lib/wishlist-logic.ts";

test("wishlist membership is exact and accepts the existing string identity", () => {
  assert.equal(hasWishlistId(["product-a", ""], "product-a"), true);
  assert.equal(hasWishlistId(["product-a"], "Product-A"), false);
  assert.equal(hasWishlistId(["product-a"], ""), false);
  assert.equal(hasWishlistId([""], ""), true);
  assert.deepEqual(toggleWishlistId(["product-a"], "Product-A"), [
    "product-a",
    "Product-A",
  ]);
  assert.deepEqual(toggleWishlistId([], ""), [""]);
  assert.deepEqual(toggleWishlistId([""], ""), []);
});

test("toggling adds at the end and preserves existing order without mutation", () => {
  const current = ["product-a", "product-b"];
  assert.deepEqual(toggleWishlistId(current, "product-c"), [
    "product-a",
    "product-b",
    "product-c",
  ]);
  assert.deepEqual(current, ["product-a", "product-b"]);
});

test("toggling an existing identity removes every matching entry", () => {
  const current = ["product-a", "product-b", "product-a"];
  assert.deepEqual(toggleWishlistId(current, "product-a"), ["product-b"]);
  assert.deepEqual(current, ["product-a", "product-b", "product-a"]);
});
