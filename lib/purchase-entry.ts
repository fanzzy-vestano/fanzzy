export type PurchaseStatus = "Draft" | "Confirmed" | "Partially Received" | "Received" | "Cancelled";
export type PurchasePaymentMethod = "Cash" | "UPI" | "Bank Transfer" | "Card" | "Other";

export type PurchasePayment = {
  id: string;
  amount: number;
  method: PurchasePaymentMethod;
  paidAt: string;
  reference?: string;
  notes?: string;
};

export type PurchaseLine = {
  id: string;
  productSku: string;
  productName: string;
  variantName?: string;
  unit: string;
  quantity: number;
  freeQuantity: number;
  piecesPerUnit: number;
  unitPrice: number;
  gstRate: number;
  discountPercent: number;
  discountAmount?: number;
  recoverableGst: boolean;
  receivedQuantity: number;
};

// Apply to editable lines only; historical receipts retain their original packing.
export const normalizePurchaseLineUnit = (line: PurchaseLine): PurchaseLine =>
  line.unit === "Pieces" ? { ...line, piecesPerUnit: 1 }
    : line.unit === "Pairs" ? { ...line, piecesPerUnit: 2 } : line;

export type PurchaseReceipt = {
  id: string;
  receivedAt: string;
  quantities: Record<string, number>;
};

export type Purchase = {
  id: string;
  purchaseOrderId?: string;
  supplierId?: string;
  supplierName: string;
  supplierInvoiceNumber: string;
  purchaseDate: string;
  supplierInvoiceDate?: string;
  expectedDeliveryDate?: string;
  notes?: string;
  companyState?: string;
  supplierState?: string;
  totalDiscount: number;
  totalDiscountPercent?: number;
  totalDiscountMode?: "amount" | "percent";
  splitTotalDiscount?: boolean;
  additionalCharges: number;
  roundOff: number;
  status: PurchaseStatus;
  lines: PurchaseLine[];
  payments: PurchasePayment[];
  receipts: PurchaseReceipt[];
  createdAt: string;
  cancelledAt?: string;
};

export type PurchaseTotals = {
  subtotal: number;
  discount: number;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: "Paid" | "Partial" | "Unpaid";
};

export type WeightedCost = { quantity: number; cost: number; updatedAt: string };
export type WeightedCosts = Record<string, WeightedCost>;

const money = (value: unknown) => Math.round(Math.max(0, Number(value) || 0) * 100) / 100;
const quantity = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
const keyFor = (line: Pick<PurchaseLine, "productSku" | "variantName">) => `${line.productSku}::${line.variantName || ""}`;

// Imported/opening inventory may predate the purchase ledger. Initialize only
// missing entries; an existing ledger (including an explicit zero) wins.
export const withOpeningPurchaseCosts = (costs: WeightedCosts, opening: Array<{
  productSku: string; variantName?: string; stock: number; cost: number;
}>, updatedAt: string): WeightedCosts => {
  const next = { ...costs };
  for (const row of opening) {
    const key = keyFor(row);
    if (Object.hasOwn(next, key) || !Number.isFinite(row.stock) || !Number.isFinite(row.cost) || row.stock <= 0 || row.cost <= 0) continue;
    next[key] = { quantity: quantity(row.stock), cost: money(row.cost), updatedAt };
  }
  return next;
};

export const baseQuantity = (line: PurchaseLine) => quantity((quantity(line.quantity) + quantity(line.freeQuantity)) * Math.max(1, quantity(line.piecesPerUnit)));
export const remainingQuantity = (line: PurchaseLine) => Math.max(0, baseQuantity(line) - quantity(line.receivedQuantity));
export const purchaseLineAmounts = (line: PurchaseLine) => {
  const gross = money(quantity(line.quantity) * money(line.unitPrice));
  const percentageDiscount = money(gross * Math.min(100, Math.max(0, Number(line.discountPercent) || 0)) / 100);
  const enteredDiscount = Number(line.discountAmount);
  const discount = money(Math.min(gross, Number.isFinite(enteredDiscount) ? Math.max(0, enteredDiscount) : percentageDiscount));
  const taxable = money(gross - discount);
  const gst = money(taxable * Math.max(0, Number(line.gstRate) || 0) / 100);
  return { gross, discount, taxable, gst, total: money(taxable + gst) };
};

