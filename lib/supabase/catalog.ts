import { filterCatalogProducts, type CatalogScope } from "../catalog/catalog-visibility";
import { supabase } from "./client";
import { countProductsByCategoryKey, mergeCatalogCategories } from "../catalog-categories";
import { prepareStoreImage, validateStoreImage } from "../store-image-upload";
import { filterOrderHistory, type OrderHistoryDeletion } from "../order-history";
import { adminApiFetch, customerApiFetch, usesExternalSiteApi } from "../site-api-client";
import { filterLocalOrderView } from "../local-order-view";

export type CatalogStatus = "Published" | "Draft" | "Low stock";
export type ProductVariantType = "normal" | "size";
export type CatalogCategorySection = "normal" | "luxury";

export type CatalogProduct = {
  name: string;
  sku: string;
  createdAt?: string;
  category: string;
  stock: number;
  price: number;
  cost?: number;
  status: CatalogStatus;
  image: string;
  hoverImage?: string;
  compareAt?: number;
  tag?: string;
  tone?: string;
  barcode?: string;
  variants?: Array<{ name: string; size?: string; image: string; stock?: number; price?: number }>;
  sizes?: string[];
  variantType?: ProductVariantType;
  vendorId?: string;
  vendorName?: string;
  vendorSlug?: string;
  vendorStatus?: string;
  publicVendorVisible?: boolean;
  /** Independent customer-facing publication setting. Legacy rows stay visible. */
  customerVisible?: boolean;
};

export type CatalogCategory = {
  name: string;
  pieces: number;
  image?: string;
  sortOrder?: number;
  section?: CatalogCategorySection;
};

export type CatalogAgent = {
  id: string;
  name: string;
  phone: string;
  couponCode: string;
  discountPercent: number;
  status: "Active" | "Paused";
  createdAt?: string;
};

export const countCatalogProductsByCategory = countProductsByCategoryKey;

// Older category tables do not have the section column. Keep the existing
// Luxury categories visible until those records are saved with an explicit
// section, while keeping the standard Earrings category in Everyday.
export const inferLegacyCategorySections = <T extends { name: string; section?: CatalogCategorySection }>(categories: T[]) => {
  const normalizedCategories = mergeCatalogCategories(categories.map((category) =>
    category.name.trim().toLowerCase() === "earrings" ? { ...category, section: "normal" as const } : category,
  ));
  if (normalizedCategories.some((category) => category.section === "luxury")) return normalizedCategories;
  const luxuryNames = new Set(
    normalizedCategories
      .filter((category) => /luxur|premium/i.test(category.name.trim()))
      .slice(0, 2)
      .map((category) => category.name.trim().toLowerCase()),
  );
  if (!luxuryNames.size) return normalizedCategories;
  return normalizedCategories.map((category) => ({
    ...category,
    section: luxuryNames.has(category.name.trim().toLowerCase()) ? "luxury" as const : category.section || "normal" as const,
  }));
};

const settingKeys = {
  announcement: "announcement",
  heroImage: "hero_image",
  heroSlides: "hero_slides",
  heroSlideDuration: "hero_slide_duration",
  storeLogo: "store_logo",
  deliveryCharge: "delivery_charge",
  pickupHubs: "pickup_hubs",
  paymentMethods: "payment_methods",
  orders: "orders",
  marketingRecords: "marketing_records",
  agents: "agents",
  collections: "collections",
  customers: "customers",
  newsletterSubscribers: "newsletter_subscribers",
  productBarcodes: "product_barcodes",
  productHsnCodes: "product_hsn_codes",
  productBillNames: "product_bill_names",
  productSupplierNames: "product_supplier_names",
  suppliers: "suppliers",
  purchaseVendorProfilesV1: "purchase_vendor_profiles_v1",
  purchaseEntries: "purchase_entries",
  productInitialQuantities: "product_initial_quantities",
  productInitialQuantitiesV2: "product_initial_quantities_v2",
  productInitialQuantitiesV3: "product_initial_quantities_v3",
  productInitialQuantitiesV4: "product_initial_quantities_v4",
  productInitialQuantitiesV5: "product_initial_quantities_v5",
  categoryCatalog: "category_catalog",
  productPricing: "product_pricing",
  productDetailsV1: "product_details_v1",
  weightedAverageCostsV1: "weighted_average_costs_v1",
  inventoryMovements: "inventory_movements",
  productLowStockThresholds: "product_low_stock_thresholds",
  productVariants: "product_variants",
  productVariantType: "product_variant_type",
  productSizes: "product_sizes",
  productSizeStock: "product_size_stock",
  productImageAdjustments: "product_image_adjustments",
  productDamages: "product_damages",
  promotionalOffers: "promotional_offers",
  salesPromotions: "sales_promotions",
  refundRequests: "refund_requests",
  posRefunds: "pos_refunds",
  walkInReturns: "walk_in_returns",
  printerName: "printer_name",
  billDesign: "bill_design",
} as const;

