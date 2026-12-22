import { purchaseLineAmounts, type Purchase } from "./purchase-entry";

export const poStatuses = ["Draft", "Pending Approval", "Approved", "Sent", "Partially Received", "Fully Received", "Cancelled"] as const;
export const poUnits = ["Pieces", "Pairs", "Sets", "Boxes"] as const;
export type PoStatus = typeof poStatuses[number];
export type PoUnit = typeof poUnits[number];
export type PoSupplierType = "RD" | "URD";
export type PoItemInput = {
  sku: string; variant: string; unit: PoUnit; quantity: number; piecesPerUnit: number;
  unitPrice: number; discountPercent: number; gstRate: number; recoverableGst: boolean;
};
export type PoDraft = {
  supplierId: string; supplierType: PoSupplierType | ""; poDate: string; expectedDelivery: string; deliveryAddress: string;
  paymentTerms: string; notes: string; terms: string; shipping: number; items: PoItemInput[];
};
export type PoItem = {
  id: string; sku: string; product_name: string; variant: string; unit: PoUnit; quantity: number;
  pieces_per_unit: number; unit_price: number; discount_percent: number; gst_rate: number;
  recoverable_gst: boolean; received: number;
};
export type PoReceipt = {
  id: string; supplier_invoice_number: string; invoice_date: string; notes: string;
  received_at: string; actor: string; quantities: Record<string, number>;
  invoice_lines?: Record<string, PoInvoiceLine>; invoice_shipping?: number; invoice_total?: number;
  variance_approved?: boolean; variance_reason?: string;
};
export type PoInvoiceLine = { quantity: number; unitPrice: number; discountPercent: number; gstRate: number };
export type PurchaseOrder = {
  id: string; po_number: string; status: PoStatus; supplier_id: string;
  supplier_type?: PoSupplierType;
  supplier: { name: string; address?: string; gstin?: string; email?: string; phone?: string; location?: string };
  po_date: string; expected_delivery: string | null; delivery_address: string; payment_terms: string;
  notes: string; terms: string; shipping: number; revision: number; items: PoItem[];
  history?: { id: number; status: PoStatus; actor: string; occurred_at: string }[];
  receipts?: PoReceipt[];
};
export type PoList = { orders: PurchaseOrder[]; total: number; pageSize: number; sourceAvailable?: boolean; notice?: string };

export const poItemInput = (item: PoItem): PoItemInput => ({
  sku: item.sku, variant: item.variant, unit: item.unit, quantity: item.quantity,
  piecesPerUnit: item.pieces_per_unit, unitPrice: item.unit_price, discountPercent: item.discount_percent,
  gstRate: item.gst_rate, recoverableGst: item.recoverable_gst,
});
export function previousPurchasePrice(purchases: Purchase[], sku: string, variant: string, supplierId: string) {
  if (!supplierId) return null;
  const matches = purchases.flatMap((purchase) => {
    if (purchase.supplierId !== supplierId || purchase.status === "Draft" || purchase.status === "Cancelled" || !Array.isArray(purchase.lines)) return [];
    return purchase.lines.filter((line) => line.productSku === sku && (line.variantName || "") === variant
      && Number(line.receivedQuantity) > 0 && Number(line.unitPrice) > 0 && Number(line.piecesPerUnit) > 0)
      .map((line) => ({
        purchaseId: purchase.id, purchaseDate: purchase.purchaseDate || "", createdAt: purchase.createdAt || "",
        supplierId: purchase.supplierId || "", supplierName: purchase.supplierName,
        pricePerPiece: line.unitPrice / line.piecesPerUnit,
      }));
  });
  return matches
    .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.createdAt.localeCompare(a.createdAt))[0] || null;
}
export const pendingPoPieces = (item: PoItem) => Math.max(0, item.quantity * item.pieces_per_unit - item.received);
export const canReceivePo = (status: PoStatus) => status === "Approved" || status === "Sent" || status === "Partially Received";
export const poLineAmounts = (item: PoItemInput) => purchaseLineAmounts({ ...item, id: "", productSku: item.sku,
  productName: "", freeQuantity: 0, receivedQuantity: 0 });
