import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const source = readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, (path) => path.startsWith("./") ? load(path.slice(2)) : require(path));
  modules.set(name, exports);
  return exports;
}
const { parsePoDraft, parsePoReceipt, parsePoList, poTotals, pendingPoPieces, comparePoReceipt, previousPurchasePrice } = load("purchase-order");
const { purchaseTotals, receivePurchase } = load("purchase-entry");
const { calculateAutomaticSellingPrice } = load("product-pricing");
const { purchaseOrderPrintHtml, openPurchaseOrderPrint } = load("purchase-order-print");
const sampleItem = { sku: "LOCAL-PO-TEST", variant: "", unit: "Pieces", piecesPerUnit: 1, quantity: 5, unitPrice: 30, discountPercent: 10, gstRate: 10, recoverableGst: true };
const sample = { supplierId: "test-supplier", supplierType: "RD", poDate: "2026-11-18", expectedDelivery: "2026-11-22", deliveryAddress: "Receiving desk\nKochi", paymentTerms: "Net 30", notes: "", terms: "Deliver by appointment.", shipping: 10, items: [sampleItem] };

test("uses only the latest received price for the same variant and vendor", () => {
  const purchase = (id, date, supplierId, variantName, unitPrice, receivedQuantity, status = "Received") => ({
    id, purchaseDate: date, createdAt: `${date}T00:00:00Z`, supplierId, supplierName: supplierId,
    status, lines: [{ productSku: "QA-RING", variantName, unitPrice, piecesPerUnit: 2, receivedQuantity }],
  });
  const history = [
    purchase("old", "2026-10-01", "vendor-a", "Gold", 80, 2),
    purchase("latest-a", "2026-11-01", "vendor-a", "Gold", 100, 2),
    purchase("newer-b", "2026-12-01", "vendor-b", "Gold", 140, 2),
    purchase("not-received", "2026-12-10", "vendor-a", "Gold", 200, 0),
    purchase("cancelled", "2026-12-11", "vendor-a", "Gold", 300, 2, "Cancelled"),
    purchase("other-variant", "2026-12-12", "vendor-a", "Silver", 400, 2),
  ];
  assert.equal(previousPurchasePrice(history, "QA-RING", "Gold", "vendor-a").pricePerPiece, 50);
  assert.equal(previousPurchasePrice(history, "QA-RING", "Gold", "vendor-b").pricePerPiece, 70);
  assert.equal(previousPurchasePrice(history, "QA-RING", "Gold", "vendor-c"), null);
  assert.equal(previousPurchasePrice(history, "QA-RING", "Gold", ""), null);
  assert.equal(previousPurchasePrice(history, "QA-RING", "Silver", "vendor-a").pricePerPiece, 200);
  assert.equal(previousPurchasePrice(history, "QA-RING", "Rose", "vendor-a"), null);
});

test("calculates PO totals from the same purchase line rules and validates inputs", () => {
  assert.deepEqual(poTotals(parsePoDraft(sample).items, sample.shipping), { subtotal: 150, discount: 15, gst: 13.5, shipping: 10, grandTotal: 158.5 });
  assert.equal(parsePoDraft({ ...sample, items: [{ ...sampleItem, unitPrice: 0, discountPercent: 0, gstRate: 0 }] }).items[0].unitPrice, 0);
  assert.equal(pendingPoPieces({ quantity: 2, pieces_per_unit: 4, received: 3 }), 5);
  assert.throws(() => parsePoDraft({ ...sample, items: [sampleItem, sampleItem] }), /one line/);
  assert.throws(() => parsePoDraft({ ...sample, expectedDelivery: "2026-11-10" }), /cannot precede/);
  assert.throws(() => parsePoDraft({ ...sample, items: [{ ...sampleItem, quantity: 1.5 }] }), /quantity/);
  assert.throws(() => parsePoDraft({ ...sample, supplierType: "" }), /vendor type/);
  assert.throws(() => parsePoDraft({ ...sample, supplierType: "URD" }), /cannot include GST/);
  const urd = parsePoDraft({ ...sample, supplierType: "URD", items: [{ ...sampleItem, gstRate: 0 }] });
  assert.equal(urd.items[0].recoverableGst, false);
  assert.throws(() => parsePoList(new URL("http://localhost/purchase-orders?status=bad")), /Invalid/);
  assert.throws(() => parsePoReceipt({ receiptId: randomUUID(), invoiceVerified: true, quantities: { [randomUUID()]: 0 } }), /quantity/);
  assert.throws(() => parsePoReceipt({ receiptId: randomUUID(), quantities: { [randomUUID()]: 1 } }), /Verify the vendor invoice/);
});