const localTestStoreSettingKey = (key: keyof typeof settingKeys) =>
  process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && !["production-snapshot", "live-read-only"].includes(process.env.NEXT_PUBLIC_FANZZY_DATA_MODE || "") && (key === "refundRequests" || key === "posRefunds")
    ? `local_test_${settingKeys[key]}`
    : settingKeys[key];

const asError = (value: unknown) => value instanceof Error ? value : new Error(String(value || "Supabase request failed"));

export const isSupabaseReady = Boolean(supabase);

const asProduct = (row: Record<string, unknown>): CatalogProduct => ({
  name: String(row.name ?? ""),
  sku: String(row.sku ?? ""),
  createdAt: typeof row.created_at === "string" ? row.created_at : undefined,
  category: String(row.category ?? "Uncategorised"),
  stock: Number(row.stock ?? 0),
  price: Number(row.price ?? 0),
  cost: row.cost == null ? 0 : Number(row.cost),
  status: (row.status === "Draft" || row.status === "Low stock" ? row.status : "Published") as CatalogStatus,
  image: String(row.image ?? ""),
  hoverImage: typeof row.hover_image === "string" ? row.hover_image : undefined,
  compareAt: row.compare_at == null ? undefined : Number(row.compare_at),
  tag: typeof row.tag === "string" ? row.tag : undefined,
  tone: typeof row.tone === "string" ? row.tone : undefined,
  barcode: typeof row.barcode === "string" ? row.barcode : undefined,
  vendorId: typeof row.vendor_id === "string" ? row.vendor_id : undefined,
  vendorStatus: typeof row.vendor_status === "string" ? row.vendor_status : undefined,
  publicVendorVisible: row.public_vendor_visible === false ? false : row.public_vendor_visible === true ? true : undefined,
  customerVisible: row.customer_visible === false ? false : true,
  vendorName: row.vendors && typeof row.vendors === "object" && !Array.isArray(row.vendors) && typeof (row.vendors as Record<string, unknown>).business_name === "string" ? String((row.vendors as Record<string, unknown>).business_name) : undefined,
  vendorSlug: row.vendors && typeof row.vendors === "object" && !Array.isArray(row.vendors) && typeof (row.vendors as Record<string, unknown>).slug === "string" ? String((row.vendors as Record<string, unknown>).slug) : undefined,
});

const asCategory = (row: Record<string, unknown>): CatalogCategory => ({
  name: String(row.name ?? ""),
  pieces: Number(row.pieces ?? 0),
  image: typeof row.image === "string" ? row.image : undefined,
  sortOrder: Number(row.sort_order ?? 0),
  section: row.section === "luxury" || row.section === "normal" ? row.section : undefined,
});

