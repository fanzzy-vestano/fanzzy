import assert from "node:assert/strict";
import test from "node:test";
import {
  imageAdjustmentStyle,
  normalizeImageAdjustments,
} from "../lib/storefront-image-adjustments.ts";

test("image adjustment normalization preserves defaults and finite values", () => {
  assert.deepEqual(normalizeImageAdjustments(null), {
    zoom: 1,
    x: 0,
    y: 0,
    rotate: 0,
  });
  assert.deepEqual(
    normalizeImageAdjustments({ zoom: 1.5, x: 12, y: -8, rotate: 24 }),
    { zoom: 1.5, x: 12, y: -8, rotate: 24 },
  );
});

test("image adjustment normalization clamps bounds and replaces invalid values", () => {
  assert.deepEqual(
    normalizeImageAdjustments({
      zoom: 4,
      x: -90,
      y: 90,
      rotate: -400,
    }),
    { zoom: 2, x: -50, y: 50, rotate: -180 },
  );
  assert.deepEqual(
    normalizeImageAdjustments({
      zoom: Number.NaN,
      x: Number.POSITIVE_INFINITY,
      y: "10",
      rotate: null,
    }),
    { zoom: 1, x: 0, y: 0, rotate: 0 },
  );
});

test("image adjustment style keeps the existing transform formula", () => {
  assert.deepEqual(
    imageAdjustmentStyle({ zoom: 1.5, x: 10, y: -20, rotate: 15 }),
    {
      objectPosition: "50% 50%",
      transform: "translate(5%, -10%) scale(1.5) rotate(15deg)",
    },
  );
});

test("normalization does not mutate the supplied adjustment object", () => {
  const input = { zoom: 1.4, x: 7, y: -3, rotate: 5 };
  const before = { ...input };
  normalizeImageAdjustments(input);
  imageAdjustmentStyle(input);
  assert.deepEqual(input, before);
});
