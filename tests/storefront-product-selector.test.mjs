import assert from "node:assert/strict";
import test from "node:test";
import { selectStorefrontProducts } from "../lib/catalog/storefront-product-selector.ts";

const products = [
  { id: "a", name: "Amber Ring", category: "Rings", vendorName: "Mira", section: "normal", stock: 4, price: 20 },
  { id: "b", name: "Blue Ring", category: "Rings · LX", vendorName: "Nila", section: "luxury", stock: 8, price: 30 },
  { id: "c", name: "Gold Chain", category: "Chains", vendorName: "Mira", section: "normal", stock: 4, price: 20 },
  { id: "d", name: "Ruby Ring", category: "Rings", vendorName: "Asha", section: "normal", stock: 1, price: 10 },
];

const select = (overrides = {}) =>
  selectStorefrontProducts({
    products,
    search: "",
    sort: "price-low",
    categoryMatches: () => true,
    getCustomerPrice: (product) => product.price,
    ...overrides,
  });

const ids = (items) => items.map((product) => product.id);

test("category and section predicates filter normal, luxury, and all-piece results", () => {
  const selected = (category, section) =>
    select({
      categoryMatches: (product) =>
        category === "All pieces"
          ? section === "all" || product.section === section
          : category === "Luxury"
            ? product.section === "luxury"
            : product.category === category &&
              (section === "all" || product.section === section),
      sort: "featured",
    });

  assert.deepEqual(ids(selected("Rings", "normal")), ["a", "d"]);
  assert.deepEqual(ids(selected("Luxury", "all")), ["b"]);
  assert.deepEqual(ids(selected("All pieces", "luxury")), ["b"]);
  assert.deepEqual(ids(selected("All pieces", "all")), ["a", "b", "c", "d"]);
});

test("search trims and ignores case across product name, category, and vendor", () => {
  assert.deepEqual(ids(select({ search: "  AMBER  " })), ["a"]);
  assert.deepEqual(ids(select({ search: "  lx " })), ["b"]);
  assert.deepEqual(ids(select({ search: "  asha " })), ["d"]);
  assert.deepEqual(ids(select({ search: "missing" })), []);
});

test("sort modes preserve storefront ordering rules and stable ties", () => {
  assert.deepEqual(ids(select({ sort: "price-low" })), ["d", "a", "c", "b"]);
  assert.deepEqual(ids(select({ sort: "price-high" })), ["b", "a", "c", "d"]);
  assert.deepEqual(ids(select({ sort: "name" })), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(select({ sort: "stock" })), ["b", "a", "c", "d"]);
  assert.deepEqual(ids(select({ sort: "featured" })), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(select({ sort: "unknown-sort" })), ["d", "a", "c", "b"]);
});

test("customer pricing is injected and controls price sorting", () => {
  const customerPrices = { a: 40, b: 10, c: 30, d: 20 };
  assert.deepEqual(
    ids(select({ getCustomerPrice: (product) => customerPrices[product.id], sort: "price-low" })),
    ["b", "d", "c", "a"],
  );
});

test("empty results and empty search are supported without mutating input", () => {
  const original = structuredClone(products);
  assert.deepEqual(select({ products: [] }), []);
  assert.deepEqual(ids(select()), ["d", "a", "c", "b"]);
  assert.deepEqual(products, original);
});