export async function fetchCatalogProducts(scope: CatalogScope = "all") {
  if (!supabase) return { data: null, error: new Error("Supabase is not configured") };
  const read = (select: string) => {
    let query = supabase!.from("products").select(select);
    if (scope !== "all") query = query.neq("status", "Draft");
    if (scope === "general") query = query.is("vendor_id", null);
    if (typeof scope === "object") query = query.eq("vendor_id", scope.vendorId).eq("vendor_status", "Approved").eq("public_vendor_visible", true);
    return query.order("created_at", { ascending: true });
  };
  const result = await read("*,vendors(business_name,slug)");
  if (!result.error) {
    return { data: result.data ? filterCatalogProducts(result.data.map((row) => asProduct(row as unknown as Record<string, unknown>)), scope) : null, error: null };
  }
  // Vendor relations may not exist yet in an older production schema. The
  // catalog itself must remain available while vendor metadata is optional.
  const fallback = await read("*");
  return { data: fallback.data ? filterCatalogProducts(fallback.data.map((row) => asProduct(row as unknown as Record<string, unknown>)), scope) : null, error: fallback.error };
}

export async function saveCatalogProduct(product: CatalogProduct) {
  if (!supabase) return new Error("Supabase is not configured");
  try {
    const row = {
      sku: product.sku,
      name: product.name,
      category: product.category,
      stock: product.stock,
      price: product.price,
      cost: product.cost ?? 0,
      status: product.status,
      image: product.image,
      hover_image: product.hoverImage ?? product.image,
      barcode: product.barcode?.trim() || null,
      compare_at: product.compareAt ?? null,
      tag: product.tag ?? null,
      tone: product.tone ?? null,
      customer_visible: product.customerVisible !== false,
      updated_at: new Date().toISOString(),
    };
    let { error } = await supabase.from("products").upsert(row, { onConflict: "sku" });
    // A local preview may have started before this column was added to its
    // persistent database. Upgrade only that local database, then retry once.
    if (error && typeof window !== "undefined" && process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test"
      && /(customer_visible|barcode)/i.test(error.message)) {
      const upgrade = await fetch("/api/admin/local-catalog-schema", { method: "POST", credentials: "same-origin" });
      if (!upgrade.ok) {
        const result = await upgrade.json().catch(() => ({})) as { error?: string };
        return new Error(result.error || "Could not update the local product database");
      }
      ({ error } = await supabase.from("products").upsert(row, { onConflict: "sku" }));
    }
    return error;
  } catch (error) {
    return asError(error);
  }
}

/** Barcode synchronization must never save rounded display prices or stock. */
export async function updateCatalogProductBarcode(sku: string, barcode: string) {
  if (!supabase) return new Error("Supabase is not configured");
  if (!sku.trim() || !/^\d{5}$/.test(barcode.trim())) return new Error("A product and five-digit barcode are required");
  try {
    const { error } = await supabase.from("products")
      .update({ barcode: barcode.trim() })
      .eq("sku", sku);
    return error;
  } catch (error) { return asError(error); }
}

/** Change website publication without writing stock, prices, or purchase data. */
export async function updateCatalogProductVisibility(sku: string, customerVisible: boolean) {
  if (!supabase) return new Error("Supabase is not configured");
  if (!sku.trim()) return new Error("Choose a product first");
  try {
    const update = () => supabase!.from("products")
      .update({ customer_visible: customerVisible, updated_at: new Date().toISOString() })
      .eq("sku", sku)
      .select("sku")
      .single();
    let { error } = await update();
    if (error && typeof window !== "undefined" && process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test"
      && /customer_visible/i.test(error.message)) {
      const upgrade = await fetch("/api/admin/local-catalog-schema", { method: "POST", credentials: "same-origin" });
      if (!upgrade.ok) {
        const result = await upgrade.json().catch(() => ({})) as { error?: string };
        return new Error(result.error || "Could not update the local product database");
      }
      ({ error } = await update());
    }
    return error;
  } catch (error) {
    return asError(error);
  }
}

