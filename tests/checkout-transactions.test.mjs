import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runTransactionTests } from "./checkout-transactions.integration.mjs";
import { runOnlineOfferTransactionTests } from "./online-offers-transactions.integration.mjs";

const require = createRequire(import.meta.url);
const { PGlite } = require("@electric-sql/pglite");
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const checkoutSql = read("supabase/migrations/20261019_transactional_checkout.sql");
const correctionSql = read("supabase/migrations/20261207_inventory_variant_identity.sql");

async function fixture({ legacy = false } = {}) {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create function auth.jwt() returns jsonb language sql as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;");
  await db.exec(read("supabase/schema.sql").split("insert into public.products")[0]);
  await db.exec(read("supabase/migrations/20260822_vendor_marketplace.sql").replace("create extension if not exists pgcrypto;", ""));
  await db.exec("grant usage on schema public to anon,authenticated; grant select,insert,update,delete on products,store_settings to anon,authenticated;");
  await db.exec(legacy ? checkoutSql.replace("(pv->vi)-'stock'", "pv->vi-'stock'") : checkoutSql);
  await db.exec(read("supabase/migrations/20261028_online_sales_promotions.sql"));
  const query = async (sql, values) => {
    const result = values?.length ? await db.query(sql, values) : (await db.exec(sql)).at(-1);
    return { ...result, rows: result?.rows || [], rowCount: Math.max(result?.affectedRows || 0, result?.rows?.length || 0) };
  };
  return { db, pool: { query, connect: async () => ({ query, release() {} }) } };
}

test("checkout transactions preserve stock, ownership, idempotency, cancellations and captured payments", async () => {
  const { db, pool } = await fixture();
  try { await runTransactionTests(pool); }
  finally { await db.close(); }
});

test("online promotion claims remain atomic across overlapping orders", async () => {
  const { db, pool } = await fixture();
  try { await runOnlineOfferTransactionTests(pool); }
  finally { await db.close(); }
});

test("POS captures and missing-bill review preserve inventory across replay and existing POS RPCs", async () => {
  const { db, pool } = await fixture();
  try {
    await db.exec(read("supabase/migrations/20261207_pos_checkout_compatibility.sql"));
    await pool.query("insert into products(sku,name,price,stock,status) values ('POS-RING','Fixture ring',99,5,'Published')");
    const rpc = async (action, id, data) => (await pool.query("select public.fanzzy_checkout($1,$2,'',$3::jsonb) value", [action, id, JSON.stringify(data)])).rows[0].value;
    const bill = { id: "#FZ-POS-SAVED001", status: "Processing", total: "₹99", paymentMethod: "online", posPaymentMethod: "UPI", posSale: true, paymentStatus: "pending", razorpayOrderId: "order_pos", inventoryAdjusted: false, fulfillmentMethod: "pickup", items: [{ productId: "POS-RING", name: "Ring", quantity: 1, price: "₹99" }] };
    await rpc("admin_patch", "", { created: [bill] });
    const payment = { id: "pay_pos", order_id: "order_pos", status: "captured", captured: true, currency: "INR", amount: 9900 };
    for (const eventKey of ["callback", "webhook", "callback"]) {
      const saved = await rpc("capture", bill.id, { payment, eventKey, eventHash: eventKey });
      assert.equal(saved.status, "Delivered"); assert.equal(saved.inventoryAdjusted, true);
      assert.equal(saved.razorpayPaymentId, payment.id);
    }
    assert.equal((await pool.query("select stock from products where sku='POS-RING'")).rows[0].stock, 4);
    const missing = { ...bill, id: "#FZ-POS-MISSING001", razorpayOrderId: "order_missing", items: [] };
    await rpc("admin_patch", "", { created: [missing] });
    const reviewed = await rpc("capture", missing.id, { payment: { ...payment, id: "pay_missing", order_id: "order_missing" }, eventKey: "missing", eventHash: "missing" });
    assert.equal(reviewed.paymentStatus, "paid"); assert.equal(reviewed.inventoryAdjusted, false);
    assert.equal(reviewed.status, "Processing"); assert.deepEqual(reviewed.items, []);
    assert.equal((await pool.query("select stock from products where sku='POS-RING'")).rows[0].stock, 4);
    const cash = { ...bill, id: "#FZ-POS-CASH001", posPaymentMethod: "Cash" };
    const cashResult = (await pool.query("select public.commit_pos_sale($1::jsonb) value", [JSON.stringify(cash)])).rows[0].value;
    assert.equal(cashResult.order.paymentStatus, "cod_collected");
    assert.equal((await pool.query("select stock from products where sku='POS-RING'")).rows[0].stock, 3);
    await pool.query("insert into products(sku,name,price,stock,status) values ('PRIVATE-DRAFT','Draft fixture',99,1,'Draft')");
    await pool.query("insert into store_settings(key,value) values ('sales_promotions','[]')");
    await pool.query("set role anon");
    assert.equal((await pool.query("select sku from products where sku='PRIVATE-DRAFT'")).rows.length, 0);
    assert.equal((await pool.query("select value from store_settings where key='sales_promotions'")).rows.length, 1);
    assert.equal((await pool.query("select value from store_settings where key='orders'")).rows.length, 0);
    await pool.query("reset role");
  } finally { await db.close(); }
});

test("variant identity correction upgrades existing databases without rewriting stock or changing access", async () => {
  const { db, pool } = await fixture({ legacy: true });
  try {
    await pool.query("insert into products(sku,name,stock,price) values ('VARIANT','Fixture ring',5,100)");
    for (const [key, value] of Object.entries({ product_variants: { VARIANT: [{ name: "Gold", stock: 5 }] }, product_size_stock: {}, product_variant_type: {} })) {
      await pool.query("insert into store_settings(key,value) values($1,$2)", [key, JSON.stringify(value)]);
    }
    const before = (await pool.query("select proacl::text from pg_proc where oid='fanzzy_private.inventory(jsonb,text,jsonb)'::regprocedure")).rows;
    await db.exec(correctionSql);
    await db.exec(correctionSql);
    assert.equal((await pool.query("select stock from products where sku='VARIANT'")).rows[0].stock, 5);
    assert.deepEqual((await pool.query("select proacl::text from pg_proc where oid='fanzzy_private.inventory(jsonb,text,jsonb)'::regprocedure")).rows, before);
    const allocation = (await pool.query("select fanzzy_private.inventory($1::jsonb,'reserve') as value", [JSON.stringify({ items: [{ productId: "VARIANT", variantName: "Gold", quantity: 2 }] })])).rows[0].value;
    assert.deepEqual(allocation[0].variantIdentity, { name: "Gold" });
    assert.equal((await pool.query("select stock from products where sku='VARIANT'")).rows[0].stock, 3);
    await pool.query("select fanzzy_private.inventory('{}','release',$1::jsonb)", [JSON.stringify(allocation)]);
    assert.equal((await pool.query("select stock from products where sku='VARIANT'")).rows[0].stock, 5);
  } finally { await db.close(); }
});
