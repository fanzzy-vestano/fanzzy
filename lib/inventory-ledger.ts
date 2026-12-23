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
export type StockVariant = { name?: string; size?: string; stock?: number; [key: string]: unknown };
export type StockVariantMap = Record<string, StockVariant[]>;
export type SizeStockMap = Record<string, Record<string, number>>;
export type StockVariantTypeMap = Record<string, "normal" | "size">;

const whole = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
export const inventoryKey = (sku: string, variantName = "") => `${sku}::${variantName}`;
const normalizedOption = (value: string | undefined) => String(value || "").trim().replace(/^size\s+/i, "").toLowerCase();
const normalizedSku = (value: string) => value.trim().replace(/[^a-z0-9]/gi, "").toLowerCase();
const stockMapKey = <T,>(map: Record<string, T>, sku: string) =>
  (Object.hasOwn(map, sku) ? sku : Object.keys(map).find((key) => normalizedSku(key) === normalizedSku(sku))) || sku;

/** Show the same bucket that checkout uses for a size or variant. */
export function inventoryProductBuckets(
  product: Product,
  variants: StockVariantMap,
  sizeStock: SizeStockMap,
  variantTypes: StockVariantTypeMap,
): Product {
  const variantKey = stockMapKey(variants, product.sku);
  const savedVariants = variants[variantKey]?.length ? variants[variantKey] : product.variants || [];
  const sizes = sizeStock[stockMapKey(sizeStock, product.sku)] || {};
  const type = variantTypes[stockMapKey(variantTypes, product.sku)];
  const isSize = type === "size" || (type !== "normal" && (savedVariants.some((variant) => Boolean(variant.size)) || Object.keys(sizes).length > 0));
  if (!isSize) return { ...product, variants: savedVariants.map((variant, index) => ({ ...variant, name: variant.name || `Option ${index + 1}`, stock: variant.stock ?? 0 })) };
  const bucketNames = [
    ...savedVariants.map((variant) => String(variant.size || variant.name || "")).filter(Boolean),
    ...Object.keys(sizes),
  ].filter((name, index, all) => all.findIndex((candidate) => normalizedOption(candidate) === normalizedOption(name)) === index);
  return {
    ...product,
    variants: bucketNames.map((name) => {
      const variant = savedVariants.find((item) => normalizedOption(item.size || item.name) === normalizedOption(name));
      const sizeKey = Object.keys(sizes).find((key) => normalizedOption(key) === normalizedOption(name));
      return { ...variant, name, size: name, stock: sizeKey ? sizes[sizeKey] : variant?.stock ?? 0 };
    }),
  };
}

/** Compute a stock correction before any storage write; reject a missing bucket. */
export function planInventoryAdjustment(input: {
  product: Product;
  variantName: string;
  delta: number;
  variants: StockVariantMap;
  sizeStock: SizeStockMap;
  variantTypes: StockVariantTypeMap;
}) {
  const { product, variantName, delta, variants, sizeStock, variantTypes } = input;
  if (!Number.isInteger(delta) || !delta) throw new Error("Enter a non-zero whole-number adjustment quantity.");
  const nextVariants = structuredClone(variants);
  const nextSizeStock = structuredClone(sizeStock);
  if (!variantName) {
    const stock = Number(product.stock) + delta;
    if (!Number.isFinite(stock) || stock < 0) throw new Error("This adjustment would make stock negative.");
    return { stock, variants: nextVariants, sizeStock: nextSizeStock, variantChanged: false, sizeStockChanged: false };
  }
  const variantKey = stockMapKey(nextVariants, product.sku);
  const sizeStockKey = stockMapKey(nextSizeStock, product.sku);
  const bucket = nextVariants[variantKey] || structuredClone(product.variants || []);
  const index = bucket.findIndex((variant, optionIndex) => normalizedOption(variant.size || variant.name || `Option ${optionIndex + 1}`) === normalizedOption(variantName));
  const sizes = nextSizeStock[sizeStockKey] || {};
  const sizeKey = Object.keys(sizes).find((key) => normalizedOption(key) === normalizedOption(variantName));
  const type = variantTypes[stockMapKey(variantTypes, product.sku)];
  const isSize = type === "size" || (type !== "normal" && (Boolean(sizeKey) || Boolean(bucket[index]?.size)));
  if (index < 0 && (!isSize || !sizeKey)) throw new Error("The selected variant no longer exists. Refresh Inventory and select it again.");
  const current = isSize && sizeKey ? Number(sizes[sizeKey]) : Number(bucket[index]?.stock ?? 0);
  if (!Number.isFinite(current) || current + delta < 0) throw new Error("This adjustment would make the selected variant stock negative.");
  const updated = current + delta;
  if (index >= 0) {
    bucket[index] = { ...bucket[index], stock: updated };
    nextVariants[variantKey] = bucket;
  }
  const sizeStockChanged = isSize && (Boolean(sizeKey) || Object.keys(sizes).length > 0);
  if (sizeStockChanged) nextSizeStock[sizeStockKey] = { ...sizes, [sizeKey || variantName]: updated };
  const stock = isSize && Object.keys(nextSizeStock[sizeStockKey] || {}).length
    ? Object.values(nextSizeStock[sizeStockKey]).reduce((total, value) => total + whole(value), 0)
    : bucket.reduce((total, variant) => total + whole(variant.stock), 0);
  return { stock, variants: nextVariants, sizeStock: nextSizeStock, variantChanged: index >= 0, sizeStockChanged };
}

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
