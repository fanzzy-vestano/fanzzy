"use client";
import { browserLocalStorage } from "../../lib/browser-storage";


import { Fragment, useEffect, useMemo, useState } from "react";
import { dataCacheKey } from "../../lib/catalog/data-cache-key";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import {
  fetchCatalogProducts,
  fetchStoreSetting,
  isSupabaseReady,
  saveCatalogProduct,
  saveStoreSetting,
  updateCatalogProductVisibility,
  type CatalogProduct,
} from "../../lib/supabase/catalog";
import {
  baseQuantity,
  cancelPurchase,
  inventoryKey,
  normalizePurchaseLineUnit,
  purchaseId,
  purchaseInvoiceDiscount,
  purchaseLineAmounts,
  purchaseLineTotal,
  quantityFromPurchaseLineTotal,
  purchaseTotals,
  receivePurchase,
  withOpeningPurchaseCosts,
  type Purchase,
  type PurchaseLine,
  type PurchaseStatus,
  type WeightedCosts,
} from "../../lib/purchase-entry";
import { appendMovement, type InventoryMovement } from "../../lib/inventory-ledger";
import { adminApiFetch } from "../../lib/site-api-client";
import { purchaseVendorOptions, type PurchaseVendor } from "../../lib/purchase-vendors";
import { fetchPurchaseVendorProfiles } from "../../lib/purchase-vendors-client";
import { type PoList, type PurchaseOrder } from "../../lib/purchase-order";
import { calculateAutomaticSellingPrice, parseProductPricingRules, productPriceMode, type ProductPricingRule } from "../../lib/product-pricing";
import { mergeProductSupplierAssignments } from "../../lib/product-supplier-filter";

