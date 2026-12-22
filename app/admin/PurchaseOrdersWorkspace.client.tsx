"use client";
import { browserLocalStorage } from "../../lib/browser-storage";


// Client-side purchase-order workflow.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { fetchCatalogProducts, fetchStoreSetting, type CatalogProduct } from "../../lib/supabase/catalog";
import { adminApiFetch } from "../../lib/site-api-client";
import type { Purchase } from "../../lib/purchase-entry";
import { canReceivePo, comparePoReceipt, pendingPoPieces, poItemInput, poLineAmounts, poTotals, poUnits,
  previousPurchasePrice, type PoDraft, type PoInvoiceLine, type PoItemInput, type PoList, type PoStatus, type PoSupplierType, type PurchaseOrder } from "../../lib/purchase-order";
import { openPurchaseOrderPrint } from "../../lib/purchase-order-print";
import "./purchase-orders.css";

const path = "/admin/purchase-orders";
const readOnlyPreview = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "live-read-only";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value);
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please retry.";
type Supplier = { id: string; name: string; status?: string };
type Variant = { name?: string; stock?: number };
type Catalog = { suppliers: Supplier[]; products: CatalogProduct[]; variants: Record<string, Variant[]>; sizes: Record<string, Record<string, number>>; types: Record<string, string>; purchases: Purchase[] };
const blankItem = (): PoItemInput => ({ sku: "", variant: "", unit: "Pieces", quantity: 1, piecesPerUnit: 1, unitPrice: 0, discountPercent: 0, gstRate: 0, recoverableGst: true });
const blankDraft = (): PoDraft => ({ supplierId: "", supplierType: "", poDate: today(), expectedDelivery: "", deliveryAddress: "", paymentTerms: "", notes: "", terms: "", shipping: 0, items: [blankItem()] });
const toDraft = (order: PurchaseOrder): PoDraft => ({
  supplierId: order.supplier_id, supplierType: order.supplier_type || "RD", poDate: order.po_date, expectedDelivery: order.expected_delivery || "",
  deliveryAddress: order.delivery_address, paymentTerms: order.payment_terms, notes: order.notes,
  terms: order.terms, shipping: order.shipping, items: order.items.map(poItemInput),
});
const parseSetting = <T,>(value: string | null, fallback: T): T => value ? JSON.parse(value) as T : fallback;

