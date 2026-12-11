import assert from "node:assert/strict";
import test from "node:test";
import { getCategoryImageFallback } from "../lib/catalog/category-image-fallback.ts";

const ankletImage =
  "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85";
const earringImage =
  "https://images.unsplash.com/photo-1635767798638-3e25273a8236?auto=format&fit=crop&w=900&q=85";
const necklaceImage =
  "https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=900&q=85";
const ringImage =
  "https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=85";

test("known category names keep their current fallback image", () => {
  assert.equal(getCategoryImageFallback("anklet", 9), ankletImage);
  assert.equal(getCategoryImageFallback("  EARRINGS ", 0), earringImage);
  assert.equal(getCategoryImageFallback("Necklaces", 2), necklaceImage);
  assert.equal(getCategoryImageFallback("RINGS", 1), ringImage);
});

test("unknown categories preserve the existing four-index fallback cycle", () => {
  assert.equal(getCategoryImageFallback("other", 0), ankletImage);
  assert.equal(getCategoryImageFallback("other", 3), ankletImage);
  assert.equal(getCategoryImageFallback("other", 4), ankletImage);
  assert.equal(getCategoryImageFallback("other", 8), ankletImage);
  assert.equal(getCategoryImageFallback("other", 12), ankletImage);
});