type Supplier = PurchaseVendor;
type Variant = { name: string; size?: string; stock?: number; image?: string };
type Draft = Omit<Purchase, "id" | "createdAt" | "status" | "payments" | "receipts">;
const purchaseStorageKey = "fanzzy-purchase-entries";
const costsStorageKey = "fanzzy-weighted-average-costs-v1";
const today = () => new Date().toISOString().slice(0, 10);
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value || 0);
const productChoiceLabel = (product: CatalogProduct) => `${product.name} · ${product.sku}`;
const exactProductMatch = (products: CatalogProduct[], query: string) => {
  const normalized = query.trim().toLocaleLowerCase();
  return products.find((product) => productChoiceLabel(product).toLocaleLowerCase() === normalized || product.sku.toLocaleLowerCase() === normalized || product.name.toLocaleLowerCase() === normalized);
};
const number = (value: unknown) => Math.max(0, Number(value) || 0);
const catalogStatusForStock = (stock: number) => stock <= 0 ? "Draft" : stock < 10 ? "Low stock" : "Published";
const escapePrintValue = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (character) => {
  switch (character) {
    case "&": return "&amp;";
    case "<": return "&lt;";
    case ">": return "&gt;";
    case "\"": return "&quot;";
    case "'": return "&#39;";
    default: return character;
  }
});
const blankLine = (): PurchaseLine => ({ id: `line-${crypto.randomUUID?.() || Date.now()}`, productSku: "", productName: "", unit: "Pieces", quantity: 1, freeQuantity: 0, piecesPerUnit: 1, unitPrice: 0, gstRate: 0, discountPercent: 0, recoverableGst: true, receivedQuantity: 0 });
const blankDraft = (supplier?: Supplier): Draft => ({ supplierId: supplier?.id, supplierName: supplier?.name || "", supplierInvoiceNumber: "", purchaseDate: today(), supplierInvoiceDate: today(), expectedDeliveryDate: "", notes: "", companyState: "Kerala", supplierState: supplier?.location || "", totalDiscount: 0, totalDiscountPercent: 0, totalDiscountMode: "amount", splitTotalDiscount: false, additionalCharges: 0, roundOff: 0, lines: [blankLine()] });
const statusClass = (status: PurchaseStatus) => status.toLowerCase().replaceAll(" ", "-");
const parseCosts = (value: string | null) => {
  try { return value ? JSON.parse(value) as WeightedCosts : {}; } catch { return {}; }
};
const parseSuppliers = (value: string | null) => {
  try {
    const parsed = value ? JSON.parse(value) as Supplier[] : [];
    return purchaseVendorOptions(Array.isArray(parsed) ? parsed.filter((supplier) => typeof supplier?.name === "string") : []);
  } catch { return purchaseVendorOptions([]); }
};
const parseVariants = (value: string | null) => {
  try { const parsed = value ? JSON.parse(value) as Record<string, Variant[]> : {}; return parsed && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
};
const parseSizeStocks = (value: string | null): Record<string, Record<string, number | "">> => {
  try { const parsed = value ? JSON.parse(value) : {}; return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
};
const parsePurchases = (value: string | null): Purchase[] => {
  try {
    const parsed = value ? JSON.parse(value) as Array<Partial<Purchase> & Record<string, unknown>> : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((record) => {
      if (Array.isArray(record.lines) && record.id && record.supplierName) return [{
        ...record, id: String(record.id), supplierName: String(record.supplierName), supplierInvoiceNumber: String(record.supplierInvoiceNumber || ""),
        purchaseDate: String(record.purchaseDate || record.createdAt || today()), status: (record.status || "Draft") as PurchaseStatus,
        totalDiscount: number(record.totalDiscount), totalDiscountPercent: Math.min(100, number(record.totalDiscountPercent)), totalDiscountMode: record.totalDiscountMode === "percent" || (!record.totalDiscountMode && number(record.totalDiscountPercent) > 0) ? "percent" : "amount", splitTotalDiscount: record.splitTotalDiscount === true, additionalCharges: number(record.additionalCharges), roundOff: Number(record.roundOff) || 0,
        lines: record.lines as PurchaseLine[], payments: Array.isArray(record.payments) ? record.payments : [], receipts: Array.isArray(record.receipts) ? record.receipts : [], createdAt: String(record.createdAt || record.entryAt || new Date().toISOString()),
      } satisfies Purchase];
      // Preserve historical one-line records created before the purchase-document model.
      if (!record.id || !record.productSku || !record.supplierName) return [];
      const quantity = Math.max(1, Math.floor(number(record.quantity)));
      const received = record.status === "Confirmed" ? quantity : 0;
      return [{ id: String(record.id), supplierName: String(record.supplierName), supplierInvoiceNumber: "Legacy entry", purchaseDate: String(record.entryAt || today()), totalDiscount: 0, totalDiscountPercent: 0, totalDiscountMode: "amount", splitTotalDiscount: false, additionalCharges: 0, roundOff: 0, status: received ? "Received" : "Confirmed", lines: [{ ...blankLine(), id: `legacy-${record.id}`, productSku: String(record.productSku), productName: String(record.productName || record.productSku), quantity, unitPrice: number(record.costPerUnit), receivedQuantity: received }], payments: [], receipts: received ? [{ id: `legacy-receipt-${record.id}`, receivedAt: String(record.confirmedAt || record.entryAt || new Date().toISOString()), quantities: { [`legacy-${record.id}`]: received } }] : [], notes: String(record.notes || ""), createdAt: String(record.entryAt || new Date().toISOString()) }];
    });
  } catch { return []; }
};

export default function PurchaseEntryWorkspace({ onNotify, onAddProduct }: { onNotify: (message: string) => void; onAddProduct?: () => void }) {
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [variants, setVariants] = useState<Record<string, Variant[]>>({});
  const [sizeStocks, setSizeStocks] = useState<Record<string, Record<string, number | "">>>({});
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [pricingRules, setPricingRules] = useState<Record<string, ProductPricingRule>>({});
  const [costs, setCosts] = useState<WeightedCosts>({});
  const [draft, setDraft] = useState<Draft>(blankDraft());
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | PurchaseStatus>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [purchaseFormOpen, setPurchaseFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [visibilitySavingSku, setVisibilitySavingSku] = useState("");
  const [productQueries, setProductQueries] = useState<Record<string, string>>({});
  const [lineTotalInputs, setLineTotalInputs] = useState<Record<string, string>>({});
  const [lineTotalErrors, setLineTotalErrors] = useState<Record<string, string>>({});
  const [activeProductLineId, setActiveProductLineId] = useState<string | null>(null);
  const [activeProductIndex, setActiveProductIndex] = useState(0);
  const [productPickerRect, setProductPickerRect] = useState<{ left: number; top: number; bottom: number; width: number } | null>(null);

  const persist = async (nextPurchases: Purchase[], nextCosts = costs) => {
    setSaving(true);
    const [purchaseError, costError] = await Promise.all([
      saveStoreSetting("purchaseEntries", JSON.stringify(nextPurchases)),
      saveStoreSetting("weightedAverageCostsV1", JSON.stringify(nextCosts)),
    ]);
    try { browserLocalStorage.setItem(purchaseStorageKey, JSON.stringify(nextPurchases)); browserLocalStorage.setItem(costsStorageKey, JSON.stringify(nextCosts)); } catch { /* shared setting remains source of truth */ }
    setPurchases(nextPurchases); setCosts(nextCosts); setSaving(false);
    if (purchaseError || costError) onNotify("Purchase saved locally; shared storage needs attention");
    return Boolean(purchaseError || costError);
  };
  const saveProductSupplierAssignments = async (purchase: Purchase) => {
    const current = await fetchStoreSetting("productSupplierNames");
    // Do not risk replacing a shared assignment map when it could not be read.
    if (current.error) return true;
    const next = mergeProductSupplierAssignments(
      current.value,
      purchase.supplierName,
      purchase.lines.map((line) => line.productSku),
    );
    const error = await saveStoreSetting("productSupplierNames", JSON.stringify(next));
    if (!error) window.dispatchEvent(new Event("fanzzy-products-updated"));
    return Boolean(error);
  };

  useEffect(() => {
    let active = true;
    void Promise.all([fetchStoreSetting("purchaseEntries"), fetchPurchaseVendorProfiles(), fetchStoreSetting("productVariants"), fetchStoreSetting("productSizeStock"), fetchStoreSetting("weightedAverageCostsV1"), fetchCatalogProducts(), fetchStoreSetting("productPricing")]).then(([purchaseResult, supplierResult, variantResult, sizeStockResult, costResult, catalogResult, pricingResult]) => {
      if (!active) return;
      if (supplierResult.error) onNotify(supplierResult.error.message);
      const nextSuppliers = parseSuppliers(supplierResult.value || browserLocalStorage.getItem("fanzzy-suppliers"));
      setPurchases(parsePurchases(purchaseResult.value || browserLocalStorage.getItem(purchaseStorageKey)));
      setCosts(parseCosts(costResult.value || browserLocalStorage.getItem(costsStorageKey)));
      setSuppliers(nextSuppliers); setVariants(parseVariants(variantResult.value)); setSizeStocks(parseSizeStocks(sizeStockResult.value)); setProducts(catalogResult.data || []); setPricingRules(parseProductPricingRules(pricingResult.value));
      setDraft((current) => current.supplierName ? current : blankDraft(nextSuppliers.find((supplier) => supplier.isDefault) || nextSuppliers[0]));
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const refreshProducts = () => {
      void Promise.all([fetchCatalogProducts(), fetchStoreSetting("productVariants"), fetchStoreSetting("productSizeStock"), fetchStoreSetting("productPricing")]).then(([result, variantResult, sizeStockResult, pricingResult]) => {
        if (!result.error && result.data) setProducts(result.data);
        if (!variantResult.error) setVariants(parseVariants(variantResult.value));
        if (!sizeStockResult.error) setSizeStocks(parseSizeStocks(sizeStockResult.value));
        if (!pricingResult.error) setPricingRules(parseProductPricingRules(pricingResult.value));
      });
    };
    window.addEventListener("fanzzy-products-updated", refreshProducts);
    window.addEventListener("storage", refreshProducts);
    return () => {
      window.removeEventListener("fanzzy-products-updated", refreshProducts);
      window.removeEventListener("storage", refreshProducts);
    };
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await adminApiFetch("/admin/purchase-orders?receivable=true&page=1", { cache: "no-store" });
        const result = await response.json() as PoList;
        if (active && response.ok && Array.isArray(result.orders)) setPurchaseOrders(result.orders);
      } catch { /* Standalone Purchase Entry remains available when the PO service is offline. */ }
    })();
    return () => { active = false; };
  }, []);

  const selectedSupplier = suppliers.find((supplier) => supplier.id === draft.supplierId || supplier.name === draft.supplierName);
  const variantOptionsForSku = (sku: string): Variant[] => variants[sku]?.length ? variants[sku] : products.find((product) => product.sku === sku)?.variants ?? [];
  const defaultSupplier = () => suppliers.find((supplier) => supplier.isDefault) || suppliers[0];
  const openNewPurchase = () => {
    setLineTotalInputs({}); setLineTotalErrors({});
    setDraft(blankDraft(defaultSupplier()));
    setProductQueries({});
    setActiveProductLineId(null);
    setEditingId(null);
    setPurchaseFormOpen(true);
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>(".purchase-entry-form-card")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const closePurchaseForm = () => {
    if (saving) return;
    setLineTotalInputs({}); setLineTotalErrors({});
    setDraft(blankDraft(defaultSupplier()));
    setProductQueries({});
    setActiveProductLineId(null);
    setEditingId(null);
    setPurchaseFormOpen(false);
  };
  const draftTotals = purchaseTotals({ ...draft, payments: [] });
  const draftInvoiceDiscount = purchaseInvoiceDiscount(draft);
  const draftLineTaxable = draft.lines.reduce((total, line) => total + purchaseLineAmounts(line).taxable, 0);
  const setLine = (id: string, patch: Partial<PurchaseLine>) => {
    setLineTotalInputs({});
    setLineTotalErrors({});
    setDraft((current) => ({ ...current, lines: current.lines.map((line) => line.id === id ? normalizePurchaseLineUnit({ ...line, ...patch }) : line) }));
  };
  const changeLineTotal = (id: string, value: string) => {
    setLineTotalInputs((current) => ({ ...current, [id]: value }));
    const index = draft.lines.findIndex((line) => line.id === id);
    const result = quantityFromPurchaseLineTotal(draft, index, Number(value));
    setLineTotalErrors((current) => ({ ...current, [id]: result.error }));
    if (result.quantity !== null) setDraft((current) => ({ ...current, lines: current.lines.map((line) => line.id === id ? { ...line, quantity: result.quantity! } : line) }));
  };
  const focusPurchaseControl = (selector: string) => {
    window.requestAnimationFrame(() => {
      const control = document.querySelector<HTMLElement>(`.purchase-entry-form-card ${selector}`);
      if (!control) return;
      control.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      control.focus({ preventScroll: true });
      control.classList.add("purchase-field-attention");
      window.setTimeout(() => control.classList.remove("purchase-field-attention"), 1800);
    });
  };
  const duplicatePurchaseLine = (id: string, sku: string, variantName = "") => draft.lines.find((line) => line.id !== id && line.productSku === sku && (line.variantName || "") === variantName);
  const selectProduct = (id: string, sku: string) => {
    const product = products.find((item) => item.sku === sku);
    if (product && !variantOptionsForSku(sku).length && duplicatePurchaseLine(id, sku)) {
      onNotify(`${product.name} is already in this purchase. Update its quantity instead.`);
      return false;
    }
    setLine(id, { productSku: sku, productName: product?.name || "", unitPrice: number(product?.cost), variantName: "", discountAmount: undefined });
    return true;
  };
  const chooseVariant = (id: string, sku: string, variantName: string) => {
    const product = products.find((item) => item.sku === sku);
    if (variantName && duplicatePurchaseLine(id, sku, variantName)) {
      onNotify(`${product?.name || sku} · ${variantName} is already in this purchase. Update its quantity instead.`);
      return;
    }
    setLine(id, { variantName });
  };
  const searchProduct = (id: string, value: string, selectedSku: string) => {
    const selectedProduct = products.find((product) => product.sku === selectedSku);
    const isEditingSelection = Boolean(selectedProduct && value !== productChoiceLabel(selectedProduct));
    setProductQueries((current) => ({ ...current, [id]: value }));
    setActiveProductLineId(id);
    setActiveProductIndex(0);
    // Typing only filters the picker. Selection is an explicit Enter/click action,
    // otherwise an exact product name continually replaces the customer's input.
    if (selectedSku && (!value.trim() || isEditingSelection)) selectProduct(id, "");
  };
  const chooseProduct = (id: string, product: CatalogProduct) => {
    if (selectProduct(id, product.sku)) {
      setProductQueries((current) => ({ ...current, [id]: productChoiceLabel(product) }));
      setActiveProductLineId(null);
    }
  };
  useEffect(() => {
    if (!activeProductLineId) return;
    const updatePickerRect = () => {
      const input = Array.from(document.querySelectorAll<HTMLInputElement>("[data-purchase-product-line]"))
        .find((element) => element.dataset.purchaseProductLine === activeProductLineId);
      if (!input) return setActiveProductLineId(null);
      const rect = input.getBoundingClientRect();
      setProductPickerRect({ left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width });
    };
    updatePickerRect();
    window.addEventListener("scroll", updatePickerRect, true);
    window.addEventListener("resize", updatePickerRect);
    return () => {
      window.removeEventListener("scroll", updatePickerRect, true);
      window.removeEventListener("resize", updatePickerRect);
    };
  }, [activeProductLineId]);
  const setWebsiteVisibility = async (sku: string, customerVisible: boolean) => {
    const product = products.find((item) => item.sku === sku);
    if (!product || visibilitySavingSku) return;
    setVisibilitySavingSku(sku);
    const error = await updateCatalogProductVisibility(sku, customerVisible);
    if (error && isSupabaseReady) {
      setVisibilitySavingSku("");
      onNotify(`Could not change Website Visibility for ${product.name}: ${error.message}`);
      return;
    }
    const updated = { ...product, customerVisible };
    const nextProducts = products.map((item) => item.sku === sku ? updated : item);
    setProducts(nextProducts);
    try {
      const cached = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      const parsed: unknown = cached ? JSON.parse(cached) : [];
      const nextCache = Array.isArray(parsed) && parsed.length
        ? parsed.some((item) => item && typeof item === "object" && (item as { sku?: unknown }).sku === sku)
          ? parsed.map((item) => item && typeof item === "object" && (item as { sku?: unknown }).sku === sku ? { ...(item as Record<string, unknown>), customerVisible } : item)
          : [...parsed, { ...updated, id: sku }]
        : nextProducts;
      browserLocalStorage.setItem(dataCacheKey("fanzzy-products"), JSON.stringify(nextCache));
    } catch {
      // The shared catalog is still the source of truth when local storage is unavailable.
    }
    window.dispatchEvent(new Event("fanzzy-products-updated"));
    setVisibilitySavingSku("");
    onNotify(error
      ? `${product.name} Website Visibility changed locally; shared catalog needs attention`
      : `${product.name} Website Visibility: ${customerVisible ? "Enabled" : "Disabled"}`);
  };
  const websiteVisibilityToggle = (product: CatalogProduct) => {
    const enabled = product.customerVisible !== false;
    const label = `Website Visibility: ${enabled ? "Enabled" : "Disabled"}`;
    return <button
      className={`purchase-product-visibility${enabled ? " is-enabled" : ""}`}
      type="button"
      role="switch"
      aria-label={`${label} for ${product.name}`}
      aria-checked={enabled}
      title={enabled ? "Visible on the website and available for online purchase when in stock" : "Hidden from the website; still available in POS"}
      disabled={Boolean(visibilitySavingSku)}
      onClick={() => void setWebsiteVisibility(product.sku, !enabled)}
    >{label}</button>;
  };
  const savePurchase = async (nextStatus: "Draft" | "Confirmed") => {
    const invalidTotal = draft.lines.find((line) => lineTotalErrors[line.id]);
    if (invalidTotal) { focusPurchaseControl(`[data-line-total="${invalidTotal.id}"]`); return onNotify(lineTotalErrors[invalidTotal.id]); }
    if (visibilitySavingSku) return onNotify("Wait for the Website Visibility change to finish.");
    if (!draft.supplierName.trim()) { focusPurchaseControl(".product-form-grid label:nth-of-type(1) select"); return onNotify("Select a vendor."); }
    if (!draft.supplierInvoiceNumber.trim()) { focusPurchaseControl(".product-form-grid label:nth-of-type(2) input"); return onNotify("Enter the vendor invoice number."); }
    if (!draft.purchaseDate) { focusPurchaseControl(".product-form-grid label:nth-of-type(3) input"); return onNotify("Select the purchase date."); }
    if (!draft.supplierInvoiceDate) { focusPurchaseControl(".product-form-grid label:nth-of-type(4) input"); return onNotify("Select the invoice date."); }
    if (!draft.lines.length) { focusPurchaseControl(".module-actions button"); return onNotify("Add at least one product."); }
    const missingProductLine = draft.lines.findIndex((line) => !line.productSku || !line.productName || !products.some((product) => product.sku === line.productSku));
    if (missingProductLine >= 0) {
      focusPurchaseControl(`> .report-table-wrap tbody tr:nth-child(${missingProductLine + 1}) td:first-child input`);
      return onNotify("Select a valid product for every purchase row.");
    }
    const missingVariantLine = draft.lines.findIndex((line) => {
      const options = variantOptionsForSku(line.productSku);
      return options.length > 0 && !options.some((variant) => variant.name === line.variantName || variant.size === line.variantName);
    });
    if (missingVariantLine >= 0) {
      focusPurchaseControl(`> .report-table-wrap tbody tr:nth-child(${missingVariantLine + 1}) [data-purchase-field="variantName"]`);
      return onNotify(`Select a variant for ${draft.lines[missingVariantLine].productName} so its stock goes to the correct option.`);
    }
    const incompleteLine = draft.lines.findIndex((line) => number(line.quantity) < 1 || number(line.piecesPerUnit) < 1);
    if (incompleteLine >= 0) {
      const line = draft.lines[incompleteLine];
      const field = number(line.quantity) < 1 ? "quantity" : "piecesPerUnit";
      focusPurchaseControl(`> .report-table-wrap tbody tr:nth-child(${incompleteLine + 1}) [data-purchase-field="${field}"]`);
      return onNotify("Complete every product line before saving.");
    }
    const missingPriceLine = draft.lines.findIndex((line) => number(line.unitPrice) <= 0);
    if (missingPriceLine >= 0) { focusPurchaseControl(`> .report-table-wrap tbody tr:nth-child(${missingPriceLine + 1}) [data-purchase-field="unitPrice"]`); return onNotify("Enter a Unit price greater than ₹0 for every product."); }
    const duplicates = new Set<string>();
    const duplicateLine = draft.lines.findIndex((line) => { const key = inventoryKey(line); if (duplicates.has(key)) return true; duplicates.add(key); return false; });
    if (duplicateLine >= 0) { focusPurchaseControl(`> .report-table-wrap tbody tr:nth-child(${duplicateLine + 1}) td:first-child input`); return onNotify("Use one line per product and variant; edit its quantity instead of duplicating it."); }
    const existing = purchases.find((item) => item.id === editingId);
    const purchase: Purchase = { ...draft, id: existing?.id || purchaseId(), status: nextStatus, payments: existing?.payments || [], receipts: existing?.receipts || [], createdAt: existing?.createdAt || new Date().toISOString(), lines: draft.lines.map((line) => ({ ...line, quantity: Math.floor(number(line.quantity)), freeQuantity: Math.floor(number(line.freeQuantity)), piecesPerUnit: Math.max(1, Math.floor(number(line.piecesPerUnit)),), unitPrice: number(line.unitPrice), gstRate: number(line.gstRate), discountPercent: number(line.discountPercent), receivedQuantity: line.receivedQuantity || 0 })) };
    const nextPurchases = existing ? purchases.map((item) => item.id === purchase.id ? purchase : item) : [purchase, ...purchases];
    if (nextStatus === "Confirmed") {
      const receiptId = `receipt-auto-${purchase.id}`;
      const quantities = Object.fromEntries(purchase.lines.map((line) => [line.id, baseQuantity(line)]));
      try {
        const receivedAt = new Date().toISOString();
        const openingCosts = withOpeningPurchaseCosts(costs, purchase.lines.map((line) => {
          const product = products.find((item) => item.sku === line.productSku);
          const variant = variantOptionsForSku(line.productSku).find((item) => item.name === line.variantName || item.size === line.variantName);
          const stock = line.variantName
            ? number(sizeStocks[line.productSku]?.[variant?.size || line.variantName] ?? variant?.stock)
            : number(product?.stock);
          return { productSku: line.productSku, variantName: line.variantName, stock, cost: number(product?.cost) };
        }), receivedAt);
        const result = receivePurchase(purchase, { id: receiptId, receivedAt, quantities }, openingCosts);
        const deltas = Object.fromEntries(purchase.lines.map((line) => [line.id, quantities[line.id] || 0]));
        await updateInventory(purchase, deltas, result.costs);
        await writeMovements(purchase, deltas, "Purchase Received", receiptId);
        const displayCosts = { ...result.costs };
        result.purchase.lines.forEach((line) => { const variantCost = result.costs[inventoryKey(line)]; if (variantCost) displayCosts[line.productSku] = variantCost; });
        const receivedPurchases = existing ? purchases.map((item) => item.id === result.purchase.id ? result.purchase : item) : [result.purchase, ...purchases];
        const persistenceError = await persist(receivedPurchases, displayCosts);
        const supplierAssignmentError = await saveProductSupplierAssignments(result.purchase);
        setDraft(blankDraft(defaultSupplier())); setEditingId(null); setPurchaseFormOpen(false); setExpanded(result.purchase.id); onNotify(
          persistenceError || supplierAssignmentError
            ? "Purchase confirmed and stock updated; supplier assignment needs attention"
            : "Purchase confirmed; full quantity received and stock updated",
        );
      } catch (error) {
        onNotify(error instanceof Error ? error.message : "Purchase could not be confirmed and received");
      }
      return;
    }
    await persist(nextPurchases); setDraft(blankDraft(defaultSupplier())); setEditingId(null); setPurchaseFormOpen(false); setExpanded(purchase.id); onNotify(nextStatus === "Draft" ? "Purchase draft saved" : "Purchase confirmed; receive goods when they arrive");
  };

  const editDraft = (purchase: Purchase) => {
    if (purchase.status !== "Draft") return;
    setLineTotalInputs({}); setLineTotalErrors({});
    const nextDraft: Draft = {
      supplierId: purchase.supplierId, supplierName: purchase.supplierName, supplierInvoiceNumber: purchase.supplierInvoiceNumber,
      purchaseDate: purchase.purchaseDate, supplierInvoiceDate: purchase.supplierInvoiceDate, expectedDeliveryDate: purchase.expectedDeliveryDate,
      notes: purchase.notes, companyState: purchase.companyState, supplierState: purchase.supplierState,
      totalDiscount: purchase.totalDiscount, totalDiscountPercent: purchase.totalDiscountPercent || 0, totalDiscountMode: purchase.totalDiscountMode || (purchase.totalDiscountPercent ? "percent" : "amount"), splitTotalDiscount: purchase.splitTotalDiscount, additionalCharges: purchase.additionalCharges, roundOff: purchase.roundOff, lines: purchase.lines.map(normalizePurchaseLineUnit),
      purchaseOrderId: purchase.purchaseOrderId,
    };
    setProductQueries({}); setActiveProductLineId(null); setDraft(nextDraft); setEditingId(purchase.id); setPurchaseFormOpen(true); window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const deleteDraft = async (purchase: Purchase) => {
    if (purchase.status !== "Draft" || !window.confirm(`Delete draft ${purchase.id}?`)) return;
    await persist(purchases.filter((item) => item.id !== purchase.id));
    if (editingId === purchase.id) closePurchaseForm();
    onNotify("Purchase draft deleted");
  };

  const updateInventory = async (purchase: Purchase, deltas: Record<string, number>, nextCosts: WeightedCosts) => {
    const nextVariants = structuredClone(variants);
    const nextSizeStocks = structuredClone(sizeStocks);
    let sizeStockChanged = false;
    const deltasBySku = new Map<string, number>();
    for (const line of purchase.lines) {
      const delta = Number(deltas[line.id] || 0);
      if (!delta) continue;
      const product = products.find((item) => item.sku === line.productSku);
      if (!product || Number(product.stock) + delta < 0) throw new Error(`${line.productName} cannot be reversed because its received stock has already been used.`);
      deltasBySku.set(line.productSku, (deltasBySku.get(line.productSku) || 0) + delta);
      const variantRows = nextVariants[line.productSku] ?? structuredClone(variantOptionsForSku(line.productSku));
      if (line.variantName) {
        const row = variantRows.find((item) => item.name === line.variantName || item.size === line.variantName);
        if (!row) throw new Error(`${line.productName} ${line.variantName} no longer exists. Select a valid variant.`);
        const sizeKey = row.size || row.name;
        const isSizeVariant = Boolean(row.size || product.variantType === "size" || nextSizeStocks[line.productSku]);
        const currentStock = isSizeVariant ? number(nextSizeStocks[line.productSku]?.[sizeKey] ?? row.stock) : number(row.stock);
        if (currentStock + delta < 0) throw new Error(`${line.productName} ${line.variantName} has insufficient stock to reverse.`);
        row.stock = currentStock + delta;
        nextVariants[line.productSku] = variantRows;
        if (isSizeVariant) {
          nextSizeStocks[line.productSku] = { ...nextSizeStocks[line.productSku], [sizeKey]: row.stock };
          sizeStockChanged = true;
        }
      }
    }
    for (const [sku, delta] of deltasBySku) {
      const product = products.find((item) => item.sku === sku)!;
      const weighted = purchase.lines.filter((line) => line.productSku === sku).map((line) => nextCosts[inventoryKey(line)]).find(Boolean);
      if (Number(product.stock) + delta < 0) throw new Error(`${product.name} has insufficient stock to reverse.`);
      const pricingRule = pricingRules[sku];
      const price = productPriceMode(pricingRule) === "automatic" && weighted
        ? calculateAutomaticSellingPrice(weighted.cost, pricingRule)
        : product.price;
      const stock = Number(product.stock) + delta;
      const productError = await saveCatalogProduct({ ...product, stock, cost: weighted?.cost ?? product.cost, price, status: catalogStatusForStock(stock) });
      if (productError) throw productError;
    }
    const variantError = await saveStoreSetting("productVariants", JSON.stringify(nextVariants));
    if (variantError) throw variantError;
    if (sizeStockChanged) {
      const sizeStockError = await saveStoreSetting("productSizeStock", JSON.stringify(nextSizeStocks));
      if (sizeStockError) throw sizeStockError;
      setSizeStocks(nextSizeStocks);
    }
    setVariants(nextVariants);
    setProducts((current) => current.map((product) => {
      const delta = purchase.lines.filter((line) => line.productSku === product.sku).reduce((total, line) => total + Number(deltas[line.id] || 0), 0);
      const weighted = purchase.lines.filter((line) => line.productSku === product.sku).map((line) => nextCosts[inventoryKey(line)]).find(Boolean);
      if (!delta) return product;
      const pricingRule = pricingRules[product.sku];
      const price = productPriceMode(pricingRule) === "automatic" && weighted
        ? calculateAutomaticSellingPrice(weighted.cost, pricingRule)
        : product.price;
      const stock = product.stock + delta;
      return { ...product, stock, cost: weighted?.cost ?? product.cost, price, status: catalogStatusForStock(stock) };
    }));
  };

  const writeMovements = async (purchase: Purchase, deltas: Record<string, number>, movementType: "Purchase Received" | "Supplier Return", reference: string) => {
    const stored = await fetchStoreSetting("inventoryMovements");
    let next: InventoryMovement[] = [];
    try { next = stored.value ? JSON.parse(stored.value) as InventoryMovement[] : []; } catch { next = []; }
    for (const line of purchase.lines) {
      const delta = Number(deltas[line.id] || 0);
      if (!delta) continue;
      const product = products.find((item) => item.sku === line.productSku);
      const previousStock = Math.max(0, Number(product?.stock) || 0);
      const receivedPreviously = Math.max(0, Number(line.receivedQuantity) || 0);
      const movement = {
        id: `${movementType === "Purchase Received" ? "receipt" : "supplier-return"}-${purchase.id}-${reference}-${line.id}`,
        transactionId: purchase.id,
        productSku: line.productSku,
        productName: line.productName,
        variantName: line.variantName,
        movementType,
        quantityIn: delta > 0 ? delta : 0,
        quantityOut: delta < 0 ? -delta : 0,
        previousStock,
        updatedStock: Math.max(0, previousStock + delta),
        occurredAt: new Date().toISOString(),
        reference,
        user: "Admin",
        remarks: movementType === "Purchase Received" ? `Receipt against ${purchase.supplierInvoiceNumber}` : `Cancelled purchase; reversed ${receivedPreviously} received units`,
      } satisfies InventoryMovement;
      next = appendMovement(next, movement);
    }
    const error = await saveStoreSetting("inventoryMovements", JSON.stringify(next));
    if (error) throw error;
  };

  const printPurchase = (purchase: Purchase) => {
    const printFrame = document.createElement("iframe");
    printFrame.setAttribute("title", "Purchase print document");
    Object.assign(printFrame.style, { position: "fixed", left: "-10000px", top: "0", width: "900px", height: "700px", border: "0", opacity: "0", pointerEvents: "none" });
    document.body.appendChild(printFrame);
    const printWindow = printFrame.contentWindow;
    if (!printWindow) {
      printFrame.remove();
      return onNotify("Could not open the print dialog. Please try again.");
    }
    const totals = purchaseTotals(purchase);
    const isInterstate = Boolean(purchase.companyState && purchase.supplierState && purchase.companyState.toLowerCase() !== purchase.supplierState.toLowerCase());
    const rows = purchase.lines.map((line) => {
      const amounts = purchaseLineAmounts(line);
      const ordered = `${line.quantity} ${line.unit}${line.freeQuantity ? ` + ${line.freeQuantity} free` : ""}`;
      return `<tr><td><strong>${escapePrintValue(line.productName)}</strong><small>${escapePrintValue(line.productSku)}${line.variantName ? ` · ${escapePrintValue(line.variantName)}` : ""}</small></td><td>${escapePrintValue(ordered)}</td><td>${line.receivedQuantity}</td><td>${escapePrintValue(money(line.unitPrice))}</td><td>${escapePrintValue(line.gstRate)}%</td><td>${escapePrintValue(money(amounts.total))}</td></tr>`;
    }).join("");
    const taxSummary = isInterstate
      ? `IGST ${escapePrintValue(money(totals.igst))}`
      : `CGST ${escapePrintValue(money(totals.cgst))} · SGST ${escapePrintValue(money(totals.sgst))}`;
    const notes = String(purchase.notes || "").trim() ? `<section class="notes"><strong>Notes</strong><p>${escapePrintValue(purchase.notes)}</p></section>` : "";
    let printed = false;
    const triggerPrint = () => {
      if (printed) return;
      printed = true;
      printWindow.focus();
      printWindow.print();
    };
    printWindow.addEventListener("afterprint", () => printFrame.remove(), { once: true });
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Purchase ${escapePrintValue(purchase.id)}</title><style>@page { margin: 14mm; } * { box-sizing: border-box; } html, body { background: #fff; color: #241b1d; font-family: Arial, sans-serif; margin: 0; overflow: visible; } .sheet { margin: 0 auto; max-width: 820px; } .eyebrow { color: #825a47; font-size: 10px; font-weight: 700; letter-spacing: .12em; margin: 0 0 7px; text-transform: uppercase; } h1 { color: #4b1827; font-family: Georgia, serif; font-size: 30px; font-weight: 500; margin: 0; } .header { align-items: flex-start; border-bottom: 1px solid #decfc7; display: flex; justify-content: space-between; padding-bottom: 18px; } .status { border: 1px solid #decfc7; color: #4b1827; font-size: 11px; padding: 8px 11px; text-transform: uppercase; } .metadata { display: grid; gap: 14px; grid-template-columns: repeat(3, 1fr); margin: 22px 0; } .metadata div { border-left: 2px solid #e7ddd6; padding-left: 10px; } .metadata small, th { color: #856f68; font-size: 9px; letter-spacing: .08em; text-transform: uppercase; } .metadata strong { display: block; font-size: 13px; margin-top: 4px; } table { border-collapse: collapse; width: 100%; } th { background: #f7f2ed; padding: 10px; text-align: left; } td { border-bottom: 1px solid #e8dfd9; font-size: 12px; padding: 12px 10px; vertical-align: top; } td:nth-child(n+2), th:nth-child(n+2) { text-align: right; } td small { color: #806f69; display: block; font-size: 10px; margin-top: 3px; } .total { border-top: 2px solid #4b1827; display: grid; gap: 7px; justify-content: end; margin-top: 22px; padding-top: 13px; text-align: right; } .total span { color: #6f5d58; font-size: 11px; } .total strong { color: #4b1827; font-family: Georgia, serif; font-size: 25px; font-weight: 500; } .notes { border-top: 1px solid #decfc7; margin-top: 22px; padding-top: 13px; } .notes strong { color: #4b1827; font-size: 11px; } .notes p { font-size: 12px; line-height: 1.5; margin: 7px 0 0; } .footer { color: #806f69; font-size: 10px; margin-top: 30px; text-align: center; } @media print { html, body { overflow: visible !important; } }</style></head><body><main class="sheet"><header class="header"><div><p class="eyebrow">Fanzzy · Purchase entry</p><h1>Vendor invoice</h1></div><span class="status">${escapePrintValue(purchase.status)}</span></header><section class="metadata"><div><small>Purchase ID</small><strong>${escapePrintValue(purchase.id)}</strong></div><div><small>Vendor / invoice</small><strong>${escapePrintValue(purchase.supplierName)}</strong><strong>${escapePrintValue(purchase.supplierInvoiceNumber)}</strong></div><div><small>Dates</small><strong>Purchase: ${escapePrintValue(purchase.purchaseDate)}</strong><strong>Invoice: ${escapePrintValue(purchase.supplierInvoiceDate)}</strong></div></section><table><thead><tr><th>Product</th><th>Ordered</th><th>Received</th><th>Unit price</th><th>GST</th><th>Line total</th></tr></thead><tbody>${rows}</tbody></table><section class="total"><span>Discount ${escapePrintValue(money(totals.discount))} · Taxable ${escapePrintValue(money(totals.taxableAmount))} · ${taxSummary}</span><strong>Total ${escapePrintValue(money(totals.grandTotal))}</strong></section>${notes}<footer class="footer">Generated by Fanzzy</footer></main></body></html>`);
    printWindow.document.close();
    window.setTimeout(triggerPrint, 250);
  };
  const openPurchasePrintPreview = printPurchase;

  const cancel = async (purchase: Purchase) => {
    if (!window.confirm(`Cancel ${purchase.id}? Received quantities will be removed from inventory only when stock remains available.`)) return;
    try {
      const result = cancelPurchase(purchase);
      const deltas = Object.fromEntries(purchase.lines.map((line) => [line.id, -Number(result.reversal[inventoryKey(line)] || 0)]));
      await updateInventory(purchase, deltas, costs);
      await writeMovements(purchase, deltas, "Supplier Return", "cancelled");
      await persist(purchases.map((item) => item.id === purchase.id ? result.purchase : item)); onNotify("Purchase cancelled and received stock reversed");
    } catch (error) { onNotify(error instanceof Error ? error.message : "Purchase could not be cancelled"); }
  };

  const visible = useMemo(() => purchases.filter((purchase) => {
    const haystack = `${purchase.id} ${purchase.supplierName} ${purchase.supplierInvoiceNumber}`.toLowerCase();
    return (!search || haystack.includes(search.toLowerCase())) && (!status || purchase.status === status) && (!from || purchase.purchaseDate >= from) && (!to || purchase.purchaseDate <= to);
  }).sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate)), [purchases, search, status, from, to]);
  const pageSize = 10; const totalPages = Math.max(1, Math.ceil(visible.length / pageSize)); const displayed = visible.slice((page - 1) * pageSize, page * pageSize);
  const activeLine = draft.lines.find((line) => line.id === activeProductLineId);
  const activeSelectedProduct = products.find((product) => product.sku === activeLine?.productSku);
  const activeQuery = activeLine ? productQueries[activeLine.id] ?? (activeSelectedProduct ? productChoiceLabel(activeSelectedProduct) : activeLine.productName || "") : "";
  const matchingProducts = activeLine ? products.filter((product) => productChoiceLabel(product).toLocaleLowerCase().includes(activeQuery.trim().toLocaleLowerCase())).slice(0, 10) : [];

  return <section className="panel module-workspace purchase-entry-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">PURCHASE CONTROL</p><h2>Purchase entry</h2><p>Create purchase documents without creating duplicate products. Inventory changes only when goods are physically received.</p></div><div className="supplier-bill-header-actions"><div className="module-summary supplier-bills-total"><span><i className="status-light" />{purchases.filter((item) => item.status !== "Received" && item.status !== "Cancelled").length} open purchases</span><strong>{money(purchases.reduce((total, item) => total + purchaseTotals(item).balanceDue, 0))} due</strong></div><button className="module-primary" type="button" onClick={openNewPurchase} disabled={saving}>Create new purchase entry</button></div></div>
    {onAddProduct && <section className="purchase-add-product-panel" aria-label="Add a product for purchasing"><div><h3>Need a new product?</h3><p>Add it to the catalog here, then select it in your purchase entry.</p></div><button className="module-secondary" type="button" disabled={saving} onClick={onAddProduct}>+ Add product</button></section>}
    {purchaseFormOpen && <div className="supplier-form-card purchase-entry-form-card" onFocusCapture={(event) => { const input = event.target; if (input instanceof HTMLInputElement && input.type === "number") input.select(); }}><div><p className="eyebrow">{editingId ? "EDIT PURCHASE DRAFT" : "CREATE PURCHASE"}</p><h3>Invoice, goods and payment</h3><p>Enter the actual vendor invoice and received products. Confirming the Purchase Entry updates stock once.</p></div>
      <div className="product-form-grid">
        <label>Vendor<select value={draft.supplierId || draft.supplierName} onChange={(event) => { const supplier = suppliers.find((item) => item.id === event.target.value || item.name === event.target.value); setDraft((current) => ({ ...current, supplierId: supplier?.id, supplierName: supplier?.name || "", supplierState: supplier?.location || current.supplierState })); }}><option value="">Select vendor</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>Vendor invoice number<input value={draft.supplierInvoiceNumber} onChange={(event) => setDraft((current) => ({ ...current, supplierInvoiceNumber: event.target.value }))} placeholder="INV-0001" /></label>
        <label>Purchase date<input type="date" value={draft.purchaseDate} onChange={(event) => setDraft((current) => ({ ...current, purchaseDate: event.target.value }))} /></label>
        <label>Invoice date<input type="date" value={draft.supplierInvoiceDate} onChange={(event) => setDraft((current) => ({ ...current, supplierInvoiceDate: event.target.value }))} /></label>
        <label>Vendor state<input value={draft.supplierState} onChange={(event) => setDraft((current) => ({ ...current, supplierState: event.target.value }))} placeholder="Kerala" /></label>
        {!suppliers.length && <div className="form-wide field-help">No vendors available. Add a vendor in Vendor Details, then return to this purchase entry.</div>}
        {selectedSupplier && <div className="form-wide field-help"><strong>{selectedSupplier.contactPerson || selectedSupplier.name}</strong>{selectedSupplier.phone && <> · {selectedSupplier.phone}</>}{selectedSupplier.gstin && <> · GSTIN {selectedSupplier.gstin}</>}{selectedSupplier.billingAddress && <><br />{selectedSupplier.billingAddress}</>}</div>}
      </div>
      <div className="report-table-wrap purchase-lines-scroll" role="region" aria-label="Purchase product lines — scroll for more columns" tabIndex={0}>
        <table className="report-detail-table purchase-lines-table">
          <thead><tr><th scope="col">Product</th><th scope="col">Qty</th><th scope="col">Free</th><th scope="col">Pcs/unit</th><th scope="col">Unit price <span aria-hidden="true">*</span></th><th scope="col">GST %</th><th scope="col">Discount</th><th scope="col">Total</th><th scope="col"><span className="admin-visually-hidden">Actions</span></th></tr></thead>
          <tbody>{draft.lines.map((line, lineIndex) => {
            const selectedLineProduct = products.find((product) => product.sku === line.productSku);
            const variantsForProduct = variantOptionsForSku(line.productSku);
            const amounts = purchaseLineAmounts(line);
            const lineTotal = purchaseLineTotal(draft, lineIndex);
            const amountDiscount = line.discountAmount !== undefined;
            return <tr key={line.id}>
              <td><input required data-purchase-product-line={line.id} role="combobox" aria-autocomplete="list" aria-expanded={activeProductLineId === line.id} aria-controls={activeProductLineId === line.id ? "purchase-product-options" : undefined} aria-activedescendant={activeProductLineId === line.id && matchingProducts.length ? `purchase-product-option-${activeProductIndex}` : undefined} value={productQueries[line.id] ?? (selectedLineProduct ? productChoiceLabel(selectedLineProduct) : line.productName || "")} onFocus={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setProductPickerRect({ left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width }); setActiveProductLineId(line.id); setActiveProductIndex(0); }} onBlur={() => setActiveProductLineId(null)} onChange={(event) => searchProduct(line.id, event.target.value, line.productSku)} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); setActiveProductLineId(line.id); setActiveProductIndex((current) => Math.min(current + 1, Math.max(0, matchingProducts.length - 1))); } else if (event.key === "ArrowUp") { event.preventDefault(); setActiveProductIndex((current) => Math.max(0, current - 1)); } else if (event.key === "Enter" && matchingProducts.length && activeProductLineId === line.id) { event.preventDefault(); chooseProduct(line.id, exactProductMatch(matchingProducts, activeQuery) || matchingProducts[Math.max(0, activeProductIndex)]); } else if (event.key === "Escape") setActiveProductLineId(null); }} placeholder="Search product or SKU" aria-label="Search product by name or SKU" autoComplete="off" /><div className="purchase-product-meta"><div className="purchase-variant-picker">{variantsForProduct.length ? <><select data-purchase-field="variantName" required aria-label={`Variant for ${line.productName}`} aria-invalid={!line.variantName || !variantsForProduct.some((variant) => variant.name === line.variantName || variant.size === line.variantName)} value={line.variantName || ""} onChange={(event) => chooseVariant(line.id, line.productSku, event.target.value)}><option value="" disabled>Select variant</option>{variantsForProduct.map((variant, index) => <option key={`${variant.name}-${index}`} value={variant.size || variant.name}>{variant.size || variant.name}</option>)}</select>{!line.variantName && <small className="purchase-variant-required">Select a variant to add stock.</small>}</> : <select aria-label="Variant" disabled><option>Variant</option></select>}</div><div className="purchase-unit-picker"><select aria-label="Unit" value={line.unit} onChange={(event) => setLine(line.id, { unit: event.target.value })}>{["Pieces", "Pairs", "Sets", "Boxes"].map((unit) => <option key={unit}>{unit}</option>)}</select></div></div>{number(line.unitPrice) <= 0 && <small className="purchase-total-disabled-note" id={`line-total-disabled-${line.id}`} role="status">Enter unit price to enable Total.</small>}{selectedLineProduct && websiteVisibilityToggle(selectedLineProduct)}</td>
              <td><input aria-label="Quantity" data-purchase-field="quantity" type="number" min="1" required value={line.quantity > 0 ? String(line.quantity) : ""} onChange={(event) => setLine(line.id, { quantity: number(event.target.value) })} /></td>
              <td><input aria-label="Free quantity" data-purchase-field="freeQuantity" type="number" min="0" value={line.freeQuantity || ""} placeholder="0" onChange={(event) => setLine(line.id, { freeQuantity: number(event.target.value) })} /></td>
              <td><input aria-label="Pieces per unit" data-purchase-field="piecesPerUnit" type="number" min="1" required readOnly={line.unit === "Pieces" || line.unit === "Pairs"} title={line.unit === "Pieces" ? "Pieces always contain 1 piece per unit" : line.unit === "Pairs" ? "Pairs always contain 2 pieces per unit" : undefined} value={line.piecesPerUnit} onChange={(event) => setLine(line.id, { piecesPerUnit: number(event.target.value) || 1 })} /><small className="purchase-stock-added">{baseQuantity(line)} pcs added</small></td>
              <td><input aria-label="Unit price" data-line-unit-price={line.id} data-purchase-field="unitPrice" type="number" min="0.01" step="0.01" required value={line.unitPrice || ""} placeholder="0" onChange={(event) => setLine(line.id, { unitPrice: number(event.target.value) })} /></td>
              <td><input aria-label="GST percentage" type="number" min="0" value={line.gstRate || ""} placeholder="0" onChange={(event) => setLine(line.id, { gstRate: number(event.target.value) })} /></td>
              <td><div className="purchase-line-discount"><input aria-label="Line discount" type="number" min="0" max={amountDiscount ? amounts.gross : 100} step="0.01" value={amountDiscount ? (line.discountAmount ?? "") : (line.discountPercent || "")} placeholder="0" onFocus={(event) => event.currentTarget.select()} onChange={(event) => setLine(line.id, amountDiscount ? { discountAmount: number(event.target.value), discountPercent: 0 } : { discountPercent: number(event.target.value), discountAmount: undefined })} /><select aria-label="Line discount type" value={amountDiscount ? "amount" : "percent"} onChange={(event) => setLine(line.id, { discountPercent: 0, discountAmount: event.target.value === "amount" ? 0 : undefined })}><option value="percent">%</option><option value="amount">₹</option></select></div></td>
              <td className="purchase-line-total"><input aria-label="Line total" data-line-total={line.id} type="number" min="0.01" step="0.01" disabled={number(line.unitPrice) <= 0} aria-invalid={Boolean(lineTotalErrors[line.id])} aria-describedby={number(line.unitPrice) <= 0 ? `line-total-disabled-${line.id}` : lineTotalErrors[line.id] ? `line-total-error-${line.id}` : undefined} title={number(line.unitPrice) <= 0 ? "Enter Unit price first to enable Total and calculate Quantity." : undefined} value={lineTotalInputs[line.id] ?? (lineTotal ? lineTotal.toFixed(2) : "")} placeholder="0" onChange={(event) => changeLineTotal(line.id, event.target.value)} onBlur={() => { if (!lineTotalErrors[line.id]) setLineTotalInputs((current) => { const next = { ...current }; delete next[line.id]; return next; }); }} />{lineTotalErrors[line.id] && <small className="purchase-line-total-error" role="alert" id={`line-total-error-${line.id}`}>{lineTotalErrors[line.id]}</small>}{number(line.unitPrice) > 0 && <small className="purchase-line-calculation">{money(line.unitPrice)} × {line.quantity}<br /><output aria-label="Unit price times quantity" title="Before discounts and GST">{money(amounts.gross)}</output></small>}</td>
              <td><button className="module-secondary purchase-line-remove" aria-label={`Remove purchase line ${lineIndex + 1}`} title="Remove purchase line" type="button" disabled={draft.lines.length === 1} onClick={() => setDraft((current) => ({ ...current, lines: current.lines.filter((item) => item.id !== line.id) }))}><Trash2 size={16} aria-hidden="true" /></button></td>
            </tr>;
          })}</tbody>
        </table>
      <div className="module-actions purchase-lines-actions"><button className="module-secondary" type="button" onClick={() => setDraft((current) => ({ ...current, lines: [...current.lines, blankLine()] }))}>+ Add purchase line</button>{onAddProduct && <button className="module-secondary" type="button" disabled={saving} onClick={onAddProduct}>+ Add product</button>}</div>
      </div>
      <div className="purchase-entry-adjustment-heading"><p className="eyebrow">INVOICE TOTAL</p><h4>Additional invoice adjustments</h4><p>Add an invoice-level discount, extra charges, rounding adjustment, or notes only when they appear on the vendor bill.</p></div>
      <div className="product-form-grid purchase-entry-adjustments"><label>Total discount<div className="purchase-discount-input"><input aria-label="Total discount" type="number" min="0" max={draft.totalDiscountMode === "percent" ? 100 : undefined} step="0.1" value={draft.totalDiscountMode === "percent" ? (draft.totalDiscountPercent || "") : (draft.totalDiscount || "")} placeholder="0" onChange={(event) => setDraft((current) => current.totalDiscountMode === "percent" ? { ...current, totalDiscountPercent: Math.min(100, number(event.target.value)), totalDiscount: 0 } : { ...current, totalDiscount: number(event.target.value), totalDiscountPercent: 0 })} /><select aria-label="Total discount type" value={draft.totalDiscountMode || "amount"} onChange={(event) => setDraft((current) => ({ ...current, totalDiscountMode: event.target.value as "amount" | "percent", totalDiscount: 0, totalDiscountPercent: 0 }))}><option value="amount">₹ Amount</option><option value="percent">% Percentage</option></select></div>{draftLineTaxable <= 0 ? <small className="purchase-discount-help">Add product prices to apply this discount.</small> : draft.totalDiscountMode !== "percent" && number(draft.totalDiscount) > draftLineTaxable ? <small className="purchase-discount-help">Applied discount is limited to {money(draftInvoiceDiscount)}.</small> : null}</label><label className="purchase-split-discount"><input aria-label="Split discount across product rows" aria-describedby="purchase-split-discount-help" type="checkbox" checked={draft.splitTotalDiscount === true} onChange={(event) => setDraft((current) => ({ ...current, splitTotalDiscount: event.target.checked }))} /><span><strong>Split discount across product rows</strong><small id="purchase-split-discount-help">{draft.splitTotalDiscount ? "Proportional allocation is shown in each row." : "Invoice discount is applied only to the total."}</small></span></label><label>Additional charges<input type="number" min="0" value={draft.additionalCharges || ""} placeholder="0" onChange={(event) => setDraft((current) => ({ ...current, additionalCharges: number(event.target.value) }))} /></label><label>Round off<input type="number" step="0.01" value={draft.roundOff || ""} placeholder="0" onChange={(event) => setDraft((current) => ({ ...current, roundOff: Number(event.target.value) || 0 }))} /></label><label className="form-wide">Notes<input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Invoice note or receiving instructions" /></label></div>
      <div className="module-summary supplier-bills-total"><span>Discount {money(draftTotals.discount)} · Taxable {money(draftTotals.taxableAmount)} · {draft.companyState && draft.supplierState && draft.companyState.toLowerCase() !== draft.supplierState.toLowerCase() ? `IGST ${money(draftTotals.igst)}` : `CGST ${money(draftTotals.cgst)} · SGST ${money(draftTotals.sgst)}`}</span><strong>{money(draftTotals.grandTotal)}</strong></div>
      <div className="module-actions"><button className="module-secondary" type="button" onClick={closePurchaseForm} disabled={saving}>{editingId ? "Discard changes" : "Cancel"}</button><button className="module-secondary" type="button" onClick={() => void savePurchase("Draft")} disabled={saving}>Save draft</button><button className="module-primary" type="button" onClick={() => void savePurchase("Confirmed")} disabled={saving}>Confirm & receive purchase</button></div>
    </div>}
    <div className="supplier-bill-summary-list purchase-entry-list"><div className="module-workspace-head"><div><p className="eyebrow">PURCHASE HISTORY</p><h3>{visible.length} purchases</h3><p>Payment and receipt history stay attached to the vendor invoice.</p></div><div className="module-actions"><label>Search<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="ID, vendor or invoice" /></label><label>Status<select value={status} onChange={(event) => { setStatus(event.target.value as "" | PurchaseStatus); setPage(1); }}><option value="">All</option>{["Draft", "Confirmed", "Partially Received", "Received", "Cancelled"].map((item) => <option key={item}>{item}</option>)}</select></label><label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></div></div>
      {!displayed.length ? <div className="supplier-bill-empty">No purchases match these filters.</div> : <div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Purchase ID</th><th>Vendor / invoice</th><th>Date</th><th>Items / quantity</th><th>Grand total</th><th>Status</th><th>Action</th></tr></thead><tbody>{displayed.map((purchase) => { const totals = purchaseTotals(purchase); const units = purchase.lines.reduce((total, line) => total + line.quantity + line.freeQuantity, 0); const linkedPo = purchase.purchaseOrderId ? purchaseOrders.find((po) => po.id === purchase.purchaseOrderId) : undefined; return <Fragment key={purchase.id}><tr><td><strong>{purchase.id}</strong>{linkedPo && <small>{linkedPo.po_number}</small>}</td><td>{purchase.supplierName}<small>{purchase.supplierInvoiceNumber}</small></td><td>{purchase.purchaseDate}</td><td>{purchase.lines.length} / {units}</td><td>{money(totals.grandTotal)}</td><td><span className={`status-pill ${statusClass(purchase.status)}`}>{purchase.status}</span></td><td><button className="module-secondary" type="button" onClick={() => setExpanded(expanded === purchase.id ? null : purchase.id)}>{expanded === purchase.id ? "Hide" : "View"}</button></td></tr>{expanded === purchase.id && <tr key={`${purchase.id}-detail`}><td colSpan={7}><div className="supplier-form-card"><div className="module-workspace-head"><div><h3>{purchase.id}</h3><p>{purchase.notes || "No purchase notes."}</p></div><div className="module-actions"><button className="module-secondary" type="button" onClick={() => openPurchasePrintPreview(purchase)}>Print / PDF</button>{purchase.status === "Draft" && <><button className="module-secondary" type="button" onClick={() => editDraft(purchase)}>Edit draft</button><button className="module-secondary delete-action" type="button" onClick={() => void deleteDraft(purchase)}>Delete draft</button></>}{purchase.status !== "Cancelled" && purchase.status !== "Draft" && <button className="module-secondary delete-action" type="button" onClick={() => void cancel(purchase)} disabled={saving}>Cancel purchase</button>}</div></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Product</th><th>Ordered</th><th>Received</th><th>Price</th><th>GST</th><th>Line total</th></tr></thead><tbody>{purchase.lines.map((line) => <tr key={line.id}><td>{line.productName}<small>{line.productSku}{line.variantName ? ` · ${line.variantName}` : ""}</small>{products.find((product) => product.sku === line.productSku) && websiteVisibilityToggle(products.find((product) => product.sku === line.productSku)!)}</td><td>{line.quantity} {line.unit}{line.freeQuantity ? ` + ${line.freeQuantity} free` : ""}</td><td>{line.receivedQuantity}</td><td>{money(line.unitPrice)}</td><td>{line.gstRate}%</td><td>{money(purchaseLineAmounts(line).total)}</td></tr>)}</tbody></table></div><p className="field-help">Weighted cost is updated per received product or variant. Automatic selling prices are recalculated from weighted cost; legacy manual prices are preserved.</p></div></td></tr>}</Fragment>; })}</tbody></table></div>}<div className="module-actions"><button className="module-secondary" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="module-secondary" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}>Next</button></div>
    </div>
    {purchaseFormOpen && activeLine && productPickerRect && createPortal(
      <div
        id="purchase-product-options"
        className="purchase-product-options"
        role="listbox"
        aria-label="Matching products"
        style={{
          left: Math.max(8, Math.min(productPickerRect.left, window.innerWidth - 328)),
          width: Math.min(320, window.innerWidth - 16),
          ...(productPickerRect.bottom + 250 > window.innerHeight && productPickerRect.top > 250
            ? { bottom: window.innerHeight - productPickerRect.top + 4 }
            : { top: productPickerRect.bottom + 4 }),
        }}
      >
        {matchingProducts.length ? matchingProducts.map((product, index) => <button
          id={`purchase-product-option-${index}`}
          key={product.sku}
          className={index === activeProductIndex ? "is-highlighted" : ""}
          type="button"
          role="option"
          aria-selected={index === activeProductIndex}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => chooseProduct(activeLine.id, product)}
        ><span>{product.name}</span><small>{product.sku}</small></button>) : <p>No matching products. Try another name or SKU.</p>}
      </div>,
      document.body,
    )}
  </section>;
}