test("two-product PO and purchase entry calculate units, receipt cost, and automatic price", () => {
  const order = parsePoDraft({ ...sample, shipping: 0, items: [
    { ...sampleItem, sku: "FZ-QAAU-006", quantity: 1, unitPrice: 160, discountPercent: 0, gstRate: 3 },
    { ...sampleItem, sku: "LOCAL-NECKLACE", unit: "Pairs", quantity: 1, piecesPerUnit: 2, unitPrice: 30, discountPercent: 0, gstRate: 3 },
  ] });
  assert.equal(poTotals(order.items, order.shipping).grandTotal, 195.7);
  assert.equal(order.items[1].quantity * order.items[1].piecesPerUnit, 2);

  const entry = {
    id: "PUR-AUTOMATED-1", supplierName: "Test supplier", supplierInvoiceNumber: "AUTO-INV-1",
    purchaseDate: "2026-11-20", status: "Confirmed", createdAt: "2026-11-20T00:00:00.000Z",
    totalDiscount: 0, additionalCharges: 0, roundOff: 0, payments: [], receipts: [],
    lines: [
      { id: "auto", productSku: "FZ-QAAU-006", productName: "QA Auto Price 001", unit: "Pieces", quantity: 10,
        freeQuantity: 0, piecesPerUnit: 1, unitPrice: 160, gstRate: 3, discountPercent: 0, recoverableGst: true, receivedQuantity: 0 },
      { id: "necklace", productSku: "LOCAL-NECKLACE", productName: "Local Test Necklace", unit: "Boxes", quantity: 10,
        freeQuantity: 0, piecesPerUnit: 5, unitPrice: 150, gstRate: 0, discountPercent: 0, recoverableGst: true, receivedQuantity: 0 },
    ],
  };
  assert.equal(purchaseTotals(entry).grandTotal, 3148);
  const receipt = { id: "receipt-auto-1", receivedAt: "2026-11-20T01:00:00.000Z", quantities: { auto: 10, necklace: 50 } };
  const received = receivePurchase(entry, receipt, {});
  assert.equal(received.purchase.status, "Received");
  assert.deepEqual(received.purchase.lines.map((line) => line.receivedQuantity), [10, 50]);
  assert.deepEqual([received.costs["FZ-QAAU-006::"].cost, received.costs["LOCAL-NECKLACE::"].cost], [160, 30]);
  assert.deepEqual([received.costs["FZ-QAAU-006::"].quantity, received.costs["LOCAL-NECKLACE::"].quantity], [10, 50]);
  assert.equal(calculateAutomaticSellingPrice(received.costs["FZ-QAAU-006::"].cost, { gstRate: 3, markup: 50 }), 248);
  assert.equal(calculateAutomaticSellingPrice(received.costs["LOCAL-NECKLACE::"].cost, { gstRate: 3, markup: 50 }), 47);
  const replay = receivePurchase(received.purchase, receipt, received.costs);
  assert.equal(replay.applied, false);
  assert.deepEqual(replay.costs, received.costs);
});

test("compares invoice quantities, prices, tax, shipping and totals with the accepted PO portion", () => {
  const item = { id: randomUUID(), product_name: "Fixture", quantity: 5, pieces_per_unit: 1, unit_price: 30,
    discount_percent: 10, gst_rate: 10 };
  const order = { shipping: 10, items: [item] };
  const quantities = { [item.id]: 2 };
  const matched = comparePoReceipt(order, quantities, { [item.id]: { quantity: 2, unitPrice: 30, discountPercent: 10, gstRate: 10 } }, 4, 63.4);
  assert.deepEqual(matched.differences, []);
  assert.equal(matched.expectedTotal, 63.4);
  const different = comparePoReceipt(order, quantities, { [item.id]: { quantity: 3, unitPrice: 40, discountPercent: 0, gstRate: 5 } }, 0, 126);
  assert.ok(different.differences.some((message) => message.includes("quantity")));
  assert.ok(different.differences.some((message) => message.includes("Unit price")));
  assert.ok(different.differences.some((message) => message.includes("Discount")));
  assert.ok(different.differences.some((message) => message.includes("GST")));
  assert.ok(different.differences.some((message) => message.includes("Shipping")));
});

