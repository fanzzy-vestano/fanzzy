import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/product-supplier-filter.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const compiledModule = { exports: {} };
new Function("exports", "module", compiled)(compiledModule.exports, compiledModule);
const {
  matchesProductSupplierFilter,
  mergeProductSupplierAssignments,
  productHasVariantsForFilter,
  supplierAssignmentsFromPurchases,
  supplierOptionsForProducts,
} = compiledModule.exports;

test("variant-only matching includes colour variants and legacy size-only products", () => {
  assert.equal(productHasVariantsForFilter({ variants: [{ name: "Rose gold" }] }), true);
  assert.equal(productHasVariantsForFilter({ sizes: ["6", "7"] }), true);
  assert.equal(productHasVariantsForFilter({ sizeStock: { M: 2 } }), true);
  assert.equal(productHasVariantsForFilter({}), false);
});

test("supplier matching ignores case and accidental extra spaces", () => {
  const product = { supplierName: "  Local   Test Counter " };
  assert.equal(matchesProductSupplierFilter(product, "local test counter"), true);
  assert.equal(matchesProductSupplierFilter(product, "Another supplier"), false);
});

test("supplier options are limited to the matching products and deduplicated", () => {
  const options = supplierOptionsForProducts([
    { supplierName: "Local Test Counter" },
    { supplierName: " local   test counter " },
    { supplierName: "Mumbai Bill" },
    {},
  ]);
  assert.deepEqual(options, ["Local Test Counter", "Mumbai Bill"]);
});

test("historical and current purchase entries provide non-destructive supplier fallbacks", () => {
  const assignments = supplierAssignmentsFromPurchases([
    { supplierName: "Older Vendor", productSku: "FZ-OLD", entryAt: "2026-01-01" },
    { supplierName: "Current Vendor", purchaseDate: "2026-02-01", lines: [{ productSku: "FZ-OLD" }, { productSku: "FZ-NEW" }] },
  ]);
  assert.deepEqual(assignments, { "FZ-OLD": "Current Vendor", "FZ-NEW": "Current Vendor" });
});

test("confirmed purchases merge supplier assignments without losing existing products", () => {
  assert.deepEqual(
    mergeProductSupplierAssignments('{"FZ-KEEP":"Existing Vendor"}', "New Vendor", ["FZ-A", "FZ-B"]),
    { "FZ-KEEP": "Existing Vendor", "FZ-A": "New Vendor", "FZ-B": "New Vendor" },
  );
});