export async function decrementCatalogStock(lines: Array<{ sku: string; quantity: number }>) {
  const client = supabase;
  if (!client) return { data: null, error: new Error("Supabase is not configured") };
  const quantities = new Map<string, number>();
  lines.forEach(({ sku, quantity }) => {
    const normalizedSku = sku.trim();
    if (!normalizedSku || !Number.isFinite(quantity) || quantity <= 0) return;
    quantities.set(normalizedSku, (quantities.get(normalizedSku) ?? 0) + Math.floor(quantity));
  });
  if (!quantities.size) return { data: [] as CatalogProduct[], error: null };

  const currentProducts = await Promise.all(
    Array.from(quantities.keys()).map(async (sku) => {
      const result = await client.from("products").select("*").eq("sku", sku).maybeSingle();
      return { sku, data: result.data ? asProduct(result.data as Record<string, unknown>) : null, error: result.error };
    }),
  );
  const invalidLine = currentProducts.find(({ sku, data, error }) => error || !data || data.stock < (quantities.get(sku) ?? 0));
  if (invalidLine) {
    return { data: null, error: invalidLine.error || new Error("One or more items are no longer available") };
  }

  const updates = await Promise.all(currentProducts.map(async ({ sku, data }) => {
    const stock = Math.max(0, data!.stock - (quantities.get(sku) ?? 0));
    const result = await client.from("products")
      .update({ stock, updated_at: new Date().toISOString() })
      .eq("sku", sku)
      .select("*")
      .single();
    return { data: result.data ? asProduct(result.data as Record<string, unknown>) : null, error: result.error };
  }));
  const failedUpdate = updates.find(({ error, data }) => error || !data);
  return {
    data: updates.flatMap(({ data }) => data ? [data] : []),
    error: failedUpdate?.error || null,
  };
}

export async function removeCatalogProduct(sku: string) {
  if (!supabase) return new Error("Supabase is not configured");
  const { error } = await supabase.from("products").delete().eq("sku", sku);
  return error;
}

export async function fetchCatalogCategories() {
  if (!supabase) return { data: null, error: new Error("Supabase is not configured") };
  const result = await supabase.from("categories").select("*").order("sort_order", { ascending: true }).order("name", { ascending: true });
  return { data: result.data?.map((row) => asCategory(row as Record<string, unknown>)) ?? null, error: result.error };
}

export async function saveCatalogCategory(category: CatalogCategory) {
  if (!supabase) return new Error("Supabase is not configured");
  const payload = {
    name: category.name,
    pieces: category.pieces,
    image: category.image ?? null,
    sort_order: category.sortOrder ?? 0,
    section: category.section ?? "normal",
  };
  const { error } = await supabase.from("categories").upsert(payload, { onConflict: "name" });
  if (error && /section|column/i.test(error.message || "")) {
    // Older production schemas do not have the section column yet. Save the
    // category row without it; the admin/store setting keeps the section
    // metadata until the schema migration is applied.
    const legacyResult = await supabase.from("categories").upsert({
      name: category.name,
      pieces: category.pieces,
      image: category.image ?? null,
      sort_order: category.sortOrder ?? 0,
    }, { onConflict: "name" });
    return legacyResult.error;
  }
  return error;
}

export async function removeCatalogCategory(name: string) {
  if (!supabase) return new Error("Supabase is not configured");
  const { error } = await supabase.from("categories").delete().eq("name", name);
  return error;
}

export async function renameCatalogCategory(
  previousName: string,
  category: CatalogCategory,
  previousSection: CatalogCategorySection = category.section || "normal",
) {
  if (!supabase) return new Error("Supabase is not configured");
  const updates: Record<string, unknown> = { name: category.name };
  if (category.pieces !== undefined) updates.pieces = category.pieces;
  if (category.image !== undefined) updates.image = category.image;
  if (category.sortOrder !== undefined) updates.sort_order = category.sortOrder;
  if (category.section !== undefined) updates.section = category.section;
  const { error } = await supabase.from("categories").update(updates).eq("name", previousName);
  if (error && /section|column/i.test(error.message || "")) {
    delete updates.section;
    const legacyResult = await supabase.from("categories").update(updates).eq("name", previousName);
    if (legacyResult.error) return legacyResult.error;
  } else if (error) {
    return error;
  }

  // Normal and Luxury can share the same display name. Keep the selected
  // section isolated when moving its products to a renamed category.
  const previousBase = previousName.replace(/\s*·\s*lx\s*$/i, "").trim();
  const nextBase = category.name.replace(/\s*·\s*lx\s*$/i, "").trim();
  const wasLuxury = previousSection === "luxury" || /\s*·\s*lx\s*$/i.test(previousName.trim());
  const isLuxury = category.section === "luxury";
  const from = wasLuxury ? `${previousBase} · LX` : previousName.trim();
  const to = isLuxury ? `${nextBase} · LX` : category.name.trim();
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return null;
  const productResult = await supabase.from("products").update({ category: to }).eq("category", from);
  return productResult.error;
}

