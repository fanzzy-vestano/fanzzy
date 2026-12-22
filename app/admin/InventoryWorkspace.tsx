"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useMemo, useState } from "react";
import { fetchCatalogProducts, fetchStoreSetting, saveCatalogProduct, saveStoreSetting, type CatalogProduct } from "../../lib/supabase/catalog";
import { appendMovement, buildInventoryRows, filterInventoryMovements, manualMovement, type InventoryMovement, type InventoryMovementType } from "../../lib/inventory-ledger";

type Variant = { name?: string; size?: string; stock?: number; image?: string };
type AdjustmentReason = "Damaged Products" | "Lost Products" | "Physical Stock Correction" | "Opening Stock" | "Other";
const money = (value: number | undefined) => value === undefined ? "Not available" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
const number = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
const parse = <T,>(value: string | null, fallback: T) => { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };
const movementTypeForReason = (reason: AdjustmentReason): InventoryMovementType => reason === "Damaged Products" ? "Damaged Stock" : "Manual Adjustment";

export default function InventoryWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [variants, setVariants] = useState<Record<string, Variant[]>>({});
  const [costs, setCosts] = useState<Record<string, { cost: number; quantity: number; updatedAt?: string }>>({});
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [thresholds, setThresholds] = useState<Record<string, number>>({});
  const [units, setUnits] = useState<Record<string, string>>({});
  const [barcodes, setBarcodes] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [stockStatus, setStockStatus] = useState("");
  const [variantOnly, setVariantOnly] = useState(false);
  const [sort, setSort] = useState<"name" | "quantity" | "value">("name");
  const [page, setPage] = useState(1);
  const [historySearch, setHistorySearch] = useState("");
  const [historyMovementType, setHistoryMovementType] = useState<InventoryMovementType | "">("");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [adjustment, setAdjustment] = useState({ delta: "", reason: "Physical Stock Correction" as AdjustmentReason, remarks: "" });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const [catalog, variantsResult, costsResult, movementResult, thresholdResult, detailsResult, barcodeResult] = await Promise.all([
      fetchCatalogProducts(), fetchStoreSetting("productVariants"), fetchStoreSetting("weightedAverageCostsV1"), fetchStoreSetting("inventoryMovements"), fetchStoreSetting("productLowStockThresholds"), fetchStoreSetting("productDetailsV1"), fetchStoreSetting("productBarcodes"),
    ]);
    setProducts(catalog.data || []); setVariants(parse(variantsResult.value, {})); setCosts(parse(costsResult.value, {})); setMovements(parse(movementResult.value, [])); setThresholds(parse(thresholdResult.value, {}));
    const details = parse<Record<string, { unit?: string }>>(detailsResult.value, {});
    setUnits(Object.fromEntries(Object.entries(details).map(([sku, detail]) => [sku, detail.unit || "Pieces"])));
    setBarcodes(parse(barcodeResult.value, {}));
  };
  useEffect(() => { void load(); }, []);

  const rows = useMemo(() => buildInventoryRows(products.map((product) => ({ ...product, variants: variants[product.sku]?.length ? variants[product.sku] : product.variants })), costs, thresholds, units), [products, variants, costs, thresholds, units]);
  const categories = Array.from(new Set(rows.map((row) => row.category))).sort();
  const visible = rows.filter((row) => {
    const match = `${row.productName} ${row.sku} ${row.variantName} ${barcodes[row.sku] || ""}`.toLowerCase().includes(search.toLowerCase());
    return match && (!category || row.category === category) && (!stockStatus || row.status === stockStatus) && (!variantOnly || Boolean(row.variantName));
  }).sort((left, right) => sort === "quantity" ? right.quantity - left.quantity : sort === "value" ? (right.inventoryValue || 0) - (left.inventoryValue || 0) : left.productName.localeCompare(right.productName) || left.variantName.localeCompare(right.variantName));
  const pages = Math.max(1, Math.ceil(visible.length / 10)); const shown = visible.slice((page - 1) * 10, page * 10);
  const selected = rows.find((row) => row.key === selectedKey);
  const totalStock = rows.reduce((total, row) => total + row.quantity, 0);
  const totalValue = rows.reduce((total, row) => total + (row.inventoryValue || 0), 0);
  const movementTypes = useMemo(() => Array.from(new Set(movements.map((movement) => movement.movementType))).sort(), [movements]);
  const filteredMovements = useMemo(() => filterInventoryMovements(movements, { search: historySearch, movementType: historyMovementType, from: historyFrom, to: historyTo }), [movements, historySearch, historyMovementType, historyFrom, historyTo]);
  const historyFiltersActive = Boolean(historySearch || historyMovementType || historyFrom || historyTo);
  const clearHistoryFilters = () => { setHistorySearch(""); setHistoryMovementType(""); setHistoryFrom(""); setHistoryTo(""); };

  const saveThreshold = async (key: string, value: string) => {
    const next = { ...thresholds, [key]: number(value) };
    setThresholds(next); const error = await saveStoreSetting("productLowStockThresholds", JSON.stringify(next));
    if (error) onNotify("Threshold saved locally; shared storage needs attention");
  };
  const applyAdjustment = async () => {
    if (!selected) return onNotify("Select an inventory row first.");
    const delta = Math.trunc(Number(adjustment.delta));
    if (!Number.isFinite(delta) || !delta) return onNotify("Enter a non-zero adjustment quantity.");
    if (!adjustment.remarks.trim()) return onNotify("Add remarks for this stock adjustment.");
    const product = products.find((item) => item.sku === selected.sku);
    if (!product || product.stock + delta < 0 || selected.quantity + delta < 0) return onNotify("This adjustment would make stock negative.");
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const transactionId = `ADJ-${Date.now().toString(36).toUpperCase()}`;
      const movement = manualMovement({ transactionId, productSku: selected.sku, productName: selected.productName, variantName: selected.variantName || undefined, movementType: movementTypeForReason(adjustment.reason), previousStock: selected.quantity, occurredAt: now, reference: adjustment.reason, user: "Admin", remarks: adjustment.remarks.trim(), delta });
      const nextVariants = structuredClone(variants);
      if (selected.variantName) {
        const bucket = nextVariants[selected.sku] || [];
        const index = bucket.findIndex((variant) => (variant.size || variant.name || "") === selected.variantName);
        if (index >= 0) bucket[index] = { ...bucket[index], stock: number(bucket[index].stock) + delta };
        nextVariants[selected.sku] = bucket;
      }
      const updatedProduct = { ...product, stock: product.stock + delta, status: product.stock + delta > 0 ? "Published" as const : product.status };
      const nextMovements = appendMovement(movements, movement);
      const [productError, variantError, movementError] = await Promise.all([
        saveCatalogProduct(updatedProduct), saveStoreSetting("productVariants", JSON.stringify(nextVariants)), saveStoreSetting("inventoryMovements", JSON.stringify(nextMovements)),
      ]);
      if (productError || variantError || movementError) throw productError || variantError || movementError;
      setProducts((current) => current.map((item) => item.sku === product.sku ? updatedProduct : item)); setVariants(nextVariants); setMovements(nextMovements); setAdjustment({ delta: "", reason: "Physical Stock Correction", remarks: "" });
      onNotify("Inventory adjustment recorded in the stock ledger");
    } catch (error) { onNotify(error instanceof Error ? error.message : "Inventory adjustment could not be saved"); } finally { setSaving(false); }
  };

  return <section className="panel module-workspace inventory-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">INVENTORY CONTROL</p><h2>Inventory management</h2><p>Read-only weighted costs, stock buckets, replenishment alerts, and an auditable adjustment ledger.</p></div><div className="module-summary supplier-bills-total"><span><i className="status-light" />{rows.length} stock buckets</span><strong>{money(totalValue)}</strong></div></div>
    <div className="report-kpi-grid"><div className="report-kpi"><small>Total products</small><strong>{new Set(rows.map((row) => row.sku)).size}</strong><span>{rows.length} variants</span></div><div className="report-kpi"><small>Total quantity</small><strong>{totalStock}</strong><span>{rows.reduce((total, row) => total + row.available, 0)} available</span></div><div className="report-kpi"><small>Low stock</small><strong>{rows.filter((row) => row.status === "Low stock").length}</strong><span>Needs replenishment</span></div><div className="report-kpi"><small>Out of stock</small><strong>{rows.filter((row) => row.status === "Out of stock").length}</strong><span>Unavailable to sell</span></div></div>
    <div className="supplier-form-card"><div className="module-workspace-head"><div><p className="eyebrow">STOCK LISTING</p><h3>Available inventory</h3></div><div className="module-actions"><label>Search<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Product, SKU or barcode" /></label><label>Category<select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}><option value="">All</option>{categories.map((value) => <option key={value}>{value}</option>)}</select></label><label>Status<select value={stockStatus} onChange={(event) => { setStockStatus(event.target.value); setPage(1); }}><option value="">All</option>{["In stock", "Low stock", "Out of stock"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Sort<select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="name">Name</option><option value="quantity">Quantity</option><option value="value">Inventory value</option></select></label><label className="return-check"><input type="checkbox" checked={variantOnly} onChange={(event) => setVariantOnly(event.target.checked)} />Variants only</label></div></div>
      <div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Product</th><th>SKU / variant</th><th>Unit</th><th>Quantity</th><th>Available</th><th>WAC</th><th>Value</th><th>Threshold</th><th>Status</th></tr></thead><tbody>{shown.map((row) => <tr key={row.key} onClick={() => setSelectedKey(row.key)} className={selectedKey === row.key ? "selected" : ""}><td><strong>{row.productName}</strong></td><td>{row.sku}<small>{row.variantName || "Base product"}</small></td><td>{row.unit}</td><td>{row.quantity}</td><td>{row.available}</td><td>{money(row.weightedAverageCost)}</td><td>{money(row.inventoryValue)}</td><td><input type="number" min="0" value={row.threshold} onClick={(event) => event.stopPropagation()} onChange={(event) => void saveThreshold(row.key, event.target.value)} /></td><td><span className={`status-pill ${row.status.toLowerCase().replaceAll(" ", "-")}`}>{row.available} available · {row.status}</span></td></tr>)}</tbody></table></div><div className="module-actions"><button className="module-secondary" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="module-secondary" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>Next</button></div>
    </div>
    <div className="supplier-form-card"><div><p className="eyebrow">AUTHORIZED ADJUSTMENT</p><h3>{selected ? `${selected.productName}${selected.variantName ? ` · ${selected.variantName}` : ""}` : "Select an inventory row"}</h3><p>Every adjustment needs a reason and remark, and writes one immutable ledger event.</p></div><div className="product-form-grid"><label>Quantity change<input type="number" value={adjustment.delta} onChange={(event) => setAdjustment((current) => ({ ...current, delta: event.target.value }))} placeholder="Use − for stock out" /></label><label>Reason<select value={adjustment.reason} onChange={(event) => setAdjustment((current) => ({ ...current, reason: event.target.value as AdjustmentReason }))}>{["Damaged Products", "Lost Products", "Physical Stock Correction", "Opening Stock", "Other"].map((reason) => <option key={reason}>{reason}</option>)}</select></label><label className="form-wide">Remarks<input value={adjustment.remarks} onChange={(event) => setAdjustment((current) => ({ ...current, remarks: event.target.value }))} placeholder="Explain the physical count or loss" /></label></div><div className="module-actions"><button className="module-primary" type="button" disabled={!selected || saving} onClick={() => void applyAdjustment()}>Record adjustment</button></div></div>
    <div className="supplier-bill-summary-list inventory-history-list"><div className="module-workspace-head"><div><p className="eyebrow">STOCK MOVEMENT HISTORY</p><h3>{historyFiltersActive ? `${filteredMovements.length} of ${movements.length} ledger events` : `${movements.length} ledger events`}</h3><p>Purchases, manual adjustments, and future checkout events share this audit format.</p></div><div className="module-actions" aria-label="Filter stock movement history"><label>Search<input value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder="Product, transaction or remark" /></label><label>Movement<select value={historyMovementType} onChange={(event) => setHistoryMovementType(event.target.value as InventoryMovementType | "")}><option value="">All movements</option>{movementTypes.map((movementType) => <option key={movementType}>{movementType}</option>)}</select></label><label>From<input type="date" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)} /></label><label>To<input type="date" value={historyTo} onChange={(event) => setHistoryTo(event.target.value)} /></label>{historyFiltersActive && <button className="module-secondary" type="button" onClick={clearHistoryFilters}>Clear filters</button>}</div></div>{!movements.length ? <div className="supplier-bill-empty">No ledger events have been recorded yet.</div> : !filteredMovements.length ? <div className="supplier-bill-empty">No ledger events match these filters.</div> : <div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Date</th><th>Transaction</th><th>Product</th><th>Movement</th><th>In</th><th>Out</th><th>Before</th><th>After</th><th>Reference</th><th>Remarks</th></tr></thead><tbody>{filteredMovements.slice(0, 50).map((movement) => <tr key={movement.id}><td>{new Date(movement.occurredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td><td>{movement.transactionId}</td><td>{movement.productName}<small>{movement.productSku}{movement.variantName ? ` · ${movement.variantName}` : ""}</small></td><td>{movement.movementType}</td><td>{movement.quantityIn || "—"}</td><td>{movement.quantityOut || "—"}</td><td>{movement.previousStock}</td><td>{movement.updatedStock}</td><td>{movement.reference || "—"}</td><td>{movement.remarks || "—"}</td></tr>)}</tbody></table></div>}</div>
  </section>;
}
