import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCartQuantityDelta,
  buildCartItemKey,
  isCartQuantityAtStockLimit,
  mergeGuestAccountCart,
  shouldRemoveCartLineMetadata,
} from "../lib/cart-logic.ts";

test("cart item keys preserve product, variant, and size identity rules", () => {
  assert.equal(buildCartItemKey("ring-1", null, null), "ring-1");
  assert.equal(
    buildCartItemKey("ring-1", { name: "Blue", image: "blue.webp" }, "S"),
    "ring-1::Blue::S",
  );
  assert.equal(
    buildCartItemKey("ring-1", { name: "", image: "blue.webp" }, null),
    "ring-1::blue.webp",
  );
  assert.equal(buildCartItemKey("ring-1", { name: "", image: "" }, ""), "ring-1");
});

test("guest quantities add to account quantities while account variants and sizes win", () => {
  const guestCart = { shared: 2, guestOnly: 1 };
  const accountCart = { shared: 3, accountOnly: 4 };
  const guestVariants = { shared: { name: "Guest" }, guestOnly: { name: "Guest only" } };
  const accountVariants = { shared: { name: "Account" }, accountOnly: { name: "Account only" } };
  const guestSizes = { shared: "S", guestOnly: "M" };
  const accountSizes = { shared: "L", accountOnly: "XL" };

  const merged = mergeGuestAccountCart({
    guestCart,
    accountCart,
    guestVariants,
    accountVariants,
    guestSizes,
    accountSizes,
  });

  assert.deepEqual(merged.cart, { shared: 5, guestOnly: 1, accountOnly: 4 });
  assert.deepEqual(merged.variants, {
    shared: { name: "Account" },
    guestOnly: { name: "Guest only" },
    accountOnly: { name: "Account only" },
  });
  assert.deepEqual(merged.sizes, { shared: "L", guestOnly: "M", accountOnly: "XL" });
  assert.deepEqual(guestCart, { shared: 2, guestOnly: 1 });
  assert.deepEqual(accountCart, { shared: 3, accountOnly: 4 });
});

test("quantity changes clamp at zero, delete empty lines, and preserve input", () => {
  const cart = { ring: 1, bracelet: 2 };
  assert.deepEqual(applyCartQuantityDelta(cart, "ring", 1), { ring: 2, bracelet: 2 });
  assert.deepEqual(applyCartQuantityDelta(cart, "ring", -1), { bracelet: 2 });
  assert.deepEqual(applyCartQuantityDelta(cart, "ring", -5), { bracelet: 2 });
  assert.deepEqual(cart, { ring: 1, bracelet: 2 });
});

test("stock boundary and metadata cleanup match current cart handler rules", () => {
  assert.equal(isCartQuantityAtStockLimit(2, 2), true);
  assert.equal(isCartQuantityAtStockLimit(1, 2), false);
  assert.equal(isCartQuantityAtStockLimit(0, 0), true);
  assert.equal(shouldRemoveCartLineMetadata(1, -1), true);
  assert.equal(shouldRemoveCartLineMetadata(1, 0), false);
  assert.equal(shouldRemoveCartLineMetadata(0, 0), true);
});
