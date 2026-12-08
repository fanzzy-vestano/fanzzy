import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const catalog = readFileSync(new URL("../lib/supabase/catalog.ts", import.meta.url), "utf8");
const checkoutMigration = readFileSync(new URL("../supabase/migrations/20261019_transactional_checkout.sql", import.meta.url), "utf8");
const upgradeMigration = readFileSync(new URL("../supabase/migrations/20261208_block_legacy_pos_order_creation.sql", import.meta.url), "utf8");

test("legacy generic order saving cannot create a POS sale", () => {
  assert.match(catalog, /New POS sales must be confirmed through protected checkout/);
  assert.doesNotMatch(catalog, /created\.push\(order\)/);
  assert.match(checkoutMigration, /POS sales must use the protected checkout/);
  assert.doesNotMatch(checkoutMigration, /orders:=orders\|\|jsonb_build_array\(entry\)/);
  assert.match(upgradeMigration, /pg_get_functiondef\('public\.fanzzy_checkout\(text,text,text,jsonb\)'::regprocedure\)/);
  assert.match(upgradeMigration, /Could not secure legacy POS order creation/);
});
