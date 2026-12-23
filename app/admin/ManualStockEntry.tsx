"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchCatalogProducts, fetchStoreSetting, saveCatalogProduct, saveStoreSetting, type CatalogProduct } from "../../lib/supabase/catalog";
import { appendMovement, buildInventoryRows, inventoryProductBuckets, manualMovement, planInventoryAdjustment, type InventoryMovement, type SizeStockMap, type StockVariantMap, type StockVariantTypeMap } from "../../lib/inventory-ledger";

type Reason = "Physical Stock Correction" | "Opening Stock" | "Lost Products" | "Other";
type Snapshot = {
  product: CatalogProduct;
  variants: StockVariantMap;
  sizeStock: SizeStockMap;
  variantTypes: StockVariantTypeMap;
  movements: InventoryMovement[];
};
export type SavedStock = { stock: number; status: CatalogProduct["status"]; variantStocks: Record<string, number>; sizeStock: Record<string, number> };

const parseSetting = <T,>(value: string | null, fallback: T): T => {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; }
  catch { throw new Error("Stock settings could not be read. No stock was changed."); }
};

async function loadSnapshot(sku: string): Promise<Snapshot> {
  const [catalog, variants, sizeStock, variantTypes, movements] = await Promise.all([
    fetchCatalogProducts(), fetchStoreSetting("productVariants"), fetchStoreSetting("productSizeStock"), fetchStoreSetting("productVariantType"), fetchStoreSetting("inventoryMovements"),
  ]);
  const error = catalog.error || variants.error || sizeStock.error || variantTypes.error || movements.error;
  if (error) throw error;
  const product = catalog.data?.find((item) => item.sku === sku);
  if (!product) throw new Error("Product not found. Reopen its details and try again.");
  return {
    product,
    variants: parseSetting<StockVariantMap>(variants.value, {}),
    sizeStock: parseSetting<SizeStockMap>(sizeStock.value, {}),
    variantTypes: parseSetting<StockVariantTypeMap>(variantTypes.value, {}),
    movements: parseSetting<InventoryMovement[]>(movements.value, []),
  };
}

const rowsFor = (snapshot: Snapshot) => buildInventoryRows([
  inventoryProductBuckets(snapshot.product, snapshot.variants, snapshot.sizeStock, snapshot.variantTypes),
], {});