export async function fetchStoreSetting(key: keyof typeof settingKeys) {
  if (key === "orders") { const result = await fetchStoreOrders(); return { value: result.data ? JSON.stringify(result.data) : null, error: result.error }; }
  if (!supabase) return { value: null, error: new Error("Supabase is not configured") };
  const result = await supabase.from("store_settings").select("value").eq("key", localTestStoreSettingKey(key)).maybeSingle();
  return { value: typeof result.data?.value === "string" ? result.data.value : null, error: result.error };
}

export async function fetchVendorCategoryNames() {
  if (!supabase) return { data: [] as string[], error: new Error("Supabase is not configured") };
  const result = await supabase
    .from("store_settings")
    .select("value")
    .like("key", "vendor_categories:%");
  const seen = new Set<string>();
  const data = (result.data || []).flatMap((row) => {
    if (typeof row.value !== "string") return [];
    try {
      const parsed: unknown = JSON.parse(row.value);
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((category) => {
        const name = typeof category === "string"
          ? category.trim()
          : category && typeof category === "object" && !Array.isArray(category)
            ? String((category as Record<string, unknown>).name || "").trim()
            : "";
        const key = name.toLowerCase();
        if (!name || seen.has(key)) return [];
        seen.add(key);
        return [name];
      });
    } catch {
      return [];
    }
  });
  return { data, error: result.error };
}

// Related product settings belong to one catalog read. Fetch them together
// rather than making seven connections before a customer can see products.
export async function fetchStoreSettings<const Keys extends readonly (keyof typeof settingKeys)[]>(keys: Keys) {
  const result = supabase
    ? await supabase.from("store_settings").select("key,value").in("key", keys.filter((key) => key !== "orders").map((key) => settingKeys[key]))
    : { data: null, error: new Error("Supabase is not configured") };
  const values = new Map((result.data || []).map((row) => [row.key, row.value]));
  if (keys.includes("orders")) { const orders = await fetchStoreOrders(); if (orders.error) throw orders.error; values.set("orders", JSON.stringify(orders.data)); }
  return Object.fromEntries(keys.map((key) => {
    const value = values.get(settingKeys[key]);
    return [key, { value: typeof value === "string" ? value : null, error: result.error }];
  })) as Record<Keys[number], { value: string | null; error: typeof result.error }>;
}