const money = (value: number) => Math.round(value * 100) / 100;
export const poTotals = (items: PoItemInput[], shipping: number) => {
  const amounts = items.map(poLineAmounts);
  const subtotal = money(amounts.reduce((sum, line) => sum + line.gross, 0));
  const discount = money(amounts.reduce((sum, line) => sum + line.discount, 0));
  const gst = money(amounts.reduce((sum, line) => sum + line.gst, 0));
  return { subtotal, discount, gst, shipping: money(shipping), grandTotal: money(subtotal - discount + gst + shipping) };
};
export const poInvoiceLineTotal = (line: PoInvoiceLine, piecesPerUnit: number) => money(
  line.quantity / piecesPerUnit * line.unitPrice * (1 - line.discountPercent / 100) * (1 + line.gstRate / 100));
export function comparePoReceipt(order: PurchaseOrder, quantities: Record<string, number>, invoiceLines: Record<string, PoInvoiceLine>,
  invoiceShipping: number, invoiceTotal: number) {
  const accepted = order.items.filter((item) => quantities[item.id] > 0);
  const lineResults = accepted.map((item) => {
    const invoice = invoiceLines[item.id];
    const received = quantities[item.id];
    const expected = money(received / item.pieces_per_unit * item.unit_price * (1 - item.discount_percent / 100) * (1 + item.gst_rate / 100));
    const actual = invoice ? poInvoiceLineTotal(invoice, item.pieces_per_unit) : 0;
    const differences = !invoice ? ["Invoice details missing"] : [
      invoice.quantity !== received ? "Invoice quantity differs from accepted goods" : "",
      invoice.unitPrice !== item.unit_price ? "Unit price differs" : "",
      invoice.discountPercent !== item.discount_percent ? "Discount differs" : "",
      invoice.gstRate !== item.gst_rate ? "GST differs" : "",
    ].filter(Boolean);
    return { item, received, expected, actual, differences };
  });
  const expectedShipping = money(order.shipping * accepted.reduce((sum, row) => sum + quantities[row.id], 0) /
    order.items.reduce((sum, item) => sum + item.quantity * item.pieces_per_unit, 0));
  const calculatedTotal = money(lineResults.reduce((sum, line) => sum + line.actual, 0) + invoiceShipping);
  const expectedTotal = money(lineResults.reduce((sum, line) => sum + line.expected, 0) + expectedShipping);
  const differences = [
    ...lineResults.flatMap((line) => line.differences.map((difference) => `${line.item.product_name}: ${difference}`)),
    Math.abs(invoiceShipping - expectedShipping) > 0.01 ? "Shipping differs from the PO allocation" : "",
    Math.abs(invoiceTotal - calculatedTotal) > 0.01 ? "Invoice total differs from its calculated lines" : "",
    Math.abs(invoiceTotal - expectedTotal) > 0.01 ? "Invoice total differs from the PO amount for these goods" : "",
  ].filter(Boolean);
  return { lineResults, expectedShipping, expectedTotal, calculatedTotal, differences };
}

