export type ProductSupplierFilterRecord = {
  supplierName?: string;
  variants?: unknown[];
  sizes?: string[];
  sizeStock?: Record<string, unknown>;
};

const compactSupplierName = (value: string) => value.trim().replace(/\s+/g, " ");

export const supplierFilterKey = (value: string | null | undefined) =>
  compactSupplierName(String(value || "")).toLocaleLowerCase();

export const productHasVariantsForFilter = (product: ProductSupplierFilterRecord) =>
  Boolean(
    product.variants?.length
    || product.sizes?.length
    || Object.keys(product.sizeStock || {}).length,
  );

export const matchesProductSupplierFilter = (
  product: ProductSupplierFilterRecord,
  supplierName: string,
) => supplierName === "all" || supplierFilterKey(product.supplierName) === supplierFilterKey(supplierName);

export const supplierOptionsForProducts = (products: readonly ProductSupplierFilterRecord[]) => {
  const optionsByKey = new Map<string, string>();
  products.forEach((product) => {
    const name = compactSupplierName(product.supplierName || "");
    const key = supplierFilterKey(name);
    if (key && !optionsByKey.has(key)) optionsByKey.set(key, name);
  });
  return Array.from(optionsByKey.values()).sort((left, right) => left.localeCompare(right));
};

const parsePurchaseRecords = (value: unknown): Array<Record<string, unknown>> => {
  if (typeof value === "string") {
    try {
      return parsePurchaseRecords(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return Array.isArray(value)
    ? value.filter((record): record is Record<string, unknown> => Boolean(record && typeof record === "object"))
    : [];
};

const purchaseTimestamp = (purchase: Record<string, unknown>, index: number) => {
  const date = [purchase.receivedAt, purchase.confirmedAt, purchase.purchaseDate, purchase.entryAt, purchase.createdAt]
    .find((value): value is string => typeof value === "string" && Boolean(value));
  const timestamp = date ? Date.parse(date) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : index;
};

const purchaseProductSkus = (purchase: Record<string, unknown>) => {
  const skus = new Set<string>();
  if (typeof purchase.productSku === "string" && purchase.productSku.trim()) skus.add(purchase.productSku.trim());
  if (Array.isArray(purchase.lines)) {
    purchase.lines.forEach((line) => {
      if (line && typeof line === "object" && typeof (line as Record<string, unknown>).productSku === "string") {
        const sku = ((line as Record<string, unknown>).productSku as string).trim();
        if (sku) skus.add(sku);
      }
    });
  }
  return skus;
};

// Product supplier assignment is optional metadata. When older products have
// no explicit assignment, their most recent purchase provides a read-only
// fallback for filtering and display without rewriting historical records.
export const supplierAssignmentsFromPurchases = (value: unknown) => {
  const assignments: Record<string, string> = {};
  parsePurchaseRecords(value)
    .map((purchase, index) => ({ purchase, index, timestamp: purchaseTimestamp(purchase, index) }))
    .sort((left, right) => left.timestamp - right.timestamp || left.index - right.index)
    .forEach(({ purchase }) => {
      const supplierName = compactSupplierName(typeof purchase.supplierName === "string" ? purchase.supplierName : "");
      if (!supplierName) return;
      purchaseProductSkus(purchase).forEach((sku) => {
        assignments[sku] = supplierName;
      });
    });
  return assignments;
};

export const mergeProductSupplierAssignments = (
  current: unknown,
  supplierName: string,
  productSkus: readonly string[],
) => {
  let assignments: Record<string, string> = {};
  if (typeof current === "string") {
    try {
      assignments = mergeProductSupplierAssignments(JSON.parse(current), "", []);
    } catch {
      assignments = {};
    }
  } else if (current && typeof current === "object" && !Array.isArray(current)) {
    assignments = Object.fromEntries(
      Object.entries(current).filter((entry): entry is [string, string] => typeof entry[1] === "string" && Boolean(entry[1].trim())),
    );
  }
  const normalizedSupplier = compactSupplierName(supplierName);
  if (!normalizedSupplier) return assignments;
  productSkus.forEach((sku) => {
    const normalizedSku = sku.trim();
    if (normalizedSku) assignments[normalizedSku] = normalizedSupplier;
  });
  return assignments;
};