export async function saveStoreSetting(key: keyof typeof settingKeys, value: string) {
  if (key === "orders") { try { return saveStoreOrders(JSON.parse(value)); } catch { return new Error("Order data is invalid."); } }
  if (!supabase) return new Error("Supabase is not configured");
  const { error } = await supabase.from("store_settings").upsert({ key: localTestStoreSettingKey(key), value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  return error;
}

const orderSnapshots = new Map<string, Record<string, unknown>>();
const editableOrderField = (key: string) => ["status", "deliveredAt", "customerName", "phone", "email", "address", "returnStatus", "refundStatus", "refundReference", "cancellationRecords"].includes(key) || key.startsWith("delhivery");
async function loadAdminOrdersApi() {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/admin")) return true;
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  return session?.user.email?.toLowerCase() === "fanzzy@vestanoretail.com";
}

// Pages and the site API deploy separately. The older Worker has no orders
// route, so a signed-in admin can still read the previous order store.
async function readLegacyAdminOrders() {
  const client = supabase;
  if (!client) throw new Error("Orders are unavailable.");
  const { data: { session }, error } = await client.auth.getSession();
  if (error || !session?.access_token || session.user.email?.toLowerCase() !== "fanzzy@vestanoretail.com") {
    throw new Error("Admin authentication required.");
  }

  const deletionPrefix = "deleted-order:";
  const pageSize = 500;
  const deletions: OrderHistoryDeletion[] = [];
  let orders: Array<Record<string, unknown>> | undefined;
  for (let offset = 0; ; offset += pageSize) {
    const result = await client.from("store_settings")
      .select("key,value")
      .or(`key.eq.orders,key.like.${deletionPrefix}%`)
      .order("key")
      .range(offset, offset + pageSize - 1)
      .setHeader("Authorization", `Bearer ${session.access_token}`);
    if (result.error) throw new Error(result.error.message || "Could not read saved orders.");
    for (const row of result.data) {
      const value: unknown = JSON.parse(row.value);
      if (row.key === "orders") {
        if (!Array.isArray(value)) throw new Error("The saved order record is invalid.");
        orders = value;
      } else {
        const deletion = value as Partial<OrderHistoryDeletion> | null;
        if (typeof deletion?.order?.id !== "string" || !deletion.order.id.trim()
          || typeof deletion.deletedAt !== "string" || !deletion.deletedAt) {
          throw new Error("A saved order deletion record is invalid.");
        }
        deletions.push({ order: deletion.order, deletedAt: deletion.deletedAt });
      }
    }
    if (result.data.length < pageSize) break;
  }
  if (!orders) throw new Error("The saved order record is unavailable.");
  return filterOrderHistory(orders, deletions);
}

export async function fetchStoreOrders<T>() {
  try {
    const localTestDatabase = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test"
      && process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http:");
    if (localTestDatabase && supabase) {
      const { data, error } = await supabase
        .from("store_settings")
        .select("value")
        .eq("key", "orders")
        .maybeSingle();
      if (error) throw error;
      const value = (data as { value?: unknown } | null)?.value;
      const orders = typeof value === "string" ? JSON.parse(value) : value;
      if (!Array.isArray(orders)) throw new Error("Local test orders are unavailable.");
      for (const order of orders) orderSnapshots.set(String(order.id), structuredClone(order));
      const visibleOrders = filterLocalOrderView(orders, {
        environment: process.env.NEXT_PUBLIC_FANZZY_ENV,
        mode: process.env.NEXT_PUBLIC_FANZZY_DATA_MODE,
        view: process.env.NEXT_PUBLIC_FANZZY_LOCAL_ORDER_VIEW,
        search: typeof window === "undefined" ? "" : window.location.search,
        copiedIds: process.env.NEXT_PUBLIC_FANZZY_COPIED_ORDER_IDS,
        pathname: typeof window === "undefined" ? "" : window.location.pathname,
      });
      return { data: visibleOrders as T[], error: null };
    }
    const admin = await loadAdminOrdersApi();
    const response = await (admin ? adminApiFetch("/admin/orders", { credentials: "include", cache: "no-store" }) : customerApiFetch("/orders", { credentials: "include", cache: "no-store" }));
    const body = await response.json() as { orders?: Array<Record<string, unknown>>; error?: string };
    const missingWorkerRoute = admin && usesExternalSiteApi && response.status === 404 && body.error === "Not found";
    const orders = missingWorkerRoute ? await readLegacyAdminOrders() : body.orders;
    if ((!response.ok && !missingWorkerRoute) || !Array.isArray(orders)) {
      throw new Error(body.error || "Orders are unavailable.");
    }
    for (const order of orders) orderSnapshots.set(String(order.id), structuredClone(order));
    return { data: orders as T[], error: null };
  } catch (error) { return { data: null as T[] | null, error: asError(error) }; }
}
export async function saveStoreOrders(orders: unknown[]) {
  try {
    // The server validates the signed admin/POS cookie. Do not rely on a
    // Supabase browser session here: the POS sign-in intentionally uses the
    // server-side admin cookie and would otherwise be prevented from saving
    // a completed cash sale.
    const patches: Array<{ id: string; changes: Record<string, unknown>; before: Record<string, unknown> }> = [];
    for (const value of orders) {
      if (!value || typeof value !== "object" || !("id" in value)) throw new Error("Order data is invalid.");
      const order = value as Record<string, unknown>;
      const id = String(order.id);
      const old = orderSnapshots.get(id);
      if (!old) {
        if (id.startsWith("#FZ-POS-")) {
          throw new Error("New POS sales must be confirmed through protected checkout.");
        }
        continue;
      }
      const changes: Record<string, unknown> = {}; const before: Record<string, unknown> = {};
      for (const key of Object.keys(order).filter(editableOrderField)) {
        if (JSON.stringify(order[key] ?? null) !== JSON.stringify(old[key] ?? null)) {
          changes[key] = order[key] ?? null; before[key] = old[key] ?? null;
        }
      }
      if (Object.keys(changes).length) patches.push({ id, changes, before });
    }
    if (!patches.length) return null;
    const response = await adminApiFetch("/admin/orders", { method: "PATCH", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ patches }) });
    const body = await response.json() as { saved?: boolean; orders?: Array<Record<string, unknown>>; error?: string };
    if (!response.ok || !body.saved) throw new Error(body.error || "Order changes could not be saved.");
    for (const order of body.orders || []) orderSnapshots.set(String(order.id), structuredClone(order));
    return null;
  } catch (error) { return asError(error); }
}