export const purchaseInvoiceDiscount = (purchase: Pick<Purchase, "lines" | "totalDiscount" | "totalDiscountPercent" | "totalDiscountMode">) => {
  const lineTaxable = money(purchase.lines.reduce((total, line) => total + purchaseLineAmounts(line).taxable, 0));
  const percent = Math.min(100, Math.max(0, Number(purchase.totalDiscountPercent) || 0));
  const usePercent = purchase.totalDiscountMode === "percent" || (purchase.totalDiscountMode === undefined && percent > 0);
  const requested = usePercent ? money(lineTaxable * percent / 100) : money(purchase.totalDiscount);
  return Math.min(lineTaxable, requested);
};

type LineCalculation = Pick<Purchase, "lines" | "totalDiscount" | "totalDiscountPercent" | "totalDiscountMode" | "splitTotalDiscount">;

export const purchaseLineTotal = (purchase: LineCalculation, index: number) => {
  const amounts = purchaseLineAmounts(purchase.lines[index]);
  const taxable = purchase.lines.reduce((sum, line) => sum + purchaseLineAmounts(line).taxable, 0);
  const allocated = purchase.splitTotalDiscount && taxable ? purchaseInvoiceDiscount(purchase) * amounts.taxable / taxable : 0;
  const afterDiscount = Math.max(0, amounts.taxable - allocated);
  return money(afterDiscount + (amounts.taxable ? amounts.gst * afterDiscount / amounts.taxable : 0));
};

/** Reverse the same displayed total without rounding physical stock to a fractional quantity. */
export const quantityFromPurchaseLineTotal = (purchase: LineCalculation, index: number, total: number): { quantity: number | null; error: string } => {
  const line = purchase.lines[index];
  if (!line || money(line.unitPrice) <= 0) return { quantity: null, error: "Enter the unit price first." };
  if (!Number.isFinite(total) || total <= 0 || !Number.isSafeInteger(Math.round(total * 100))) return { quantity: null, error: "Enter a valid total greater than ₹0." };
  const fullInvoiceDiscount = purchase.totalDiscountMode === "percent" || (purchase.totalDiscountMode === undefined && Number(purchase.totalDiscountPercent) > 0);
  if ((line.discountAmount === undefined && line.discountPercent >= 100) || (purchase.splitTotalDiscount && fullInvoiceDiscount && Number(purchase.totalDiscountPercent) >= 100)) {
    return { quantity: null, error: "Enter quantity directly when the discount is 100%." };
  }
  const target = Math.round(total * 100);
  const centsAt = (qty: number) => Math.round(purchaseLineTotal({ ...purchase, lines: purchase.lines.map((item, i) => i === index ? { ...item, quantity: qty } : item) }, index) * 100);
  let low = 1, high = 1;
  while (high < Number.MAX_SAFE_INTEGER && centsAt(high) < target) high = Math.min(Number.MAX_SAFE_INTEGER, high * 2);
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (centsAt(middle) < target) low = middle + 1; else high = middle;
  }
  if (centsAt(low) === target) return { quantity: low, error: "" };
  const previous = Math.max(1, low - 1);
  const nearest = Math.abs(centsAt(previous) - target) <= Math.abs(centsAt(low) - target) ? previous : low;
  return { quantity: null, error: `Use ₹${(centsAt(nearest) / 100).toFixed(2)} for ${nearest} whole unit${nearest === 1 ? "" : "s"}, or change the unit price.` };
};

