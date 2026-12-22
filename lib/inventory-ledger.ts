export type InventoryMovementType = "Purchase Received" | "Sale" | "Customer Return" | "Supplier Return" | "Manual Adjustment" | "Damaged Stock" | "Cancelled Order" | "Reserved Stock" | "Released Stock";

export type InventoryMovement = {
  id: string;
  transactionId: string;
  productSku: string;
  productName: string;
  variantName?: string;
  movementType: InventoryMovementType;
  quantityIn: number;
  quantityOut: number;
  previousStock: number;
  updatedStock: number;
  occurredAt: string;
  reference?: string;
  user: string;
  remarks?: string;
};

export type InventoryMovementFilters = {
  search?: string;
  movementType?: InventoryMovementType | "";
  from?: string;
  to?: string;
};

export type InventoryRow = {
  key: string;
  sku: string;
  productName: string;
  category: string;
  image: string;
  variantName: string;
  unit: string;
  quantity: number;
  reserved: number;
  available: number;
  weightedAverageCost?: number;
  inventoryValue?: number;
  threshold: number;
  status: "In stock" | "Low stock" | "Out of stock";
};

type Product = { sku: string; name: string; category: string; stock: number; image?: string; variants?: Array<{ name?: string; size?: string; stock?: number }> };
export type WeightedCost = { cost: number; quantity: number; updatedAt?: string };

const whole = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
export const inventoryKey = (sku: string, variantName = "") => `${sku}::${variantName}`;

export const stockStatus = (available: number, threshold: number): InventoryRow["status"] =>
  available <= 0 ? "Out of stock" : available <= Math.max(0, threshold) ? "Low stock" : "In stock";

/** Creates one read-only row per stock bucket; variants never share a balance. */
export const buildInventoryRows = (
  products: Product[],
  costs: Record<string, WeightedCost>,
  thresholds: Record<string, number> = {},
  units: Record<string, string> = {},
  reserved: Record<string, number> = {},
): InventoryRow[] => products.flatMap((product) => {
  const variants = Array.isArray(product.variants) && product.variants.length ? product.variants : [undefined];
  return variants.map((variant) => {
    const variantName = variant ? String(variant.size || variant.name || "") : "";
    const key = inventoryKey(product.sku, variantName);
    const quantity = whole(variant?.stock ?? product.stock);
    const held = Math.min(quantity, whole(reserved[key] ?? reserved[product.sku]));
    const weighted = costs[key] || (!variantName ? costs[product.sku] : undefined);
    const threshold = whole(thresholds[key] ?? thresholds[product.sku] ?? 5);
    const available = quantity - held;
    return {
      key, sku: product.sku, productName: product.name, category: product.category, image: product.image || "", variantName,
      unit: units[product.sku] || "Pieces", quantity, reserved: held, available, weightedAverageCost: weighted?.cost,
      inventoryValue: weighted ? Math.round(quantity * weighted.cost * 100) / 100 : undefined, threshold, status: stockStatus(available, threshold),
    };
  });
});

export const appendMovement = (movements: InventoryMovement[], movement: InventoryMovement) =>
  movements.some((item) => item.id === movement.id || (item.transactionId === movement.transactionId && item.productSku === movement.productSku && item.variantName === movement.variantName && item.movementType === movement.movementType))
    ? movements
    : [movement, ...movements];

/** Filters the immutable ledger without changing its chronological source order. */
export const filterInventoryMovements = (
  movements: InventoryMovement[],
  filters: InventoryMovementFilters = {},
) => {
  const search = String(filters.search || "").trim().toLowerCase();
  const from = String(filters.from || "").trim();
  const to = String(filters.to || "").trim();
  return movements.filter((movement) => {
    const date = String(movement.occurredAt || "").slice(0, 10);
    const matchesSearch = !search || [
      movement.transactionId,
      movement.productName,
      movement.productSku,
      movement.variantName,
      movement.movementType,
      movement.reference,
      movement.remarks,
    ].some((value) => String(value || "").toLowerCase().includes(search));
    return matchesSearch &&
      (!filters.movementType || movement.movementType === filters.movementType) &&
      (!from || date >= from) &&
      (!to || date <= to);
  });
};

export const manualMovement = (input: Omit<InventoryMovement, "id" | "quantityIn" | "quantityOut" | "updatedStock"> & { delta: number }) => {
  const delta = Math.trunc(Number(input.delta) || 0);
  if (!delta) throw new Error("Adjustment quantity cannot be zero.");
  const updatedStock = input.previousStock + delta;
  if (updatedStock < 0) throw new Error("Adjustment cannot make stock negative.");
  return {
    ...input,
    id: `inventory-${input.transactionId}-${input.productSku}-${input.variantName || "base"}`,
    quantityIn: delta > 0 ? delta : 0,
    quantityOut: delta < 0 ? -delta : 0,
    updatedStock,
  } satisfies InventoryMovement;
};