export default function ManualStockEntry({ sku, onSaved, onCancel }: {
  sku: string;
  onSaved: (stock: SavedStock) => void;
  onCancel: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [newCount, setNewCount] = useState("");
  const [reason, setReason] = useState<Reason>("Physical Stock Correction");
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  const saveLock = useRef(false);
  const readOnlyPreview = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "live-read-only";

  useEffect(() => {
    let active = true;
    sectionRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    void loadSnapshot(sku).then((loaded) => {
      if (!active) return;
      setSnapshot(loaded);
      setSelectedKey(rowsFor(loaded)[0]?.key || "");
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load stock.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sku]);

  const rows = useMemo(() => snapshot ? rowsFor(snapshot) : [], [snapshot]);
  const selected = rows.find((row) => row.key === selectedKey);
  const total = rows.reduce((sum, row) => sum + row.quantity, 0);
  const recent = snapshot?.movements.filter((movement) => movement.productSku === sku && (movement.movementType === "Manual Adjustment" || movement.movementType === "Damaged Stock")).slice(0, 3) || [];

  const save = async () => {
    if (saveLock.current) return;
    setError("");
    if (readOnlyPreview) return setError("This preview is read only. Open the local test copy to adjust stock.");
    if (!selected) return setError("Select the product or variant to adjust.");
    if (!newCount.trim()) return setError("Enter the new stock count.");
    const target = Number(newCount);
    if (!Number.isInteger(target) || target < 0) return setError("Enter a whole-number stock count of zero or more.");
    if (target === selected.quantity) return setError("The new count is the same as the current count.");
    saveLock.current = true;
    setSaving(true);
    try {
      const current = await loadSnapshot(sku);
      const currentRow = rowsFor(current).find((row) => row.key === selected.key);
      if (!currentRow || currentRow.quantity !== selected.quantity) {
        setSnapshot(current);
        setNewCount("");
        throw new Error("Stock changed since this form opened. Review the new count before saving.");
      }
      const delta = target - currentRow.quantity;
      const plan = planInventoryAdjustment({ product: current.product, variantName: selected.variantName, delta, variants: current.variants, sizeStock: current.sizeStock, variantTypes: current.variantTypes });
      const updatedProduct = { ...current.product, stock: plan.stock };
      const movement = manualMovement({
        transactionId: `ADJ-${globalThis.crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        productSku: sku,
        productName: current.product.name,
        variantName: selected.variantName || undefined,
        movementType: "Manual Adjustment",
        previousStock: currentRow.quantity,
        occurredAt: new Date().toISOString(),
        reference: reason,
        user: "Admin",
        remarks: remarks.trim(),
        delta,
      });
      const writeErrors = await Promise.all([
        saveCatalogProduct(updatedProduct),
        plan.variantChanged ? saveStoreSetting("productVariants", JSON.stringify(plan.variants)) : Promise.resolve(null),
        plan.sizeStockChanged ? saveStoreSetting("productSizeStock", JSON.stringify(plan.sizeStock)) : Promise.resolve(null),
      ]);
      if (writeErrors.some(Boolean)) throw writeErrors.find(Boolean);

      const saved = await loadSnapshot(sku);
      const savedRow = rowsFor(saved).find((row) => row.key === selected.key);
      if (saved.product.stock !== plan.stock || savedRow?.quantity !== movement.updatedStock) {
        throw new Error("Stock change could not be verified. Check stock history before trying again.");
      }
      const movementError = await saveStoreSetting("inventoryMovements", JSON.stringify(appendMovement(saved.movements, movement)));
      if (movementError) throw movementError;
      const savedMovement = await fetchStoreSetting("inventoryMovements");
      if (savedMovement.error || !parseSetting<InventoryMovement[]>(savedMovement.value, []).some((item) => item.id === movement.id)) {
        throw new Error("Stock changed, but the history entry could not be verified. Check the current count before retrying.");
      }
      const savedRows = rowsFor(saved);
      const sizeKey = Object.keys(saved.sizeStock).find((key) => key.trim().replace(/[^a-z0-9]/gi, "").toLowerCase() === sku.trim().replace(/[^a-z0-9]/gi, "").toLowerCase());
      onSaved({
        stock: saved.product.stock,
        status: saved.product.status,
        variantStocks: Object.fromEntries(savedRows.filter((row) => row.variantName).map((row) => [row.variantName, row.quantity])),
        sizeStock: sizeKey ? saved.sizeStock[sizeKey] : {},
      });
      window.dispatchEvent(new Event("fanzzy-products-updated"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Stock could not be saved.");
    } finally { saveLock.current = false; setSaving(false); }
  };

  return <section ref={sectionRef} className="manual-stock-entry" aria-label="Manual stock entry">
    <div className="manual-stock-entry-head"><div><p className="eyebrow">MANUAL STOCK ENTRY</p><h4>{snapshot?.product.name || sku}</h4><p>Record a physical stock correction. Purchase receipts should still be entered in Purchase Entry.</p></div><button type="button" className="module-secondary" onClick={onCancel}>Cancel</button></div>
    {loading ? <p>Loading stock…</p> : snapshot && <>
      <div className="manual-stock-summary"><strong>{total} units total</strong><span>{rows.length > 1 ? `${rows.length} variants or sizes` : "Product stock"}</span></div>
      {rows.some((row) => row.variantName) && snapshot.product.stock !== total && <p className="manual-stock-error" role="alert">The product total ({snapshot.product.stock}) differs from its variant total ({total}). Review the last adjustment before entering another change.</p>}
      <div className="manual-stock-buckets">{rows.map((row) => <label key={row.key} className={selectedKey === row.key ? "is-selected" : ""}><input type="radio" name="manual-stock-bucket" value={row.key} checked={selectedKey === row.key} onChange={() => { setSelectedKey(row.key); setNewCount(""); }} /><span>{row.variantName || "Base product"}</span><strong>{row.quantity} units</strong></label>)}</div>
      <div className="product-form-grid">
        <label>New stock count<input type="number" min="0" step="1" value={newCount} onChange={(event) => setNewCount(event.target.value)} placeholder={selected ? `Current: ${selected.quantity}` : "Enter count"} inputMode="numeric" /></label>
        <label>Reason<select value={reason} onChange={(event) => setReason(event.target.value as Reason)}><option>Physical Stock Correction</option><option>Opening Stock</option><option>Lost Products</option><option>Other</option></select></label>
        <label className="form-wide">Remarks (optional)<input value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Add a note if needed" /></label>
      </div>
      {recent.length > 0 && <p className="manual-stock-recent">Last adjustment: {recent[0].variantName || "Base product"} · {recent[0].quantityIn ? `+${recent[0].quantityIn}` : `-${recent[0].quantityOut}`} · {recent[0].remarks || recent[0].reference}</p>}
      {readOnlyPreview && <p className="manual-stock-error">This preview is read only. Open the local test copy to make a stock adjustment.</p>}
      {error && <p className="manual-stock-error" role="alert">{error}</p>}
      <button type="button" className="module-primary" disabled={saving || readOnlyPreview} onClick={() => void save()}>{saving ? "Saving…" : "Save stock adjustment"}</button>
    </>}
    {!loading && !snapshot && error && <p className="manual-stock-error" role="alert">{error}</p>}
  </section>;
}
