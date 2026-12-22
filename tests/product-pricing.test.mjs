import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../lib/product-pricing.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const loadedModule = { exports: {} };
new Function("exports", "module", compiled)(loadedModule.exports, loadedModule);
const { calculateAutomaticSellingPrice, parseProductPricingRules, productPriceMode } = loadedModule.exports;

test("automatic pricing rounds up the GST-inclusive, marked-up weighted cost", () => {
  assert.equal(calculateAutomaticSellingPrice(100, { gstRate: 3, markup: 50, priceMode: "automatic" }), 155);
});

test("legacy pricing records default to manual so their retail prices are not overwritten", () => {
  const rules = parseProductPricingRules(JSON.stringify({
    LEGACY: { gstRate: 3, markup: 50 },
    AUTO: { gstRate: 3, markup: 50, priceMode: "automatic" },
  }));
  assert.equal(productPriceMode(rules.LEGACY), "manual");
  assert.equal(productPriceMode(rules.AUTO), "automatic");
});