export class PoValidationError extends Error {}
const invalid = (message: string): never => { throw new PoValidationError(message); };
const object = (value: unknown) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return invalid("Invalid purchase order data.");
  return value as Record<string, unknown>;
};
const text = (value: unknown, label: string, max: number, required = false) => {
  if (value == null && !required) return "";
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) return invalid(`Enter a valid ${label}.`);
  return value.trim();
};
const number = (value: unknown, label: string, min: number, max: number, integer = false) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) return invalid(`Enter a valid ${label}.`);
  return integer ? value : money(value);
};
const date = (value: unknown, label: string, required = false) => {
  const input = text(value, label, 10, required);
  if (!input) return "";
  const parsed = new Date(input + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input) return invalid(`Enter a valid ${label}.`);
  return input;
};
export const poUuid = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function parsePoDraft(input: unknown): PoDraft {
  const data = object(input);
  const supplierType = data.supplierType === "RD" || data.supplierType === "URD"
    ? data.supplierType : invalid("Select RD or URD vendor type.");
  const poDate = date(data.poDate, "PO date", true);
  const expectedDelivery = date(data.expectedDelivery, "delivery date");
  if (expectedDelivery && expectedDelivery < poDate) invalid("Expected delivery cannot precede the PO date.");
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 100) return invalid("Add between 1 and 100 purchase order lines.");
  const selected = new Map<string, number>();
  const items = data.items.map((item, index): PoItemInput => {
    const row = object(item);
    const sku = text(row.sku, "product", 150, true);
    const variant = text(row.variant, "variant", 150);
    const key = JSON.stringify([sku, variant]);
    const firstLine = selected.get(key);
    if (firstLine !== undefined) {
      invalid(`Cannot create purchase order: line ${index + 1} duplicates product ${sku}${variant ? ` (${variant})` : ""} on line ${firstLine + 1}. Keep one line and increase its quantity, or choose a different product or variant.`);
    }
    selected.set(key, index);
    const unit = row.unit as PoUnit;
    if (!poUnits.includes(unit)) invalid("Select an available unit.");
    const gstRate = number(row.gstRate, "GST rate", 0, 100);
    if (supplierType === "URD" && gstRate !== 0) invalid("URD purchase orders cannot include GST charged by the vendor.");
    return {
      sku, variant, unit, quantity: number(row.quantity, "quantity", 1, 10000, true),
      piecesPerUnit: unit === "Pieces" ? 1 : number(row.piecesPerUnit, "pieces per unit", 1, 10000, true),
      unitPrice: number(row.unitPrice, "unit price", 0, 1000000), discountPercent: number(row.discountPercent, "discount", 0, 100),
      gstRate, recoverableGst: supplierType === "URD" ? false : row.recoverableGst !== false,
    };
  });
  return {
    supplierId: text(data.supplierId, "vendor", 150, true), supplierType, poDate, expectedDelivery,
    deliveryAddress: text(data.deliveryAddress, "delivery address", 1500, true),
    paymentTerms: text(data.paymentTerms, "payment terms", 1000), notes: text(data.notes, "notes", 3000),
    terms: text(data.terms, "terms and conditions", 4000), shipping: number(data.shipping, "shipping charge", 0, 1000000),
    items,
  };
}

export function parsePoReceipt(input: unknown) {
  const data = object(input);
  if (data.invoiceVerified !== true) invalid("Verify the vendor invoice before receiving goods.");
  if (!poUuid(data.receiptId)) invalid("A unique receipt reference is required.");
  const pairs = Object.entries(object(data.quantities));
  if (!pairs.length || pairs.length > 100) invalid("Enter at least one received quantity.");
  const quantities = Object.fromEntries(pairs.map(([id, qty]) => {
    if (!poUuid(id)) invalid("Invalid purchase order item.");
    return [id, number(qty, "received quantity", 1, 10000, true)];
  }));
  const rawLines = object(data.invoiceLines);
  if (Object.keys(rawLines).length !== pairs.length || Object.keys(rawLines).some((id) => !(id in quantities))) invalid("Enter invoice details for every received product.");
  const invoiceLines = Object.fromEntries(pairs.map(([id]) => {
    const line = object(rawLines[id]);
    return [id, { quantity: number(line.quantity, "invoice quantity", 1, 10000, true),
      unitPrice: number(line.unitPrice, "invoice unit price", 0, 1000000),
      discountPercent: number(line.discountPercent, "invoice discount", 0, 100),
      gstRate: number(line.gstRate, "invoice GST", 0, 100) } satisfies PoInvoiceLine];
  }));
  const varianceApproved = data.varianceApproved === true;
  const varianceReason = text(data.varianceReason, "variance reason", 1000);
  if (varianceApproved && !varianceReason) invalid("Explain why the invoice variance is accepted.");
  return { receiptId: data.receiptId, quantities, invoiceLines,
    invoiceShipping: number(data.invoiceShipping, "invoice shipping", 0, 1000000),
    invoiceTotal: number(data.invoiceTotal, "invoice total", 0, 1000000000), varianceApproved, varianceReason,
    invoiceNumber: text(data.invoiceNumber, "vendor invoice number", 120, true),
    invoiceDate: date(data.invoiceDate, "invoice date", true), notes: text(data.notes, "receipt notes", 2000) };
}

export function parsePoList(url: URL) {
  const value = (key: string) => url.searchParams.get(key);
  const status = text(value("status"), "status", 40);
  if (status && !poStatuses.includes(status as PoStatus)) invalid("Invalid purchase order status.");
  const from = date(value("from"), "start date");
  const to = date(value("to"), "end date");
  if (from && to && from > to) invalid("End date cannot precede the start date.");
  return { search: text(value("search"), "search", 150), supplierId: text(value("supplierId"), "vendor", 150), status, from, to,
    page: number(Number(value("page") || 1), "page", 1, 10000, true), receivable: value("receivable") === "true" };
}