let storeSettingSubscriptionSequence = 0;

let catalogProductSubscriptionSequence = 0;

let vendorCategorySubscriptionSequence = 0;

export function subscribeToCatalogProducts(onChange: () => void) {
  const client = supabase;
  if (!client || (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http:"))) return () => undefined;
  catalogProductSubscriptionSequence += 1;
  const channel = client
    .channel(`fanzzy-products-live-${catalogProductSubscriptionSequence}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "products",
    }, onChange)
    .subscribe();
  return () => { void client.removeChannel(channel); };
}

export function subscribeToVendorCategories(onChange: () => void) {
  const client = supabase;
  if (!client || (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http:"))) return () => undefined;
  vendorCategorySubscriptionSequence += 1;
  const channel = client
    .channel(`fanzzy-vendor-categories-live-${vendorCategorySubscriptionSequence}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "store_settings",
    }, (payload) => {
      const current = payload.new as Record<string, unknown>;
      const previous = payload.old as Record<string, unknown>;
      const key = String(current?.key || previous?.key || "");
      if (key.startsWith("vendor_categories:")) onChange();
    })
    .subscribe();
  return () => { void client.removeChannel(channel); };
}

export function subscribeToStoreSetting(key: keyof typeof settingKeys, onChange: () => void) {
  const client = supabase;
  if (!client || (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http:"))) return () => undefined;
  storeSettingSubscriptionSequence += 1;
  const channel = client
    .channel(`fanzzy-${settingKeys[key]}-live-${storeSettingSubscriptionSequence}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "store_settings",
      filter: `key=eq.${settingKeys[key]}`,
    }, onChange)
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

export async function uploadStoreImage(file: File, folder: "products" | "homepage" | "categories" | "collections" | "vendors" | "exchange-requests") {
  if (!supabase) return { url: null, error: new Error("Supabase is not configured") };
  try {
    await validateStoreImage(file);
    file = await prepareStoreImage(file, folder);
    const extension = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const uniqueId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const path = `${folder}/${uniqueId}.${extension}`;
    const upload = await supabase.storage.from("fanzzy-assets").upload(path, file, { upsert: true, contentType: file.type || "image/jpeg", cacheControl: "31536000" });
    if (upload.error) return { url: null, error: upload.error };
    const { data } = supabase.storage.from("fanzzy-assets").getPublicUrl(path);
    return { url: data.publicUrl, error: null };
  } catch (error) {
    return { url: null, error: asError(error) };
  }
}