test("print document contains order, vendor, product, totals and signature without executable user markup", () => {
  const fixture = {
    po_number: "PO-2026-123", status: "Approved", supplier_type: "RD", po_date: sample.poDate, expected_delivery: sample.expectedDelivery,
    supplier: { name: "Test & Co", address: "Supplier street", gstin: "GST123" },
    delivery_address: sample.deliveryAddress, payment_terms: sample.paymentTerms, terms: sample.terms,
    notes: '<script>alert("unsafe")</script>', shipping: sample.shipping,
    items: Array.from({ length: 28 }, (_, i) => ({ id: "line-" + i, sku: "LOCAL-PO-TEST-" + i,
      product_name: "Catalogue ring example " + (i + 1), variant: "Gold", unit: "Pieces", quantity: 5, pieces_per_unit: 1, unit_price: 30,
      discount_percent: 10, gst_rate: 10, received: 0, recoverable_gst: true })),
  };
  const html = purchaseOrderPrintHtml(fixture, new URL("../public/fanzzy-logo.png", import.meta.url).href);
  for (const pattern of [/PO-2026-123/, /fanzzy-logo\.png/, /Test &amp; Co/, /GST123/, /Catalogue ring example 28/, /Discount/, /Grand total/, /Net 30/, /Authorized signature/, /@page\{size:58mm /]) assert.match(html, pattern);
  assert.doesNotMatch(html, /Vendor type:/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  const plain = purchaseOrderPrintHtml({ ...fixture, items: fixture.items.map((item) => ({ ...item, discount_percent: 0, gst_rate: 0 })) }, "");
  assert.doesNotMatch(plain, /<th>Discount<\/th>|<th>GST<\/th>/);
  const unpriced = purchaseOrderPrintHtml({ ...fixture, items: [{ ...fixture.items[0], unit_price: 0 }] }, "");
  assert.match(unpriced, /Pending price/);
  assert.doesNotMatch(unpriced, /class="grand"><span>Grand total<\/span><strong>₹\s*0/);
  if (process.env.FANZZY_PO_PRINT_FIXTURE) writeFileSync(process.env.FANZZY_PO_PRINT_FIXTURE, html);
});

test("purchase order prints inside the current page without opening a tab", () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  let printed = false;
  let opened = false;
  let html = "";
  let pageStyle = "";
  const frame = {
    title: "", style: {}, setAttribute() {}, remove() {},
    contentWindow: { addEventListener() {}, focus() {}, print() { printed = true; },
      document: { open() {}, write(value) { html = value; }, close() {},
        body: { getBoundingClientRect: () => ({ height: 400 }) },
        createElement: () => ({ textContent: "" }), head: { appendChild(style) { pageStyle = style.textContent; } } } },
  };
  globalThis.document = { createElement: () => frame, body: { appendChild() {} } };
  globalThis.window = { location: { origin: "http://localhost:3010" }, setTimeout: (callback) => callback(),
    open() { opened = true; } };
  try {
    assert.equal(openPurchaseOrderPrint({ ...sample, po_number: "PO-QA", supplier: { name: "QA vendor" }, status: "Approved",
      supplier_type: "RD", po_date: sample.poDate, expected_delivery: null, delivery_address: sample.deliveryAddress,
      payment_terms: "", terms: "", notes: "", items: [{ ...sampleItem, id: "qa", product_name: "QA product",
        unit_price: 30, discount_percent: 0, gst_rate: 0, pieces_per_unit: 1 }] }), true);
    assert.equal(printed, true);
    assert.equal(opened, false);
    assert.match(html, /PO-QA/);
    assert.match(pageStyle, /@page\{size:58mm 112mm;margin:2mm\}/);
  } finally {
    globalThis.document = originalDocument;
    globalThis.window = originalWindow;
  }
});

// Opt-in. The runner supplies a fresh synthetic database; changes roll back.
test("PostgreSQL receives multiple deliveries atomically, preserves WAC and rejects duplicates and invalid statuses", {
  skip: process.env.FANZZY_PO_DB_TEST !== "1",
}, async () => {
  const runtime = resolve(process.env.FANZZY_TEST_PG_RUNTIME || resolve(import.meta.dirname, "../../../../payment-audit-2026-10-19/db-test/node_modules"));
  const { Client } = require(resolve(runtime, "pg/lib/index.js"));
  const directory = process.env.FANZZY_PO_TEST_DIRECTORY || "";
  const port = Number(process.env.FANZZY_PO_TEST_PORT);
  assert.match(directory, /^\.local-application-audit-po-\d+$/);
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
  const db = new Client({ host: "127.0.0.1", port, database: "postgres", user: "postgres", connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  await db.connect();
  const actualDirectory = (await db.query("show data_directory")).rows[0].data_directory;
  if (resolve(actualDirectory) !== resolve(directory, "postgres")) { await db.end(); throw Error("Refusing non-isolated PO test database."); }
  const rpc = async (action, id, data = {}) => (await db.query("select public.fanzzy_purchase_order($1,$2,$3,$4::jsonb) as result",
    [action, id, "po-test@fanzzy.test", JSON.stringify(data)])).rows[0].result;
  const rejected = async (action, id, data, message) => {
    await db.query("savepoint expected_error");
    try { await assert.rejects(rpc(action, id, data), message); }
    finally { await db.query("rollback to savepoint expected_error; release savepoint expected_error"); }
  };
  const stock = async (sku) => (await db.query("select stock,cost from public.products where sku=$1",[sku])).rows[0];
  const id = randomUUID();
  const cancelledId = randomUUID();
  const varianceId = randomUUID();
  const variantSku = sampleItem.sku + "-VARIANT";
  const sizeSku = sampleItem.sku + "-SIZE";
  const variant = { ...sampleItem, sku: variantSku, variant: "Gold", quantity: 2, unitPrice: 25, discountPercent: 0, gstRate: 0 };
  const sized = { ...variant, sku: sizeSku, variant: "M" };
  try {
    await db.query("begin");
    await db.query(readFileSync(new URL("../supabase/migrations/20261118_purchase_orders.sql", import.meta.url), "utf8"));
    await db.query("insert into public.products(sku,name,stock,cost,status) values($1,'Fixture product',10,20,'Active'),($2,'Variant product',3,10,'Active'),($3,'Size product',2,10,'Active')", [sampleItem.sku,variantSku,sizeSku]);
    for (const [key, value] of Object.entries({
      suppliers: [{ id: sample.supplierId, name: "Fixture supplier", billingAddress: "Supplier street", status: "Active" }],
      product_variants: { [variantSku]: [{ name: "Gold", stock: 3 }] },
      product_size_stock: { [sizeSku]: { M: 2 } },
      product_variant_type: { [sizeSku]: "size" }, weighted_average_costs_v1: {}, inventory_movements: [],
    })) await db.query("insert into public.store_settings(key,value) values($1,$2) on conflict(key) do update set value=excluded.value", [key, JSON.stringify(value)]);
    const legacy = (await db.query("select value from public.store_settings where key='purchase_entries'")).rows;
    const urdId = randomUUID();
    await rejected("create", urdId, { ...sample, supplierType: "URD" }, /cannot include GST/);
    const urdOrder = await rpc("create", urdId, { ...sample, supplierType: "URD", items: [{ ...sampleItem, gstRate: 0 }] });
    assert.equal(urdOrder.supplier_type, "URD");
    assert.equal(Number(urdOrder.items[0].gst_rate), 0);
    assert.equal(urdOrder.items[0].recoverable_gst, false);
    assert.equal((await stock(sampleItem.sku)).stock, 10);
    const draft = await rpc("create", id, sample);
    assert.equal((await rpc("create", id, sample)).po_number, draft.po_number);
    assert.equal((await stock(sampleItem.sku)).stock, 10);
    const edited = await rpc("edit", id, { ...sample, revision: draft.revision, items: [sampleItem, variant, sized] });
    assert.equal(edited.items.length, 3);
    const [line, variantLine, sizeLine] = edited.items;
    const receipt = { receiptId: randomUUID(), invoiceNumber: "TEST-INVOICE-1", invoiceDate: "2026-11-18", notes: "",
      quantities: { [line.id]: 2 }, invoiceLines: { [line.id]: { quantity: 2, unitPrice: 30, discountPercent: 10, gstRate: 10 } },
      invoiceShipping: 2.22, invoiceTotal: 61.62, invoiceVerified: true, varianceApproved: false, varianceReason: "" };
    await rejected("receive", id, receipt, /cannot receive/);
    await rpc("status", id, { status: "Pending Approval" });
    await rpc("status", id, { status: "Approved" });
    await rpc("status", id, { status: "Sent" });
    assert.equal((await rpc("list", null, { search: draft.po_number, receivable: true })).total, 1);
    const partial = await rpc("receive", id, receipt);
    assert.equal(partial.status, "Partially Received");
    assert.equal(partial.items[0].received, 2);
    assert.equal(Number(partial.receipts[0].invoice_total), 61.62);
    assert.equal(pendingPoPieces(partial.items[0]), 3);
    assert.equal((await stock(sampleItem.sku)).stock, 12);
    assert.equal(Number((await stock(sampleItem.sku)).cost), 21.35);
    assert.equal((await rpc("receive", id, receipt)).receipts.length, 1);
    assert.equal((await stock(sampleItem.sku)).stock, 12);
    await rejected("receive", id, { ...receipt, quantities: { [line.id]: 1 } }, /different details/);
    await rejected("receive", id, { ...receipt, receiptId: randomUUID(), quantities: { [line.id]: 4 } }, /pending quantity/);
    await db.query("update public.store_settings set value='{}' where key='product_size_stock'");
    const second = { ...receipt, receiptId: randomUUID(), invoiceNumber: "TEST-INVOICE-2", quantities: { [line.id]: 3, [variantLine.id]: 2, [sizeLine.id]: 2 },
      invoiceLines: { [line.id]: { quantity: 3, unitPrice: 30, discountPercent: 10, gstRate: 10 },
        [variantLine.id]: { quantity: 2, unitPrice: 25, discountPercent: 0, gstRate: 0 },
        [sizeLine.id]: { quantity: 2, unitPrice: 25, discountPercent: 0, gstRate: 0 } }, invoiceShipping: 7.78, invoiceTotal: 196.88 };
    await rejected("receive", id, second, /unavailable/);
    assert.equal((await stock(sampleItem.sku)).stock, 12);
    assert.equal((await rpc("get", id)).receipts.length, 1);
    await db.query("update public.store_settings set value=$1 where key='product_size_stock'", [JSON.stringify({ [sizeSku]: { M: 2 } })]);
    const full = await rpc("receive", id, second);
    assert.equal(full.status, "Fully Received");
    assert.equal(full.receipts.length, 2);
    assert.ok(full.items.every((item) => !pendingPoPieces(item)));
    assert.deepEqual(full.history.map((change) => change.status), ["Draft", "Pending Approval", "Approved", "Sent", "Partially Received", "Fully Received"]);
    assert.ok(full.history.every((change) => change.actor === "po-test@fanzzy.test" && change.occurred_at));
    assert.equal((await stock(sampleItem.sku)).stock, 15);
    assert.equal((await stock(variantSku)).stock, 5);
    assert.equal((await stock(sizeSku)).stock, 4);
    const settings = Object.fromEntries((await db.query("select key,value from public.store_settings where key in ('product_variants','product_size_stock','weighted_average_costs_v1','inventory_movements')")).rows.map(({ key, value }) => [key, JSON.parse(value)]));
    assert.equal(settings.product_variants[variantSku][0].stock, 5);
    assert.equal(settings.product_size_stock[sizeSku].M, 4);
    assert.equal(settings.weighted_average_costs_v1[variantSku + "::Gold"].quantity, 5);
    assert.equal(settings.inventory_movements.length, 4);
    assert.deepEqual((await db.query("select value from public.store_settings where key='purchase_entries'")).rows, legacy);
    const variancePo = await rpc("create", varianceId, sample);
    await rpc("status", varianceId, { status: "Pending Approval" });
    await rpc("status", varianceId, { status: "Approved" });
    const varianceLine = variancePo.items[0];
    const differentInvoice = { ...receipt, receiptId: randomUUID(), invoiceNumber: "TEST-VARIANCE", quantities: { [varianceLine.id]: 1 },
      invoiceLines: { [varianceLine.id]: { quantity: 1, unitPrice: 40, discountPercent: 10, gstRate: 10 } },
      invoiceShipping: 2, invoiceTotal: 41.6 };
    const beforeVariance = await stock(sampleItem.sku);
    await rejected("receive", varianceId, differentInvoice, /Approve the variance/);
    await rejected("receive", varianceId, { ...differentInvoice, varianceApproved: true, varianceReason: "Approved price difference", invoiceTotal: 41 }, /grand total/);
    assert.deepEqual(await stock(sampleItem.sku), beforeVariance);
    const acceptedVariance = await rpc("receive", varianceId, { ...differentInvoice, varianceApproved: true, varianceReason: "Approved price difference" });
    assert.equal(acceptedVariance.receipts[0].variance_approved, true);
    assert.equal(acceptedVariance.receipts[0].variance_reason, "Approved price difference");
    assert.equal((await stock(sampleItem.sku)).stock, Number(beforeVariance.stock) + 1);
    assert.equal(Number((await stock(sampleItem.sku)).cost), Math.round((Number(beforeVariance.stock) * Number(beforeVariance.cost) + 38) / (Number(beforeVariance.stock) + 1) * 100) / 100);
    await rpc("create", cancelledId, sample);
    await rpc("status", cancelledId, { status: "Cancelled" });
    await rejected("receive", cancelledId, { ...receipt, receiptId: randomUUID() }, /cannot receive/);
    await rejected("status", cancelledId, { status: "Approved" }, /not allowed/);
  } finally {
    await db.query("rollback").finally(() => db.end());
  }
});
