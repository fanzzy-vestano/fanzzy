import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const catalog = readFileSync(new URL("../lib/supabase/catalog.ts", import.meta.url), "utf8");
const checkoutMigration = readFileSync(new URL("../supabase/migrations/20261019_transactional_checkout.sql", import.meta.url), "utf8");
const upgradeMigration = readFileSync(new URL("../supabase/migrations/20261208_require_pos_order_items.sql", import.meta.url), "utf8");

test("POS creation requires at least one selected product while preserving valid pending bills", () => {
  assert.match(catalog, /Select at least one product before completing a POS sale/);
  assert.match(catalog, /created\.push\(order\)/);
  assert.match(checkoutMigration, /POS order must include at least one product item/);
  assert.match(checkoutMigration, /Each POS order item needs a product and valid quantity/);
  assert.match(upgradeMigration, /Could not add the POS item guard to transactional checkout/);
});