export const purchaseTotals = (purchase: Pick<Purchase, "lines" | "payments" | "totalDiscount" | "totalDiscountPercent" | "totalDiscountMode" | "additionalCharges" | "roundOff" | "companyState" | "supplierState">): PurchaseTotals => {
  const amounts = purchase.lines.map(purchaseLineAmounts);
  const subtotal = money(amounts.reduce((total, item) => total + item.gross, 0));
  const lineDiscount = money(amounts.reduce((total, item) => total + item.discount, 0));
  const lineTaxable = money(amounts.reduce((total, item) => total + item.taxable, 0));
  const invoiceDiscount = purchaseInvoiceDiscount(purchase);
  const discount = money(lineDiscount + invoiceDiscount);
  const taxableAmount = money(lineTaxable - invoiceDiscount + money(purchase.additionalCharges));
  // Apply the invoice discount against item GST proportionally so it cannot
  // double-count tax already reduced by individual line discounts.
  const gst = money(amounts.reduce((total, item) => total + item.gst, 0) * (lineTaxable ? (lineTaxable - invoiceDiscount) / lineTaxable : 0));
  const interstate = Boolean(purchase.companyState?.trim() && purchase.supplierState?.trim()
    && purchase.companyState.trim().toLowerCase() !== purchase.supplierState.trim().toLowerCase());
  const igst = interstate ? gst : 0;
  const cgst = interstate ? 0 : money(gst / 2);
  const sgst = interstate ? 0 : money(gst - cgst);
  const grandTotal = money(taxableAmount + gst + Number(purchase.roundOff || 0));
  const amountPaid = money(purchase.payments.reduce((total, payment) => total + money(payment.amount), 0));
  const balanceDue = money(Math.max(0, grandTotal - amountPaid));
  return {
    subtotal, discount, taxableAmount, cgst, sgst, igst, grandTotal, amountPaid, balanceDue,
    paymentStatus: balanceDue === 0 && grandTotal > 0 ? "Paid" : amountPaid > 0 ? "Partial" : "Unpaid",
  };
};

/**
 * Applies one physical-goods receipt. Receipt IDs are idempotency keys: a retry
 * returns the existing purchase and leaves inventory/WAC untouched.
 */
export const receivePurchase = (purchase: Purchase, receipt: PurchaseReceipt, costs: WeightedCosts) => {
  if (purchase.status === "Cancelled") throw new Error("Cancelled purchases cannot receive stock.");
  if (purchase.receipts.some((item) => item.id === receipt.id)) return { purchase, costs, applied: false };
  const receivedLines = purchase.lines.map((line) => {
    const received = quantity(receipt.quantities[line.id]);
    if (received > remainingQuantity(line)) throw new Error(`${line.productName} exceeds the outstanding quantity.`);
    return { line, received };
  });
  if (!receivedLines.some(({ received }) => received > 0)) throw new Error("Enter at least one received quantity.");

  const nextCosts = { ...costs };
  for (const { line, received } of receivedLines) {
    if (!received) continue;
    const amounts = purchaseLineAmounts(line);
    const orderedBase = Math.max(1, baseQuantity(line));
    const chargePerBaseUnit = amounts.taxable / orderedBase;
    // Recoverable input GST is not inventory cost. Free quantity lowers the
    // effective unit cost because it is included in baseQuantity above.
    const nonRecoverableGst = line.recoverableGst ? 0 : amounts.gst / orderedBase;
    const allocatedCharges = money(purchase.additionalCharges) / Math.max(1, purchase.lines.reduce((total, item) => total + baseQuantity(item), 0));
    const incomingCost = chargePerBaseUnit + nonRecoverableGst + allocatedCharges;
    const key = keyFor(line);
    const previous = nextCosts[key] || { quantity: 0, cost: 0, updatedAt: receipt.receivedAt };
    const nextQuantity = previous.quantity + received;
    nextCosts[key] = {
      quantity: nextQuantity,
      cost: money(((previous.quantity * previous.cost) + (received * incomingCost)) / nextQuantity),
      updatedAt: receipt.receivedAt,
    };
  }
  const lines = receivedLines.map(({ line, received }) => ({ ...line, receivedQuantity: line.receivedQuantity + received }));
  const fullyReceived = lines.every((line) => remainingQuantity(line) === 0);
  const status: PurchaseStatus = fullyReceived ? "Received" : "Partially Received";
  return { purchase: { ...purchase, lines, receipts: [...purchase.receipts, receipt], status }, costs: nextCosts, applied: true };
};

export const cancelPurchase = (purchase: Purchase) => {
  if (purchase.status === "Cancelled") return { purchase, reversal: {} as Record<string, number>, applied: false };
  const reversal = Object.fromEntries(purchase.lines.flatMap((line) => {
    const received = quantity(line.receivedQuantity);
    return received ? [[keyFor(line), received]] : [];
  }));
  return { purchase: { ...purchase, status: "Cancelled" as const, cancelledAt: new Date().toISOString() }, reversal, applied: true };
};

export const purchaseId = (now = new Date()) => `PUR-${now.getFullYear()}-${String(now.getTime()).slice(-8)}`;
export const inventoryKey = keyFor;
