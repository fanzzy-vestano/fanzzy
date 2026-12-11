import assert from "node:assert/strict";
import test from "node:test";
import {
  getProductVariantType,
  getProductSizes,
  getSizeVariant,
  getSizeStock,
  getVariantStock,
  getSelectionStock,
  isProductOutOfStock,
} from "../lib/catalog/product-stock.ts";

test("variant type and size identity follow existing catalog rules", () => {
  assert.equal(getProductVariantType({ stock: 5 }), "normal");
  assert.equal(getProductVariantType({ stock: 5, sizes: ["S"] }), "size");
  assert.equal(getProductVariantType({ stock: 5, sizeStock: { M: 2 } }), "size");
  assert.equal(getProductVariantType({ stock: 5, variants: [{ name: "XL", size: "XL" }] }), "size");
  assert.equal(getProductVariantType({ stock: 5, variantType: "normal", sizes: ["S"] }), "normal");

  assert.deepEqual(
    getProductSizes({ stock: 5, variantType: "size", sizes: ["fallback"], variants: [{ name: "Small", size: "S" }, { name: "M" }] }),
    ["S", "M"],
  );
  assert.deepEqual(getProductSizes({ stock: 5, sizes: ["L", "XL"] }), ["L", "XL"]);
  assert.equal(getSizeVariant({ stock: 5, variantType: "size", variants: [{ name: "Small", size: "S" }] }, "S")?.name, "Small");
  assert.equal(getSizeVariant({ stock: 5, variantType: "normal", variants: [{ name: "S", size: "S" }] }, "S"), undefined);
});

test("dedicated size stock wins and normalized size keys match", () => {
  const product = { stock: 10, variantType: "size", sizeStock: { "Size S": 3.9 }, variants: [{ name: "Small", size: "S", stock: 8 }] };
  assert.equal(getSizeStock(product, " s "), 3);
  assert.equal(getSizeStock({ stock: 10, sizeStock: { M: -2 } }, "Size M"), 0);
  assert.equal(getSizeStock({ stock: 10 }, undefined), 10);
});

test("size and variant fallback rules preserve existing stock values", () => {
  assert.equal(getSizeStock({ stock: 10, variants: [{ name: "Large", size: "L", stock: 4.8 }] }, "Size L"), 4);
  assert.equal(getSizeStock({ stock: 10, variants: [{ name: "Large", size: "L", stock: Number.POSITIVE_INFINITY }] }, "L"), 10);
  assert.equal(getVariantStock({ stock: 10 }, { name: "Blue", stock: 2.7 }), 2);
  assert.equal(getVariantStock({ stock: 10 }, { name: "Blue", stock: -1 }), 0);
  assert.equal(getVariantStock({ stock: 10 }, { name: "Blue", stock: Number.NaN }), 10);
  assert.equal(getVariantStock({ stock: 10 }, null), 10);
  assert.equal(getVariantStock({ stock: 10, variantType: "size", size: "S", sizeStock: { S: 6 }, variants: [{ name: "S", size: "S", stock: 1 }] }, { name: "S", size: "S", stock: 1 }), 6);
});

test("selection and out-of-stock checks retain normal and size semantics", () => {
  assert.equal(getSelectionStock({ stock: 10 }, { name: "Blue", stock: 3 }, undefined), 3);
  assert.equal(getSelectionStock({ stock: 10 }, null, undefined), 10);
  assert.equal(getSelectionStock({ stock: 10, variantType: "size", sizeStock: { S: 2 } }, null, "S"), 2);
  assert.equal(isProductOutOfStock({ stock: 10, variantType: "normal", variants: [{ name: "A", stock: 0 }, { name: "B", stock: 0 }] }), true);
  assert.equal(isProductOutOfStock({ stock: 0, variantType: "normal", variants: [{ name: "A", stock: 1 }] }), false);
  assert.equal(isProductOutOfStock({ stock: 5, variantType: "size", sizes: ["S"], sizeStock: { S: 0 } }), true);
  assert.equal(isProductOutOfStock({ stock: 0, variantType: "size", sizes: [] }), true);
});