async function poRequest<T>(suffix = "", method = "GET", data?: unknown): Promise<T> {
  const response = await adminApiFetch(path + suffix, { method, cache: "no-store",
    ...(data === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(data) }) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Purchase order service is unavailable.");
  return result as T;
}

async function loadCatalog(): Promise<Catalog> {
  const [products, suppliers, variants, sizes, types, purchases] = await Promise.all([
    fetchCatalogProducts(), fetchStoreSetting("suppliers"), fetchStoreSetting("productVariants"),
    fetchStoreSetting("productSizeStock"), fetchStoreSetting("productVariantType"), fetchStoreSetting("purchaseEntries"),
  ]);
  const localSupplierValue = typeof window !== "undefined" ? browserLocalStorage.getItem("fanzzy-suppliers") : null;
  const supplierValue = suppliers.value || localSupplierValue;
  const error = products.error || (!supplierValue && suppliers.error) || variants.error || sizes.error || types.error || purchases.error;
  if (error) throw new Error(errorText(error));
  const settingsSuppliers = parseSetting<Supplier[]>(supplierValue, []);
  const savedPurchases = parseSetting<Purchase[]>(purchases.value, []);
  return {
    products: (products.data || []).filter((product) => !product.vendorId),
    suppliers: Array.isArray(settingsSuppliers) ? settingsSuppliers.filter((supplier) => supplier?.id && supplier?.name && supplier.status?.toLowerCase() !== "inactive") : [],
    variants: parseSetting(variants.value, {}), sizes: parseSetting(sizes.value, {}), types: parseSetting(types.value, {}),
    purchases: Array.isArray(savedPurchases) ? savedPurchases : [],
  };
}

function Totals({ items, shipping }: { items: PoItemInput[]; shipping: number }) {
  const total = poTotals(items, shipping);
  const pricePending = items.some((item) => item.sku && item.unitPrice <= 0);
  return <div className="module-summary supplier-bills-total"><span>Subtotal {money(total.subtotal)} · Shipping {money(total.shipping)}{total.discount > 0 || total.gst > 0 ? ` · Existing PO discount ${money(total.discount)} · GST ${money(total.gst)}` : ""}{pricePending ? " · Unit price pending" : ""}</span><strong>{pricePending ? "Total pending" : money(total.grandTotal)}</strong></div>;
}

function OrderForm({ catalog, initial, editing, onSave, onBack, busy, submitError, onClearSubmitError }: {
  catalog: Catalog; initial: PoDraft; editing: boolean; onSave: (draft: PoDraft) => void; onBack: () => void; busy: boolean;
  submitError: string; onClearSubmitError: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [fieldError, setFieldError] = useState<{ key: string; message: string } | null>(null);
  const update = <K extends keyof PoDraft,>(key: K, value: PoDraft[K]) => setDraft((previous) => ({ ...previous, [key]: value }));
  const updateSupplierType = (supplierType: PoSupplierType | "") => setDraft((previous) => ({
    ...previous, supplierType, items: previous.items.map((item) => ({ ...item,
      gstRate: supplierType === "URD" ? 0 : item.gstRate,
      recoverableGst: supplierType !== "URD",
    })),
  }));
  const updateLine = (index: number, patch: Partial<PoItemInput>) => setDraft((previous) => ({
    ...previous, items: previous.items.map((item, at) => at === index ? { ...item, ...patch } : item),
  }));
  const lastPrice = (sku: string, variant: string, piecesPerUnit: number, supplierId = draft.supplierId) => {
    const previous = previousPurchasePrice(catalog.purchases, sku, variant, supplierId);
    return previous ? Math.round(previous.pricePerPiece * piecesPerUnit * 100) / 100 : 0;
  };
  const inlineError = (key: string) => fieldError?.key === key
    ? <small className="po-field-error" role="alert">{fieldError.message}</small>
    : null;
  const lineError = Boolean(fieldError?.key.startsWith("line-") || submitError.includes("duplicates product"));
  const visibleError = fieldError?.message || submitError;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const controls = form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea");
    const invalid = Array.from(controls).find((control) =>
      !control.disabled && (!control.validity.valid || (control.required && !control.value.trim())));
    if (invalid) {
      const label = invalid.dataset.validationLabel || invalid.getAttribute("aria-label") || "This field";
      const message = invalid.validity.valueMissing || !invalid.value.trim()
        ? `${label} is required.`
        : `Enter a valid ${label.toLowerCase()}.`;
      setFieldError({ key: invalid.dataset.validationKey || label, message });
      window.requestAnimationFrame(() => {
        invalid.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        invalid.focus({ preventScroll: true });
      });
      return;
    }
    const selectedLines = new Map<string, number>();
    const duplicate = draft.items.reduce<{ index: number; firstIndex: number } | null>((found, item, index) => {
      if (found || !item.sku) return found;
      const key = JSON.stringify([item.sku, item.variant.trim()]);
      const firstIndex = selectedLines.get(key);
      if (firstIndex !== undefined) return { index, firstIndex };
      selectedLines.set(key, index);
      return null;
    }, null);
    if (duplicate) {
      const key = `line-${duplicate.index}-product`;
      const message = `Line ${duplicate.index + 1} is the same product and variant as line ${duplicate.firstIndex + 1}. Keep one line and increase its quantity, or choose a different product or variant.`;
      setFieldError({ key, message });
      window.requestAnimationFrame(() => {
        const product = form.querySelector<HTMLSelectElement>(`[data-validation-key="${key}"]`);
        product?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        product?.focus({ preventScroll: true });
      });
      return;
    }
    setFieldError(null);
    onSave(draft);
  };
  return <form className="supplier-form-card" noValidate onSubmit={submit}
    onChangeCapture={(event) => {
      const control = event.target;
      if (control instanceof HTMLElement && control.dataset.validationKey === fieldError?.key) setFieldError(null);
      if (control instanceof HTMLElement && submitError) onClearSubmitError();
    }}>
    <h3>{editing ? "Edit purchase order" : "Create purchase order"}</h3>
    {!catalog.suppliers.length && <p role="status">Add an active vendor in Vendor Details before creating a purchase order.</p>}
    <div className="product-form-grid">
      <label>Vendor<select required data-validation-key="supplier" data-validation-label="Vendor" aria-invalid={fieldError?.key === "supplier"} value={draft.supplierId} onChange={(e) => {
        const supplierId = e.target.value;
        setDraft((previous) => ({ ...previous, supplierId, items: previous.items.map((item) =>
          item.sku ? { ...item, unitPrice: lastPrice(item.sku, item.variant, item.piecesPerUnit, supplierId) } : item) }));
      }}>
        <option value="">Select vendor</option>{catalog.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
      </select>{inlineError("supplier")}</label>
      <label>PO date<input required data-validation-key="po-date" data-validation-label="PO date" aria-invalid={fieldError?.key === "po-date"} type="date" value={draft.poDate} onChange={(e) => update("poDate", e.target.value)} />{inlineError("po-date")}</label>
      <label>Shipping charges<input data-validation-key="shipping" data-validation-label="Shipping charges" aria-invalid={fieldError?.key === "shipping"} type="number" min="0" max="1000000" step="0.01" value={draft.shipping || ""} placeholder="0" onChange={(e) => update("shipping", Number(e.target.value))} />{inlineError("shipping")}</label>
      <label className="form-wide">Delivery address<textarea required data-validation-key="delivery-address" data-validation-label="Delivery address" aria-invalid={fieldError?.key === "delivery-address"} maxLength={1500} rows={2} value={draft.deliveryAddress} onChange={(e) => update("deliveryAddress", e.target.value)} />{inlineError("delivery-address")}</label>
    </div>
    <div className={`report-table-wrap po-lines-wrap${lineError ? " po-lines-wrap-error" : ""}`}><table className="report-detail-table po-line-table">
      <thead><tr><th>Product</th><th>Variant / size</th><th>Unit</th><th>Qty</th><th>Pieces / unit</th><th>Unit price</th><th>Vendor type</th><th>Total</th><th /></tr></thead>
      <tbody>{draft.items.map((item, index) => {
        const sizes = Object.keys(catalog.sizes[item.sku] || {});
        const options = catalog.types[item.sku] === "size" ? sizes : (catalog.variants[item.sku] || [])
          .map((variant, at) => ({ ...variant, label: variant.name || `Option ${at + 1}` })).filter((variant) => Number.isFinite(variant.stock)).map((variant) => variant.label);
        const field = (key: "quantity" | "piecesPerUnit" | "unitPrice", label: string, min: number, max: number, step = "1") => {
          const required = key === "quantity" || key === "piecesPerUnit";
          const value = item[key] === 0 ? "" : item[key];
          const validationKey = `line-${index}-${key}`;
          return <><input aria-label={label + " for line " + (index + 1)} data-validation-key={validationKey}
            data-validation-label={`${label} for line ${index + 1}`} aria-invalid={fieldError?.key === validationKey}
            required={required} type="number" min={min} max={max} step={step} placeholder="0"
            disabled={key === "piecesPerUnit" && item.unit === "Pieces"}
            value={value} onChange={(e) => {
              const next = Number(e.target.value);
              updateLine(index, key === "piecesPerUnit"
                ? { piecesPerUnit: next, unitPrice: lastPrice(item.sku, item.variant, next) }
                : { [key]: next });
            }} />{inlineError(validationKey)}</>;
        };
        return <tr key={index}>
          <td data-label="Product"><select aria-label={"Product for line " + (index + 1)} data-validation-key={`line-${index}-product`}
            data-validation-label={`Product for line ${index + 1}`} aria-invalid={fieldError?.key === `line-${index}-product`}
            required value={item.sku} onChange={(e) => {
            setFieldError(null);
            onClearSubmitError();
            updateLine(index, { sku: e.target.value, variant: "", unitPrice: lastPrice(e.target.value, "", item.piecesPerUnit) });
          }}><option value="">Select product</option>{catalog.products.map((product) => <option key={product.sku} value={product.sku}>{product.name} · {product.sku}</option>)}</select>{inlineError(`line-${index}-product`)}</td>
          <td data-label="Variant / size">{options.length ? <><select aria-label={"Variant for line " + (index + 1)}
            data-validation-key={`line-${index}-variant`} data-validation-label={`Variant for line ${index + 1}`}
            aria-invalid={fieldError?.key === `line-${index}-variant`} required value={item.variant}
            onChange={(e) => updateLine(index, { variant: e.target.value, unitPrice: lastPrice(item.sku, e.target.value, item.piecesPerUnit) })}>
            <option value="">Select option</option>{[...new Set(options)].map((option) => <option key={option}>{option}</option>)}</select>{inlineError(`line-${index}-variant`)}</> : "—"}</td>
          <td data-label="Unit"><select aria-label={"Unit for line " + (index + 1)} value={item.unit} onChange={(e) => {
            const piecesPerUnit = e.target.value === "Pairs" ? 2 : 1;
            updateLine(index, { unit: e.target.value as PoItemInput["unit"], piecesPerUnit, unitPrice: lastPrice(item.sku, item.variant, piecesPerUnit) });
          }}>{poUnits.map((unit) => <option key={unit}>{unit}</option>)}</select></td>
          <td data-label="Qty">{field("quantity", "Quantity", 1, 10000)}</td><td data-label="Pieces / unit">{field("piecesPerUnit", "Pieces per unit", 1, 10000)}</td>
          <td data-label="Unit price">{field("unitPrice", "Unit price", 0.01, 1000000, "0.01")}
            <small>{(() => {
              if (!item.sku || (options.length && !item.variant)) return "Select a product and option";
              if (!draft.supplierId) return "Select a vendor to find its previous purchase price";
              const previous = previousPurchasePrice(catalog.purchases, item.sku, item.variant, draft.supplierId);
              return previous ? `Previous received purchase: ${money(lastPrice(item.sku, item.variant, item.piecesPerUnit))} · ${previous.purchaseDate}`
                : catalog.purchases.some((purchase) => purchase.status !== "Draft" && purchase.status !== "Cancelled"
                  && Array.isArray(purchase.lines) && purchase.lines.some((line) => line.productSku === item.sku
                    && (line.variantName || "") === item.variant && Number(line.receivedQuantity) > 0 && Number(line.unitPrice) > 0))
                  ? "First purchase from this vendor — price can be left blank"
                  : "First purchase — price can be left blank";
            })()}</small></td>
          <td data-label="Vendor type"><select aria-label={"Vendor type for line " + (index + 1)}
            data-validation-key={`line-${index}-supplier-type`} data-validation-label={`Vendor type for line ${index + 1}`}
            aria-invalid={fieldError?.key === `line-${index}-supplier-type`} required value={draft.supplierType}
            onChange={(e) => updateSupplierType(e.target.value as PoSupplierType | "")}>
            <option value="">Select type</option><option value="RD">RD – Registered Dealer</option><option value="URD">URD – Unregistered Dealer</option>
          </select>{inlineError(`line-${index}-supplier-type`)}</td>
          <td data-label="Total">{item.unitPrice > 0 ? money(poLineAmounts(item).total) : "Price pending"}</td>
          <td data-label="Action"><button type="button" className="module-secondary" disabled={draft.items.length < 2 || busy}
            onClick={() => { setFieldError(null); onClearSubmitError(); update("items", draft.items.filter((_, at) => at !== index)); }}>Remove</button></td>
        </tr>;
      })}</tbody></table></div>
    <button type="button" className="module-secondary" disabled={busy || draft.items.length >= 100} onClick={() => { setFieldError(null); onClearSubmitError(); update("items", [...draft.items, { ...blankItem(), recoverableGst: draft.supplierType !== "URD" }]); }}>+ Add product</button>
    <Totals items={draft.items} shipping={draft.shipping} />
    {visibleError && <div className="po-submit-error" role="alert"><strong>Cannot create purchase order</strong><span>{visibleError}</span></div>}
    <div className="module-actions"><button className="module-secondary" type="button" onClick={onBack} disabled={busy}>Back</button>
      <button className="module-primary" type="submit" disabled={busy || !catalog.suppliers.length}>{busy ? "Confirming…" : "Confirm purchase order"}</button></div>
  </form>;
}

const workflow: Partial<Record<PoStatus, [PoStatus, string][]>> = {
  Draft: [["Pending Approval", "Submit for approval"]],
  "Pending Approval": [["Approved", "Approve"], ["Draft", "Return to draft"]],
};

function OrderLines({ order, receive, change }: {
  order: PurchaseOrder; receive?: Record<string, string>; change?: (id: string, value: string) => void;
}) {
  return <div className="report-table-wrap"><table className="report-detail-table">
    <thead><tr><th>Product</th><th>Ordered (pieces)</th><th>Received</th><th>Pending</th><th>Unit price</th><th>Line total</th>{receive && <th>Accept (pieces)</th>}</tr></thead>
    <tbody>{order.items.map((line) => <tr key={line.id}><td><strong>{line.product_name}</strong><small>{line.sku}{line.variant ? ` · ${line.variant}` : ""}</small></td>
      <td>{line.quantity * line.pieces_per_unit}{line.unit !== "Pieces" && <small>{line.quantity} {line.unit}</small>}</td>
      <td>{line.received}</td><td>{pendingPoPieces(line)}</td><td>{line.unit_price > 0 ? money(line.unit_price) : "Pending"}</td><td>{line.unit_price > 0 ? money(poLineAmounts(poItemInput(line)).total) : "Pending"}</td>
      {receive && <td><input type="number" aria-label={`Accepted pieces for ${line.product_name} ${line.variant}`} min="0" step="1" max={Math.min(10000, pendingPoPieces(line))}
        disabled={pendingPoPieces(line) === 0} value={receive[line.id] ?? ""} placeholder="0" onChange={(e) => change?.(line.id, e.target.value)} /></td>}
    </tr>)}</tbody>
  </table></div>;
}

function ReceiptHistory({ order }: { order: PurchaseOrder }) {
  return <div><h4>Receipt history</h4>{!order.receipts?.length ? <p>No deliveries recorded.</p> : <ul>
    {order.receipts.map((receipt) => <li key={receipt.id}>
      <strong>{receipt.supplier_invoice_number}</strong> · Invoice dated {receipt.invoice_date} · Received {new Date(receipt.received_at).toLocaleString("en-IN")} · {receipt.actor}
      <ul>{Object.entries(receipt.quantities).map(([id, qty]) => <li key={id}>{order.items.find((item) => item.id === id)?.product_name || id} · {qty} pieces</li>)}</ul>
      {receipt.invoice_lines && Object.keys(receipt.invoice_lines).length > 0 && <p>Invoice total {money(receipt.invoice_total || 0)} · Shipping {money(receipt.invoice_shipping || 0)}{receipt.variance_approved ? ` · Variance accepted: ${receipt.variance_reason}` : " · Matched"}</p>}
      {receipt.notes && <p>{receipt.notes}</p>}
    </li>)}</ul>}</div>;
}

export default function PurchaseOrdersWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [view, setView] = useState<"list" | "details" | "create" | "edit">("list");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [list, setList] = useState<PoList | null>(null);
  const [filters, setFilters] = useState({ search: "", supplierId: "", from: "", to: "", page: "1" });
  const [order, setOrder] = useState<PurchaseOrder | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [createFormKey, setCreateFormKey] = useState("");
  const requestId = useRef("");
  const submitLock = useRef(false);
  useEffect(() => {
    let active = true;
    loadCatalog().then((data) => { if (active) { setCatalog(data); setCatalogError(""); } }, (failure) => { if (active) setCatalogError(errorText(failure)); });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    const refreshVendors = () => setReload((current) => current + 1);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === "fanzzy-suppliers") refreshVendors();
    };
    window.addEventListener("fanzzy-suppliers-updated", refreshVendors);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("fanzzy-suppliers-updated", refreshVendors);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);
  useEffect(() => {
    if (view !== "list") return;
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true); setError("");
      poRequest<PoList>("?" + new URLSearchParams(filters)).then((data) => { if (active) setList(data); },
        (failure) => { if (active) { setList(null); setError(errorText(failure)); } })
        .finally(() => { if (active) setLoading(false); });
    }, 160);
    return () => { active = false; clearTimeout(timer); };
  }, [filters, view, reload]);
  const filter = (key: keyof typeof filters, value: string) => setFilters((current) => ({ ...current, page: "1", [key]: value }));
  const run = async (action: () => Promise<void>) => {
    if (submitLock.current) return;
    submitLock.current = true; setBusy(true); setError("");
    try { await action(); } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); submitLock.current = false; }
  };
  const showOrder = (id: string) => void run(async () => {
    setOrder(await poRequest<PurchaseOrder>("/" + id)); setView("details");
  });
  const save = (draft: PoDraft) => void run(async () => {
    let saved = view === "edit" && order
      ? await poRequest<PurchaseOrder>("/" + order.id, "PATCH", { ...draft, revision: order.revision })
      : await poRequest<PurchaseOrder>("", "POST", { ...draft, requestId: requestId.current });
    if (saved.status === "Draft") saved = await poRequest<PurchaseOrder>("/" + saved.id, "PATCH", { status: "Pending Approval" });
    if (saved.status === "Pending Approval") saved = await poRequest<PurchaseOrder>("/" + saved.id, "PATCH", { status: "Approved" });
    setOrder(saved); setView("details"); onNotify(`${saved.po_number} saved.`);
  });
  const changeStatus = (status: PoStatus) => {
    if (!order) return;
    if (status === "Cancelled" && !window.confirm(`Cancel ${order.po_number}? Any goods already received will remain in inventory.`)) return;
    void run(async () => {
      setOrder(await poRequest<PurchaseOrder>("/" + order.id, "PATCH", { status }));
      onNotify(`${order.po_number} updated to ${status}.`);
    });
  };
  const back = () => { setError(""); setView("list"); };
  const page = Number(filters.page);
  return <section className="panel module-workspace purchase-entry-workspace po-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">PURCHASE CONTROL</p><h2>Purchase orders</h2></div>
      {view === "list" && <button className="module-primary" disabled={readOnlyPreview || !catalog || busy} onClick={() => {
        setError(""); requestId.current = crypto.randomUUID(); setCreateFormKey(requestId.current); setView("create");
      }}>Create purchase order</button>}</div>
    {error && view !== "create" && view !== "edit" && <p className="field-help" role="alert">{error}</p>}
    {catalogError && <p className="field-help" role="alert">Vendor or product list unavailable. {catalogError} <button className="module-secondary" onClick={() => setReload((n) => n + 1)}>Retry</button></p>}
    {!catalog && !catalogError && <p role="status">Loading vendors and products…</p>}
    {view === "list" && <>
      <div className="product-form-grid">
        <label>Search<input maxLength={150} placeholder="PO number or vendor" value={filters.search} onChange={(e) => filter("search", e.target.value)} /></label>
        <label>Vendor<select value={filters.supplierId} onChange={(e) => filter("supplierId", e.target.value)}><option value="">All vendors</option>{catalog?.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>From<input type="date" value={filters.from} onChange={(e) => filter("from", e.target.value)} /></label>
        <label>To<input type="date" value={filters.to} onChange={(e) => filter("to", e.target.value)} /></label>
      </div>
      {loading ? <p role="status">Loading purchase orders…</p> : !list ? <button className="module-secondary" onClick={() => setReload((n) => n + 1)}>Retry</button>
        : !list.orders.length ? <p className="supplier-bill-empty" role="status">{list.notice || "No purchase orders match these filters."}</p>
        : <div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>PO number</th><th>Vendor</th><th>Date</th><th>Total</th><th /></tr></thead>
          <tbody>{list.orders.map((row) => <tr key={row.id}><td>{row.po_number}</td><td>{row.supplier.name}</td><td>{row.po_date}</td>
            <td>{row.items.some((item) => item.unit_price <= 0) ? "Price pending" : money(poTotals(row.items.map(poItemInput), row.shipping).grandTotal)}</td>
            <td><button className="module-secondary" disabled={busy} onClick={() => showOrder(row.id)}>View</button></td></tr>)}</tbody></table></div>}
      {list && <div className="module-actions"><button className="module-secondary" disabled={loading || page <= 1} onClick={() => filter("page", String(page - 1))}>Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(list.total / list.pageSize))}</span><button className="module-secondary" disabled={loading || page * list.pageSize >= list.total}
          onClick={() => filter("page", String(page + 1))}>Next</button></div>}
    </>}
    {(view === "create" || view === "edit") && catalog && <OrderForm key={view === "edit" ? order?.id : createFormKey} catalog={catalog}
      initial={view === "edit" && order ? toDraft(order) : blankDraft()} editing={view === "edit"} onSave={save}
      onBack={view === "edit" ? () => { setError(""); setView("details"); } : back} busy={busy} submitError={error} onClearSubmitError={() => setError("")} />}
    {view === "details" && order && <article className="supplier-form-card">
      <div className="module-workspace-head"><div><h3>{order.po_number}</h3><p>{order.supplier.name} · {order.po_date}</p></div>
        <div className="module-actions"><button className="module-secondary" onClick={back} disabled={busy}>Back to orders</button>
          <button className="module-secondary" onClick={() => { if (!openPurchaseOrderPrint(order)) setError("Could not prepare the purchase order for printing."); }}>Print / Save PDF</button>
          {order.status === "Draft" && <button className="module-secondary" disabled={!catalog || busy} onClick={() => { setError(""); setView("edit"); }}>Edit draft</button>}
          {(workflow[order.status] || []).map(([status, label]) => <button key={status} className="module-primary" disabled={busy} onClick={() => changeStatus(status)}>{label}</button>)}
          {!["Cancelled", "Fully Received"].includes(order.status) && <button className="module-secondary delete-action" disabled={readOnlyPreview || busy} onClick={() => changeStatus("Cancelled")}>Cancel order</button>}
        </div></div>
      <div className="product-form-grid"><p><strong>Deliver to</strong><br />{order.delivery_address}</p>
        {order.expected_delivery && <p><strong>Expected delivery</strong><br />{order.expected_delivery}</p>}
        {order.payment_terms && <p><strong>Payment terms</strong><br />{order.payment_terms}</p>}
        <p><strong>Vendor</strong><br />{order.supplier.name}{order.supplier.address || order.supplier.location ? <><br />{order.supplier.address || order.supplier.location}</> : null}</p></div>
      <OrderLines order={order} />
      <Totals items={order.items.map(poItemInput)} shipping={order.shipping} />
      {order.terms && <p><strong>Terms and conditions</strong><br />{order.terms}</p>}
      {order.notes && <p><strong>Notes</strong><br />{order.notes}</p>}
      <ReceiptHistory order={order} />
    </article>}
  </section>;
}

export function PurchaseOrderReceiptWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [results, setResults] = useState<PoList | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PurchaseOrder | null>(null);
  const [receive, setReceive] = useState<Record<string, string>>({});
  const [invoiceLines, setInvoiceLines] = useState<Record<string, PoInvoiceLine>>({});
  const [invoiceShipping, setInvoiceShipping] = useState("");
  const [varianceApproved, setVarianceApproved] = useState(false);
  const [varianceReason, setVarianceReason] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const requestId = useRef("");
  const inFlight = useRef(false);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true); setListError("");
      poRequest<PoList>("?" + new URLSearchParams({ receivable: "true", search, page: String(page) }))
        .then((data) => { if (active) setResults(data); }, (failure) => { if (active) { setResults(null); setListError(errorText(failure)); } })
        .finally(() => { if (active) setLoading(false); });
    }, 160);
    return () => { active = false; clearTimeout(timer); };
  }, [search, page, retry]);

  const choose = async (id: string) => {
    if (inFlight.current) return;
    inFlight.current = true; setSelected(null); setBusy(true); setError("");
    try {
      if (!id) return;
      const order = await poRequest<PurchaseOrder>("/" + id);
      setSelected(order); setReceive({}); setInvoiceLines({}); setInvoiceShipping("");
      setVarianceApproved(false); setVarianceReason(""); setInvoiceNumber(""); setInvoiceDate(today()); setNotes("");
      requestId.current = crypto.randomUUID();
    } catch (failure) { setError(errorText(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const accept = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || inFlight.current) return;
    const quantities = Object.fromEntries(Object.entries(receive).map(([key, value]) => [key, Number(value)]).filter(([, value]) => Number(value) > 0));
    if (!Object.keys(quantities).length) { setError("Enter at least one accepted quantity."); return; }
    const initialComparison = comparePoReceipt(selected, quantities, invoiceLines, Number(invoiceShipping), 0);
    const comparison = comparePoReceipt(selected, quantities, invoiceLines, Number(invoiceShipping), initialComparison.calculatedTotal);
    if (comparison.differences.length && (!varianceApproved || !varianceReason.trim())) {
      setError("Resolve the differences or approve them with a reason before accepting goods."); return;
    }
    inFlight.current = true; setBusy(true); setError("");
    try {
      const selectedLines = Object.fromEntries(Object.keys(quantities).map((id) => [id, invoiceLines[id]]));
      const order = await poRequest<PurchaseOrder>(`/${selected.id}/receipts`, "POST", { receiptId: requestId.current, invoiceNumber, invoiceDate, notes, quantities,
        invoiceLines: selectedLines, invoiceShipping: Number(invoiceShipping), invoiceTotal: comparison.calculatedTotal, invoiceVerified: true,
        varianceApproved: comparison.differences.length > 0 && varianceApproved, varianceReason: comparison.differences.length ? varianceReason : "" });
      setSelected(order); setReceive({}); setInvoiceLines({}); setInvoiceShipping("");
      setVarianceApproved(false); setVarianceReason(""); setInvoiceNumber(""); setNotes(""); requestId.current = crypto.randomUUID();
      setRetry((n) => n + 1); onNotify(`Goods received for ${order.po_number}. Stock and weighted cost updated.`);
    } catch (failure) { setError(errorText(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const changeReceive = (id: string, value: string) => {
    setReceive((current) => {
      const next = { ...current, [id]: value };
      const accepted = Object.values(next).reduce((sum, quantity) => sum + (Number(quantity) || 0), 0);
      const ordered = selected?.items.reduce((sum, item) => sum + item.quantity * item.pieces_per_unit, 0) || 0;
      const allocatedShipping = ordered > 0 ? (selected?.shipping || 0) * accepted / ordered : 0;
      setInvoiceShipping(allocatedShipping ? String(Math.round(allocatedShipping * 100) / 100) : "");
      return next;
    });
    const item = selected?.items.find((line) => line.id === id);
    if (item) setInvoiceLines((current) => ({ ...current, [id]: {
      quantity: Number(value) || 0, unitPrice: current[id]?.unitPrice ?? item.unit_price,
      discountPercent: current[id]?.discountPercent ?? item.discount_percent,
      gstRate: current[id]?.gstRate ?? item.gst_rate,
    } }));
    setVarianceApproved(false);
  };
  const quantities = Object.fromEntries(Object.entries(receive).map(([key, value]) => [key, Number(value)]).filter(([, value]) => Number(value) > 0));
  const comparisonDraft = selected && Object.keys(quantities).length ? comparePoReceipt(selected, quantities, invoiceLines,
    Number(invoiceShipping), 0) : null;
  const comparison = selected && comparisonDraft ? comparePoReceipt(selected, quantities, invoiceLines,
    Number(invoiceShipping), comparisonDraft.calculatedTotal) : null;
  const updateInvoiceLine = (id: string, key: keyof PoInvoiceLine, value: number) => {
    setInvoiceLines((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
    setVarianceApproved(false);
  };
  return <section className="panel module-workspace purchase-entry-workspace po-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">PURCHASE CONTROL</p><h2>Purchase order receipt</h2></div></div>
    <div className="supplier-form-card">
      <div className="product-form-grid">
        <label>Find a purchase order<input placeholder="PO number or vendor" maxLength={150} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /></label>
        <label>Purchase order<select disabled={loading || busy} value={selected?.id || ""} onChange={(e) => void choose(e.target.value)}>
          <option value="">Select an order</option>
          {selected && !results?.orders.some((row) => row.id === selected.id) && <option value={selected.id}>{selected.po_number} · {selected.supplier.name}</option>}
          {results?.orders.map((row) => <option key={row.id} value={row.id}>{row.po_number} · {row.supplier.name}</option>)}
        </select></label>
      </div>
      {loading && <p role="status">Loading receivable purchase orders…</p>}
      {listError && <p role="alert">{listError} <button className="module-secondary" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
      {!loading && !listError && !results?.orders.length && <p>No purchase orders are awaiting delivery.</p>}
      {results && results.total > results.pageSize && <div className="module-actions">
        <button className="module-secondary" disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button className="module-secondary" disabled={page * results.pageSize >= results.total || busy} onClick={() => setPage(page + 1)}>Next</button></div>}
      {error && <p role="alert">{error}</p>}
      {selected && <><h3>{selected.po_number} · {selected.supplier.name}</h3>
        {canReceivePo(selected.status) ? <form onSubmit={(e) => void accept(e)}>
          <div className="product-form-grid">
            <label>Vendor invoice number<input required maxLength={120} value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} /></label>
            <label>Invoice date<input required type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></label>
            <label className="form-wide">Receipt notes<textarea maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          </div>
          <OrderLines order={selected} receive={receive} change={changeReceive} />
          {comparison && <section className="po-invoice-match" aria-label="Invoice and purchase order comparison">
            <h4>Compare vendor invoice with PO</h4>
            <p>Enter the quantities and prices printed on the vendor invoice. The PO values stay visible beside them.</p>
            <div className="report-table-wrap"><table className="report-detail-table po-match-table"><thead><tr>
              <th>Product</th><th>Accepted</th><th>Invoice qty (pieces)</th><th>PO / invoice unit price</th>
              <th>PO / invoice discount %</th><th>PO / invoice GST %</th><th>PO amount</th><th>Invoice amount</th><th>Match</th>
            </tr></thead><tbody>{comparison.lineResults.map((line) => {
              const invoice = invoiceLines[line.item.id];
              return <tr key={line.item.id}><td>{line.item.product_name}<small>{line.item.variant || line.item.sku}</small></td>
                <td>{line.received}</td><td><input aria-label={`Invoice quantity for ${line.item.product_name}`} required type="number" min="1" step="1" value={invoice?.quantity || ""} onChange={(e) => updateInvoiceLine(line.item.id, "quantity", Number(e.target.value))} /></td>
                <td><small>{money(line.item.unit_price)}</small><input aria-label={`Invoice unit price for ${line.item.product_name}`} required type="number" min="0.01" step="0.01" placeholder="0" value={invoice?.unitPrice || ""} onChange={(e) => updateInvoiceLine(line.item.id, "unitPrice", Number(e.target.value))} /></td>
                <td><small>{line.item.discount_percent}%</small><input aria-label={`Invoice discount for ${line.item.product_name}`} type="number" min="0" max="100" step="0.01" placeholder="0" value={invoice?.discountPercent || ""} onChange={(e) => updateInvoiceLine(line.item.id, "discountPercent", Number(e.target.value))} /></td>
                <td><small>{line.item.gst_rate}%</small><input aria-label={`Invoice GST for ${line.item.product_name}`} type="number" min="0" max="100" step="0.01" placeholder="0" value={invoice?.gstRate || ""} onChange={(e) => updateInvoiceLine(line.item.id, "gstRate", Number(e.target.value))} /></td>
                <td>{money(line.expected)}</td><td>{money(line.actual)}</td><td>{line.differences.length ? <span className="po-variance">Different</span> : <span className="po-match">Matched</span>}</td></tr>;
            })}</tbody></table></div>
            <div className="product-form-grid">
              <label>Purchase Entry shipping<input type="number" min="0" step="0.01" placeholder="0" value={invoiceShipping} onChange={(e) => { setInvoiceShipping(e.target.value); setVarianceApproved(false); }} /></label>
              <label>Purchase Entry total<input readOnly value={comparison.calculatedTotal.toFixed(2)} /></label>
            </div>
            <p>PO amount for accepted goods: {money(comparison.expectedTotal)} · Calculated invoice amount: {money(comparison.calculatedTotal)}</p>
            {comparison.differences.length ? <div className="po-variance-summary" role="status"><strong>Differences to review</strong><ul>{comparison.differences.map((difference) => <li key={difference}>{difference}</li>)}</ul></div>
              : <p className="po-match" role="status">Invoice matches the PO for these goods.</p>}
            {comparison.differences.length > 0 && <div className="product-form-grid"><label className="form-wide po-check"><input type="checkbox" checked={varianceApproved} onChange={(e) => setVarianceApproved(e.target.checked)} />Approve these invoice differences</label>
              <label className="form-wide">Reason for accepting variance<textarea required={varianceApproved} maxLength={1000} value={varianceReason} onChange={(e) => setVarianceReason(e.target.value)} /></label></div>}
          </section>}
          <button className="module-primary" type="submit" disabled={busy || !comparison || (comparison.differences.length > 0 && (!varianceApproved || !varianceReason.trim()))}>{busy ? "Recording…" : "Accept goods and update stock"}</button>
        </form> : <OrderLines order={selected} />}
        <ReceiptHistory order={selected} />
      </>}
    </div>
  </section>;
}
