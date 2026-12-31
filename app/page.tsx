"use client";
import { localPreviewImageSource } from "../lib/local-preview-image";
import { browserLocalStorage, browserSessionStorage } from "../lib/browser-storage";


/* eslint-disable react-hooks/set-state-in-effect, react/no-unescaped-entities */

import { filterCatalogProducts } from "../lib/catalog/catalog-visibility";
import { productDisplayPrice } from "../lib/catalog/product-display-price.mjs";
import { dataCacheKey } from "../lib/catalog/data-cache-key";
import { createCatalogRefreshQueue, withCatalogTimeout } from "../lib/catalog/refresh-queue";

import {
  memo,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchHomepageSettings } from "../lib/homepage-settings";
import { onlineRefundChoices } from "../lib/online-refund-selection";
import { evaluateSalesPromotions, parseSalesPromotions, type SalesPromotion } from "../lib/sales-promotions";
import { calculateWebsiteSalesPromotion, websitePromotionClock, websiteProductOffer } from "../lib/website-sales-promotions";
import {
  fetchCustomerOrders,
  savePendingCustomerOrder,
} from "../lib/customer-orders";
import {
  removeOptionalBrowserCache,
  writeOptionalBrowserCache,
} from "../lib/optional-browser-cache";
import {
  fetchCatalogCategories,
  fetchCatalogProducts,
  fetchStoreSetting,
  fetchStoreSettings,
  fetchVendorCategoryNames,
  inferLegacyCategorySections,
  saveStoreSetting,
  subscribeToCatalogProducts,
  subscribeToStoreSetting,
  subscribeToVendorCategories,
  type CatalogAgent,
  type CatalogCategorySection,
  type ProductVariantType,
  uploadStoreImage,
} from "../lib/supabase/catalog";
import { isGenericLuxuryCategoryName } from "../lib/catalog-categories";
import { getOnlineReturnEligibility } from "../lib/return-policy";
import { recordReturnDispatch, returnDispatchDates, type ReturnJourney } from "../lib/return-journey";
import { storefrontImageProps } from "../lib/storefront-images";
import { offlineCategoryImage } from "../lib/offline-category-image";
import {
  CUSTOMER_SMS_COUNTRIES,
  clearCustomerAuthTokens,
  clearPendingCustomerAuthToken,
  customerAuthRequest,
  formatCustomerSmsPhone,
  readStoredCustomerAuthUser,
  saveCustomerAuthTokens,
  saveCustomerAuthUser,
} from "../lib/customer-auth-client";
import {
  customerCancellationReasons,
  isCustomerCancellationReason,
  type CustomerCancellationRecord,
  type CustomerCancellationReason,
} from "../lib/customer-cancellation";
import {
  customerApiFetch,
  customerAuthorizedFetch,
  siteApiFetch,
} from "../lib/site-api-client";
import {
  allocateBundlePrices,
  isPromotionLive,
  normalizePromotionOffer,
  offerTypeLabel,
  promotionStorageKey,
  selectionKey,
  validatePromotionSelection,
  type PromotionOffer,
  type PromotionSelection,
} from "../lib/promotional-offers";

type CustomerAuthUser = { id: string; phone: string };

// Keep existing requests and admin handling, but pause customer self-service requests.

type CheckoutErrors = {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  pincode?: string;
  landmark?: string;
  pickupHub?: string;
};

type Product = {
  id: string;
  sku?: string;
  name: string;
  category: string;
  stock: number;
  price: number;
  compareAt?: number;
  image: string;
  hoverImage: string;
  tag?: string;
  tone: string;
  variants?: ProductVariant[];
  sizes?: string[];
  sizeStock?: Record<string, number>;
  variantType?: ProductVariantType;
  billName?: string;
  supplierName?: string;
  imageAdjustments?: ImageAdjustments;
  hoverImageAdjustments?: ImageAdjustments;
  vendorId?: string;
  vendorName?: string;
  vendorSlug?: string;
  hsnCode?: string;
};
type StorefrontVendor = {
  id: string;
  slug: string;
  businessName: string;
  logoUrl?: string;
  coverUrl?: string;
  description?: string;
  featured: boolean;
};
type StorefrontMerchCollection = {
  id: string;
  name: string;
  status: "Live" | "Draft" | "Scheduled";
  scheduledAt?: string;
  coverImage?: string;
  productSkus: string[];
  featured: boolean;
};
type ImageAdjustments = { zoom: number; x: number; y: number; rotate: number };
type ProductVariant = {
  name: string;
  size?: string;
  image: string;
  stock?: number;
  adjustments?: ImageAdjustments;
};
type ProductImageAdjustments = {
  image?: ImageAdjustments;
  hoverImage?: ImageAdjustments;
  variants?: ImageAdjustments[];
};
type StorefrontPageHistoryState = {
  activeCategory: string;
  search: string;
  scrollY: number;
};
type DeliveryCharge = {
  enabled: boolean;
  amount: number;
  freeAboveEnabled: boolean;
  freeAbove: number;
};
type PickupHub = { id: string; name: string; place: string };
type FulfillmentMethod = "delivery" | "pickup";
type PaymentMethod = "online" | "cod";
type PaymentSettings = {
  online: boolean;
  cod: boolean;
  provider: string;
  codCharge: number;
};
type RefundRequestStatus = "Requested" | "Approved" | "Rejected" | "Refunded" | "Delivered";
type ReturnRequestKind = "Return" | "Exchange";
type RequestedReturnItem = { orderItemId: string; quantity: number };
const exchangeReasons = [
  "Size too small",
  "Size too large",
  "Wrong product received",
  "Damaged product",
] as const;
type ExchangeReason = (typeof exchangeReasons)[number];
type ExchangeReplacement = {
  key: string;
  productId: string;
  productName: string;
  variantName: string;
  size: string;
  image: string;
  stock: number;
};
type ExchangeRequestDetails = {
  reason: ExchangeReason;
  reasonNote?: string;
  replacement?: ExchangeReplacement;
  evidenceImages?: string[];
};
type ExchangeShipment = {
  status: "pending" | "created" | "failed";
  awb?: string;
  trackingUrl?: string;
  liveStatus?: string;
  liveStatusType?: string;
  liveStatusDate?: string;
  liveLocation?: string;
  lastTrackedAt?: string;
  error?: string;
};
const parseExchangeRequestDetails = (value: unknown): ExchangeRequestDetails | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const details = value as Partial<ExchangeRequestDetails>;
  const reason = exchangeReasons.find((item) => item === details.reason);
  if (!reason) return undefined;
  const replacement = details.replacement && typeof details.replacement === "object"
    && typeof details.replacement.key === "string"
    && typeof details.replacement.productId === "string"
    && typeof details.replacement.productName === "string"
    ? {
      key: details.replacement.key,
      productId: details.replacement.productId,
      productName: details.replacement.productName,
      variantName: typeof details.replacement.variantName === "string" ? details.replacement.variantName : "",
      size: typeof details.replacement.size === "string" ? details.replacement.size : "",
      image: typeof details.replacement.image === "string" ? details.replacement.image : "",
      stock: Math.max(0, Math.floor(Number(details.replacement.stock) || 0)),
    }
    : undefined;
  return {
    reason,
    reasonNote: typeof details.reasonNote === "string" ? details.reasonNote : undefined,
    replacement,
    evidenceImages: Array.isArray(details.evidenceImages)
      ? details.evidenceImages.filter((image): image is string => typeof image === "string" && image.trim().length > 0).slice(0, 3)
      : undefined,
  };
};
const parseExchangeShipment = (value: unknown): ExchangeShipment | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const shipment = value as Partial<ExchangeShipment>;
  const status = shipment.status === "pending" || shipment.status === "created" || shipment.status === "failed"
    ? shipment.status
    : undefined;
  if (!status) return undefined;
  return {
    status,
    awb: typeof shipment.awb === "string" && shipment.awb.trim() ? shipment.awb.trim() : undefined,
    trackingUrl: typeof shipment.trackingUrl === "string" && shipment.trackingUrl.trim() ? shipment.trackingUrl.trim() : undefined,
    liveStatus: typeof shipment.liveStatus === "string" && shipment.liveStatus.trim() ? shipment.liveStatus.trim() : undefined,
    liveStatusType: typeof shipment.liveStatusType === "string" && shipment.liveStatusType.trim() ? shipment.liveStatusType.trim() : undefined,
    liveStatusDate: typeof shipment.liveStatusDate === "string" && shipment.liveStatusDate.trim() ? shipment.liveStatusDate.trim() : undefined,
    liveLocation: typeof shipment.liveLocation === "string" && shipment.liveLocation.trim() ? shipment.liveLocation.trim() : undefined,
    lastTrackedAt: typeof shipment.lastTrackedAt === "string" && shipment.lastTrackedAt.trim() ? shipment.lastTrackedAt.trim() : undefined,
    error: typeof shipment.error === "string" && shipment.error.trim() ? shipment.error.trim() : undefined,
  };
};
type RefundRequest = {
  id: string;
  orderId: string;
  userId: string;
  customerName: string;
  phone: string;
  amount: string;
  status: RefundRequestStatus;
  requestType: ReturnRequestKind;
  reason: string;
  createdAt: string;
  updatedAt?: string;
  requestedItemIds?: string[];
  requestedItems?: RequestedReturnItem[];
  exchangeDetails?: ExchangeRequestDetails;
  exchangeShipment?: ExchangeShipment;
  returnJourney?: ReturnJourney;
};
type MarketingRecord = {
  kind: "Campaign" | "Coupon" | "Newsletter";
  name: string;
  detail: string;
  status: "Active" | "Scheduled" | "Draft";
  code?: string;
  discount?: string;
  offerType?: "bogo";
  buyQuantity?: number;
  getQuantity?: number;
  eligibleProductIds?: string[];
};
type PromotionCartLine = {
  groupId: string;
  offerId: string;
  role: "paid" | "free" | "bundle";
  label: string;
  regularPrice: number;
  linePrice: number;
};
type DelhiveryScan = {
  status: string;
  date?: string;
  location?: string;
  instructions?: string;
};
type OrderStatus =
  "Processing" | "Packed" | "Shipped" | "Delivered" | "Cancelled";
type CustomerOrder = {
  id: string;
  userId: string;
  userPhone?: string;
  userEmail?: string;
  date: string;
  createdAt?: string;
  deliveredAt?: string;
  status: OrderStatus;
  total: string;
  customerName: string;
  phone: string;
  email?: string;
  address?: string;
  fulfillmentMethod?: FulfillmentMethod;
  pickupHubId?: string;
  pickupHubName?: string;
  pickupHubPlace?: string;
  coupon?: string;
  couponDiscount?: number;
  promotionDiscount?: number;
  shippingTotal?: number;
  paymentStatus?: "pending" | "paid" | "cod_pending" | "cod_collected";
  paymentMethod?: PaymentMethod;
  returnStatus?: "Returned" | "Partially returned" | "Refunded";
  codCharge?: number;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  inventoryReserved?: boolean;
  inventoryReservedAt?: string;
  inventoryReleased?: boolean;
  inventoryAdjusted?: boolean;
  cancelledAt?: string;
  cancelledBy?: "customer" | "admin";
  cancellationReason?: CustomerCancellationReason;
  cancellationDescription?: string;
  cancellationRecords?: CustomerCancellationRecord[];
  refundStatus?: "Not applicable" | "Pending" | "Completed" | "Refunded";
  refundReference?: string;
  delhiveryAwb?: string;
  delhiveryTrackingUrl?: string;
  delhiveryShipmentStatus?:
    | "awaiting_weight"
    | "pending"
    | "created"
    | "failed"
    | "skipped";
  delhiveryShipmentError?: string;
  delhiveryShipmentCreatedAt?: string;
  delhiveryPickupRequestStatus?:
    "pending" | "created" | "covered" | "failed" | "skipped";
  delhiveryPickupRequestId?: string;
  delhiveryPickupRequestDate?: string;
  delhiveryPickupRequestTime?: string;
  delhiveryPickupRequestError?: string;
  delhiveryLiveStatus?: string;
  delhiveryLiveStatusType?: string;
  delhiveryLiveStatusDate?: string;
  delhiveryLiveLocation?: string;
  delhiveryLastTrackedAt?: string;
  delhiveryScans?: DelhiveryScan[];
  items?: Array<{
    name: string;
    productName?: string;
    quantity: number;
    price: string;
    regularPrice?: number;
    productId?: string;
    image?: string;
    variantName?: string;
    variantImage?: string;
    size?: string;
    hsnCode?: string;
    supplierName?: string;
    vendorId?: string | null;
    vendorName?: string;
    vendorSlug?: string;
    cancelled?: boolean;
    promotion?: PromotionCartLine;
  }>;
};
type AssistantMessage = {
  role: "user" | "assistant";
  text: string;
  productIds?: string[];
};
type RazorpayCheckoutResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type RazorpayCheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name: string; contact: string; email?: string };
  notes: { address: string; fanzzy_order_id: string };
  theme: { color: string };
  handler: (response: RazorpayCheckoutResponse) => void;
  modal: { ondismiss: () => void };
};
type RazorpayCheckout = { open: () => void };

const readOverlayProduct = (): Product | null => {
  if (typeof window === "undefined") return null;
  const productId = new URLSearchParams(window.location.search).get(
    "fanzzy-product",
  );
  if (!productId) return null;
  try {
    const stored = browserSessionStorage.getItem("fanzzy-overlay-product");
    const product = stored
      ? normalizeStoredProduct(JSON.parse(stored), 0)
      : null;
    const normalize = (value?: string) =>
      String(value || "")
        .trim()
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase();
    return product &&
      [product.id, product.sku].some(
        (key) => normalize(key) === normalize(productId),
      )
      ? product
      : null;
  } catch {
    return null;
  }
};
const defaultProducts: Product[] = [];
type StorefrontCategory = {
  name: string;
  count: string;
  image: string;
  section: CatalogCategorySection;
};
const defaultCategories: StorefrontCategory[] = [];
const categoryImageFallbacks: Record<string, string> = {
  anklet:
    "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85",
  anklets:
    "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85",
  bracelet:
    "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85",
  bracelets:
    "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=85",
  earring:
    "https://images.unsplash.com/photo-1635767798638-3e25273a8236?auto=format&fit=crop&w=900&q=85",
  earrings:
    "https://images.unsplash.com/photo-1635767798638-3e25273a8236?auto=format&fit=crop&w=900&q=85",
  necklace:
    "https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=900&q=85",
  necklaces:
    "https://images.unsplash.com/photo-1617038220319-276d3cfab638?auto=format&fit=crop&w=900&q=85",
  ring: "https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=85",
  rings:
    "https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=85",
};
const categoryImageFallback = (name: string, index: number) =>
  categoryImageFallbacks[name.trim().toLowerCase()] ||
  Object.values(categoryImageFallbacks)[index % 4];
const collectionProductSkus = (value: unknown) =>
  Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((sku) => String(sku || "").trim())
      .filter(Boolean),
  ));
const collectionScheduledTimestamp = (value: unknown) => {
  const timestamp = Date.parse(typeof value === "string" ? value : "");
  return Number.isFinite(timestamp) ? timestamp : null;
};
const parseLiveMerchCollections = (value: string | null): StorefrontMerchCollection[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((record, index) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) return [];
      const source = record as Record<string, unknown>;
      const id = String(source.id || `collection-${index}`).trim();
      const name = String(source.name || "").trim();
      const status: StorefrontMerchCollection["status"] = source.status === "Live" || source.status === "Scheduled" ? source.status : "Draft";
      const scheduledAt = typeof source.scheduledAt === "string" ? source.scheduledAt : undefined;
      const coverImage = typeof source.coverImage === "string" && source.coverImage.trim() ? source.coverImage : undefined;
      const scheduledTimestamp = collectionScheduledTimestamp(scheduledAt);
      const isPublished = status === "Live" || (status === "Scheduled" && scheduledTimestamp !== null && scheduledTimestamp <= Date.now());
      if (!id || !name || !isPublished) return [];
      return [{
        id,
        name,
        status: "Live" as const,
        scheduledAt,
        coverImage,
        productSkus: collectionProductSkus(source.productSkus),
        featured: source.featured === true,
      }];
    }).sort((left, right) => Number(right.featured) - Number(left.featured) || left.name.localeCompare(right.name));
  } catch {
    return [];
  }
};
const nextScheduledCollectionPublicationAt = (value: string | null) => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return null;
    const now = Date.now();
    return parsed.reduce<number | null>((next, record) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) return next;
      const source = record as Record<string, unknown>;
      if (source.status !== "Scheduled") return next;
      const timestamp = collectionScheduledTimestamp(source.scheduledAt);
      if (timestamp === null || timestamp <= now) return next;
      return next === null || timestamp < next ? timestamp : next;
    }, null);
  } catch {
    return null;
  }
};
const categoryFilterKey = (name: string) =>
  name
    .replace(/\s*·\s*lx\s*$/i, "")
    .trim()
    .toLowerCase()
    .replace(/\b(luxury|luxurious|premium)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const categoryIdentityKey = (
  category: Pick<StorefrontCategory, "name" | "section">,
) =>
  `${categoryFilterKey(category.name) || category.name.trim().toLowerCase()}::${category.section}`;
const dedupeStorefrontCategories = (categories: StorefrontCategory[]) => {
  const seen = new Set<string>();
  return categories.filter((category) => {
    const key = categoryIdentityKey(category);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const isTestCategory = (name: string) => name.trim().toLowerCase() === "test";
const isRingsCategory = (name: string) => {
  const key = categoryFilterKey(name);
  return key === "ring" || key === "rings";
};
const isLuxuryProductCategory = (category: string) =>
  /\s*·\s*lx\s*$/i.test(category.trim());
const baseProductCategory = (category: string) =>
  category.replace(/\s*·\s*lx\s*$/i, "").trim();
const productCatalogSection = (
  productCategory: string,
  categories: StorefrontCategory[],
) => {
  if (isLuxuryProductCategory(productCategory)) return "luxury" as const;
  const categoryName =
    categoryFilterKey(productCategory) ||
    baseProductCategory(productCategory).toLowerCase();
  const matchingSections = new Set(
    categories
      .filter(
        (category) =>
          (categoryFilterKey(category.name) ||
            baseProductCategory(category.name).toLowerCase()) === categoryName,
      )
      .map((category) => category.section),
  );
  return matchingSections.size === 1 && matchingSections.has("luxury")
    ? ("luxury" as const)
    : ("normal" as const);
};
const mergeStorefrontCategoriesFromProducts = (
  categories: StorefrontCategory[],
  products: Array<{ category: string; vendorId?: string }>,
  vendorCategoryNames: string[],
) => {
  const vendorCategoryNameKeys = new Set(
    [
      ...vendorCategoryNames,
      ...products
        .filter((product) => product.vendorId)
        .map((product) => product.category),
    ]
      .map((name) => baseProductCategory(String(name || "")).toLowerCase())
      .filter(Boolean),
  );
  const nextCategories = dedupeStorefrontCategories(categories).filter(
    (category) =>
      !vendorCategoryNameKeys.has(
        baseProductCategory(category.name).toLowerCase(),
      ) ||
      products.some(
        (product) =>
          !product.vendorId &&
          baseProductCategory(product.category).toLowerCase() ===
            baseProductCategory(category.name).toLowerCase(),
      ),
  );
  const categoryByIdentity = new Map(
    nextCategories.map((category, index) => [
      categoryIdentityKey(category),
      index,
    ]),
  );
  const productCounts = new Map<string, number>();

  products.forEach((product) => {
    const productCategory = String(product.category || "").trim();
    const name = baseProductCategory(productCategory);
    if (!name) return;
    const section = productCatalogSection(productCategory, nextCategories);
    const identity = categoryIdentityKey({ name, section });
    productCounts.set(identity, (productCounts.get(identity) || 0) + 1);
    if (categoryByIdentity.has(identity)) return;
    // Vendor ownership decides visibility even when category names overlap.
    if (product.vendorId) return;
    categoryByIdentity.set(identity, nextCategories.length);
    nextCategories.push({
      name,
      count: "0 pieces",
      image: categoryImageFallback(name, nextCategories.length),
      section,
    });
  });

  return nextCategories.map((category) => {
    const count = productCounts.get(categoryIdentityKey(category));
    return { ...category, count: `${count ?? 0} pieces` };
  });
};
const matchesCatalogCategory = (
  productCategory: string,
  selectedCategory: string,
  section: CatalogCategorySection | "all" = "all",
  categories: StorefrontCategory[] = [],
) => {
  if (
    section !== "all" &&
    productCatalogSection(productCategory, categories) !== section
  )
    return false;
  if (isGenericLuxuryCategoryName(selectedCategory))
    return productCatalogSection(productCategory, categories) === "luxury";
  return (
    (categoryFilterKey(productCategory) ||
      baseProductCategory(productCategory).toLowerCase()) ===
    (categoryFilterKey(selectedCategory) ||
      baseProductCategory(selectedCategory).toLowerCase())
  );
};
const persistStorefrontProductCache = (catalog: Product[]) => {
  if (typeof window === "undefined") return;
  try {
    if (browserLocalStorage.setItem(dataCacheKey("fanzzy-products"), JSON.stringify(catalog))) return;
  } catch {
    // Large data-URL images can exceed localStorage in a test browser. Keep
    // the complete product list cached while dropping only those heavy blobs.
  }
  try {
    browserLocalStorage.setItem(
      dataCacheKey("fanzzy-products"),
      JSON.stringify(
        catalog.map((product) => ({
          ...product,
          image: product.image.startsWith("data:") ? "" : product.image,
          hoverImage: product.hoverImage?.startsWith("data:")
            ? ""
            : product.hoverImage,
          variants: product.variants?.map((variant) => ({
            ...variant,
            image: variant.image?.startsWith("data:") ? "" : variant.image,
          })),
        })),
      ),
    );
  } catch {
    // Supabase remains the source of truth when browser storage is full.
  }
};
const demoProductNames = new Set([
  "aurora drop earrings",
  "solstice tennis necklace",
  "muse sculpted cuff",
  "orbital pearl ring",
]);
const isDemoProduct = (product: { name?: string; sku?: string }) =>
  demoProductNames.has(
    String(product.name ?? "")
      .trim()
      .toLowerCase(),
  ) || /^LST-(AUR|SOL|MUS|ORB)-\d+$/i.test(String(product.sku ?? ""));
const isDemoOrder = (order: { id?: string }) =>
  /^#FZ-104[4-8]$/.test(String(order.id ?? ""));
const isPaidOrder = (
  order: Pick<CustomerOrder, "paymentStatus" | "razorpayPaymentId">,
) =>
  order.paymentStatus === "paid" ||
  order.paymentStatus === "cod_pending" ||
  order.paymentStatus === "cod_collected" ||
  Boolean(order.razorpayPaymentId);
type CustomerCancellationEligibility = { eligible: boolean; message: string };
const customerOrderCancellationWindowMs = 12 * 60 * 60 * 1000;
const formatCancellationTimeLeft = (milliseconds: number) => {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};
const getCustomerCancellationEligibility = (
  order: CustomerOrder,
  now = Date.now(),
): CustomerCancellationEligibility => {
  if (order.status === "Cancelled")
    return { eligible: false, message: "This order has been cancelled." };
  if (order.status !== "Processing")
    return {
      eligible: false,
      message: "Cancellation is unavailable after order processing starts.",
    };
  if (
    order.delhiveryAwb ||
    ["pending", "created"].includes(
      order.delhiveryShipmentStatus || "",
    )
  )
    return {
      eligible: false,
      message: "Cancellation is unavailable after shipment processing starts.",
    };
  const placedAt = Date.parse(order.createdAt || "");
  if (!Number.isFinite(placedAt))
    return {
      eligible: false,
      message: "Cancellation timing is unavailable for this order.",
    };
  const remaining = customerOrderCancellationWindowMs - (now - placedAt);
  if (remaining <= 0)
    return {
      eligible: false,
      message: "The 12-hour cancellation window has ended.",
    };
  return {
    eligible: true,
    message: `12-hour cancellation window · ${formatCancellationTimeLeft(remaining)} left.`,
  };
};
const normalizePhone = (value?: string) =>
  String(value || "")
    .replace(/\D/g, "")
    .replace(/^0+/, "");
const belongsToCustomer = (
  order: Pick<CustomerOrder, "userId" | "userPhone" | "phone">,
  customer: CustomerAuthUser,
) => {
  if (order.userId === customer.id) return true;
  const orderPhone =
    normalizePhone(order.userPhone) || normalizePhone(order.phone);
  return Boolean(orderPhone && orderPhone === normalizePhone(customer.phone));
};
const isCustomerOrder = (order: CustomerOrder, customer: CustomerAuthUser) =>
  belongsToCustomer(order, customer) &&
  !isDemoOrder(order) &&
  (isPaidOrder(order) || order.paymentStatus == null);
const ordersHaveSameData = (current: CustomerOrder[], next: CustomerOrder[]) =>
  current.length === next.length &&
  current.every(
    (order, index) => JSON.stringify(order) === JSON.stringify(next[index]),
  );

const formatINR = (value: number) =>
  `₹${(Number.isFinite(value) ? value : 0).toLocaleString("en-IN")}`;
const normalizeProductKey = (value?: string) =>
  String(value || "")
    .trim()
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
const matchesProductKey = (
  product: Pick<Product, "id" | "sku">,
  value?: string,
) => {
  const normalizedValue = normalizeProductKey(value);
  return (
    Boolean(normalizedValue) &&
    (normalizedValue === normalizeProductKey(product.id) ||
      normalizedValue === normalizeProductKey(product.sku))
  );
};
const getProductSetting = <T,>(
  settings: Record<string, T>,
  ...keys: Array<string | undefined>
) => {
  for (const key of keys) {
    if (key && settings[key] !== undefined) return settings[key];
  }
  const normalizedKeys = new Set(keys.map(normalizeProductKey).filter(Boolean));
  return Object.entries(settings).find(([key]) =>
    normalizedKeys.has(normalizeProductKey(key)),
  )?.[1];
};
const getCustomerPrice = (product: Pick<Product, "price">) => product.price;
const hasSellablePrice = (product: Pick<Product, "price">) => {
  const price = Number(product.price);
  return Number.isFinite(price) && price > 0;
};
const getProductDiscountPercent = (product: Pick<Product, "price" | "compareAt">) =>
  productDisplayPrice(product.price, product.compareAt).discountPercent;
const getComparePrice = (product: Pick<Product, "price" | "compareAt">) =>
  productDisplayPrice(product.price, product.compareAt).compareAt;
const getProductVariantType = (
  product: Pick<Product, "variantType" | "sizes" | "sizeStock" | "variants">,
): ProductVariantType =>
  product.variantType ||
  (product.sizes?.length ||
  Object.keys(product.sizeStock || {}).length ||
  product.variants?.some((variant) => Boolean(variant.size))
    ? "size"
    : "normal");
const getProductSizes = (
  product: Pick<Product, "variantType" | "sizes" | "sizeStock" | "variants">,
) =>
  getProductVariantType(product) === "size" && product.variants?.length
    ? product.variants
        .map((variant) => variant.size || variant.name)
        .filter(Boolean)
    : product.sizes || [];
const getSizeVariant = (
  product: Pick<Product, "variantType" | "sizes" | "sizeStock" | "variants">,
  size?: string | null,
) =>
  size
    ? product.variants?.find(
        (variant) =>
          getProductVariantType(product) === "size" &&
          (variant.size || variant.name) === size,
      )
    : undefined;
type StockProduct = Pick<Product, "stock"> &
  Partial<Pick<Product, "sizeStock" | "variantType" | "sizes" | "variants">> & {
    size?: string | null;
  };
const getSizeStock = (product: StockProduct, size?: string | null) => {
  if (!size) return product.stock;
  const normalizedSize = String(size)
    .trim()
    .replace(/^size\s+/i, "")
    .toLowerCase();
  const sizeStockKey = Object.keys(product.sizeStock || {}).find(
    (key) =>
      key
        .trim()
        .replace(/^size\s+/i, "")
        .toLowerCase() === normalizedSize,
  );
  const savedSizeStock = sizeStockKey
    ? product.sizeStock?.[sizeStockKey]
    : undefined;
  // The dedicated size-stock record is shared inventory and therefore takes
  // priority over any cached variant value from an older browser session.
  if (savedSizeStock !== undefined)
    return Math.max(0, Math.floor(Number(savedSizeStock) || 0));
  const sizeVariant = product.variants?.find(
    (variant) =>
      String(variant.size || variant.name)
        .trim()
        .replace(/^size\s+/i, "")
        .toLowerCase() === normalizedSize,
  );
  if (sizeVariant?.stock !== undefined && sizeVariant.stock !== null) {
    const variantStock = Number(sizeVariant.stock);
    if (Number.isFinite(variantStock))
      return Math.max(0, Math.floor(variantStock));
  }
  return product.stock;
};
const getVariantStock = (
  product: StockProduct,
  variant?: ProductVariant | null,
) => {
  if (getProductVariantType(product) === "size" && product.size)
    return getSizeStock(product, product.size);
  if (variant?.stock === undefined || variant.stock === null)
    return product.stock;
  const stock = Number(variant.stock);
  return Number.isFinite(stock)
    ? Math.max(0, Math.floor(stock))
    : product.stock;
};
const getSelectionStock = (
  product: Pick<
    Product,
    "stock" | "sizeStock" | "variantType" | "sizes" | "variants"
  >,
  variant?: ProductVariant | null,
  size?: string | null,
) => {
  if (getProductVariantType(product) === "size")
    return getSizeStock(product, size);
  return variant ? getVariantStock(product, variant) : product.stock;
};
const loadRazorpayCheckout = () =>
  new Promise<new (options: RazorpayCheckoutOptions) => RazorpayCheckout>(
    (resolve, reject) => {
      const existing = (
        window as Window & {
          Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckout;
        }
      ).Razorpay;
      if (existing) return resolve(existing);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => {
        const razorpay = (
          window as Window & {
            Razorpay?: new (
              options: RazorpayCheckoutOptions,
            ) => RazorpayCheckout;
          }
        ).Razorpay;
        if (razorpay) resolve(razorpay);
        else reject(new Error("Razorpay checkout did not load"));
      };
      script.onerror = () =>
        reject(new Error("Razorpay checkout could not load"));
      document.body.appendChild(script);
    },
  );

const razorpayApiBaseUrl = (
  process.env.NEXT_PUBLIC_RAZORPAY_API_URL ?? ""
).replace(/\/$/, "");
const razorpayApiUrl = (
  path: "order" | "verify" | "reserve-stock" | "release-stock",
) =>
  razorpayApiBaseUrl
    ? `${razorpayApiBaseUrl}/${path}`
    : `/api/razorpay/${path}`;

const readRazorpayResponse = async <T extends Record<string, unknown>>(
  response: Response,
) => {
  const body = await response.text();
  try {
    return JSON.parse(body || "{}") as T;
  } catch {
    throw new Error(
      "Payment service is temporarily unavailable. Please try again.",
    );
  }
};
const overlayHistoryUrl = (layers: string[], productId?: string) => {
  const url = new URL(window.location.href);
  if (layers.length) url.searchParams.set("fanzzy-overlay", layers.join(","));
  else url.searchParams.delete("fanzzy-overlay");
  if (productId) url.searchParams.set("fanzzy-product", productId);
  else url.searchParams.delete("fanzzy-product");
  return url.href;
};
let cancelOverlayScrollRestore: (() => void) | undefined;
const restoreOverlayScrollPosition = (scrollY: number) => {
  cancelOverlayScrollRestore?.();
  let frame = 0;
  let cancelled = false;
  let attempts = 0;
  const cancel = () => {
    cancelled = true;
    window.cancelAnimationFrame(frame);
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) window.removeEventListener(type, cancel, true);
    if (cancelOverlayScrollRestore === cancel) cancelOverlayScrollRestore = undefined;
  };
  const restore = () => {
    if (cancelled) return;
    window.scrollTo({ left: window.scrollX, top: scrollY, behavior: "instant" });
    attempts += 1;
    // Cover the router's deferred scroll, but never override user navigation.
    if (attempts < 3) frame = window.requestAnimationFrame(restore);
    else cancel();
  };
  cancelOverlayScrollRestore = cancel;
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(type, cancel, true);
  restore();
};
const scrollToPageAnchor = (
  event: { preventDefault: () => void },
  id: string,
) => {
  event.preventDefault();
  cancelOverlayScrollRestore?.();
  const target = document.getElementById(id);
  if (!target) return;

  // Fragment navigation is interpreted as an app navigation in this runtime,
  // which can reload the storefront instead of moving within the page.
  // Keep the semantic href for no-JavaScript clients, while handling clicks
  // against the already-mounted storefront.
  const root = document.documentElement;
  const previousScrollBehavior = root.style.scrollBehavior;
  root.style.scrollBehavior = "auto";
  window.scrollTo({
    left: 0,
    top: target.getBoundingClientRect().top + window.scrollY,
    behavior: "instant",
  });
  root.style.scrollBehavior = previousScrollBehavior;
};
const blockedHeroImage = "photo-1599643478518-a784e5dc4c8f";
const initialHeroSlides: string[] = [];
const defaultStoreLogo = "/fanzzy-mark.png";
const defaultHeroSlideDuration = 5.2;
const defaultDeliveryCharge: DeliveryCharge = {
  enabled: false,
  amount: 99,
  freeAboveEnabled: false,
  freeAbove: 999,
};
const defaultPaymentSettings: PaymentSettings = {
  online: true,
  cod: true,
  provider: "Razorpay",
  codCharge: 0,
};
const defaultPickupHubs: PickupHub[] = [];
const parseDeliveryCharge = (
  value: string | null | undefined,
): DeliveryCharge => {
  if (!value) return defaultDeliveryCharge;
  try {
    const parsed = JSON.parse(value) as Partial<DeliveryCharge>;
    return {
      enabled: parsed.enabled === true,
      amount: Math.max(
        0,
        Number.isFinite(parsed.amount)
          ? Number(parsed.amount)
          : defaultDeliveryCharge.amount,
      ),
      freeAboveEnabled: parsed.freeAboveEnabled === true,
      freeAbove: Math.max(
        0,
        Number.isFinite(parsed.freeAbove)
          ? Number(parsed.freeAbove)
          : defaultDeliveryCharge.freeAbove,
      ),
    };
  } catch {
    return defaultDeliveryCharge;
  }
};
const parsePickupHubs = (value: string | null | undefined): PickupHub[] => {
  if (!value) return defaultPickupHubs;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return defaultPickupHubs;
    return parsed
      .filter((hub): hub is Partial<PickupHub> =>
        Boolean(hub && typeof hub === "object"),
      )
      .map((hub, index) => ({
        id: typeof hub.id === "string" && hub.id ? hub.id : `hub-${index + 1}`,
        name: typeof hub.name === "string" ? hub.name.trim() : "",
        place: typeof hub.place === "string" ? hub.place.trim() : "",
      }))
      .filter((hub) => hub.name && hub.place);
  } catch {
    return defaultPickupHubs;
  }
};
const siteBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const productTones = ["#d9c4bc", "#dad7ce", "#d0c2b0", "#e5ddd1"];
const formatOrderDate = (value: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T00:00:00`));
const formatOrderTime = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "";
const customerTrackingStages = [
  {
    key: "ready",
    label: "Ready to ship",
    match: /manifest|ready|shipment created|confirmed/i,
  },
  {
    key: "pickup",
    label: "Scheduled for pickup",
    match: /pickup|schedule|booked/i,
  },
  {
    key: "transit",
    label: "In-transit",
    match: /transit|dispatched|picked|shipped|reached destination/i,
  },
  {
    key: "out-for-delivery",
    label: "Out for delivery",
    match: /out for delivery|out-for-delivery/i,
  },
  {
    key: "delivered",
    label: "Delivered",
    match: /delivered|successfully delivered/i,
  },
] as const;
const customerTrackingStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (/delivered|successfully delivered/.test(normalized)) return 4;
  if (/out for delivery|out-for-delivery/.test(normalized)) return 3;
  if (/transit|dispatched|picked|shipped|reached destination/.test(normalized))
    return 2;
  if (/pickup|schedule|booked/.test(normalized)) return 1;
  return 0;
};
const formatTrackingDate = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};
const customerShipmentStatus = (status?: string) =>
  /^manifested$/i.test(String(status || "").trim())
    ? "Confirmed"
    : status || "Shipment created";
const normalizeCouponCode = (value?: string) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
const parseAgentCoupons = (stored: string | null): MarketingRecord[] => {
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as Array<Partial<CatalogAgent>>;
    return Array.isArray(parsed)
      ? parsed
          .filter(
            (agent) =>
              agent?.status !== "Paused" && agent?.name && agent?.couponCode,
          )
          .map((agent) => ({
            kind: "Coupon" as const,
            name: `${String(agent.name).trim()} agent coupon`,
            detail: `Agent referral discount for ${String(agent.name).trim()}`,
            status: "Active" as const,
            code: normalizeCouponCode(agent.couponCode),
            discount: `${Math.min(100, Math.max(1, Number(agent.discountPercent) || 1))}% off`,
          }))
      : [];
  } catch {
    return [];
  }
};
const parsePaymentSettings = (
  value: string | null | undefined,
): PaymentSettings => {
  if (!value) return defaultPaymentSettings;
  try {
    const parsed = JSON.parse(value) as Partial<PaymentSettings>;
    return {
      online:
        typeof parsed.online === "boolean"
          ? parsed.online
          : defaultPaymentSettings.online,
      cod:
        typeof parsed.cod === "boolean"
          ? parsed.cod
          : defaultPaymentSettings.cod,
      provider:
        typeof parsed.provider === "string" && parsed.provider.trim()
          ? parsed.provider.trim()
          : defaultPaymentSettings.provider,
      codCharge: Math.max(
        0,
        Number.isFinite(parsed.codCharge)
          ? Number(parsed.codCharge)
          : defaultPaymentSettings.codCharge,
      ),
    };
  } catch {
    return defaultPaymentSettings;
  }
};
const getCouponDiscount = (coupon: MarketingRecord, subtotal: number) => {
  const base = Math.max(0, Number.isFinite(subtotal) ? subtotal : 0);
  const discount = String(coupon.discount || "")
    .replace(/,/g, "")
    .trim();
  const roundCurrency = (value: number) => Math.round(value * 100) / 100;
  if (!base || !discount) return 0;

  const percent = discount.match(/(\d+(?:\.\d+)?)\s*%/);
  if (percent) {
    const rate = Math.min(100, Math.max(0, Number(percent[1])));
    return roundCurrency(Math.min(base, (base * rate) / 100));
  }

  const currencyAmount = discount.match(
    /(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)|\b(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr)\b/i,
  );
  const plainAmount = discount.match(
    /^\s*(?:flat\s+)?(\d+(?:\.\d+)?)(?:\s*(?:off|discount))?\s*$/i,
  );
  const amount = Number(
    currencyAmount?.[1] || currencyAmount?.[2] || plainAmount?.[1] || 0,
  );
  if (Number.isFinite(amount) && amount > 0)
    return roundCurrency(Math.min(base, amount));
  return 0;
};
const isBogoCampaign = (campaign: MarketingRecord | null) => {
  if (!campaign || campaign.status !== "Active") return false;
  if (campaign.offerType === "bogo") return true;
  return /buy\s*(?:one|\d+)\s*(?:get|&)\s*(?:one|\d+)|bogo/i.test(
    `${campaign.name} ${campaign.detail} ${campaign.discount ?? ""}`,
  );
};
const getBogoQuantities = (campaign: MarketingRecord | null) => ({
  buy: Math.min(3, Math.max(1, Number(campaign?.buyQuantity) || 1)),
  get: Math.min(3, Math.max(1, Number(campaign?.getQuantity) || 1)),
});
const getBogoOfferLabel = (campaign: MarketingRecord | null) => {
  const { buy, get } = getBogoQuantities(campaign);
  return `Buy ${buy} Get ${get}`;
};
const checkoutAfterAuthKey = "fanzzy-checkout-after-auth";
const ordersAfterAuthKey = "fanzzy-orders-after-auth";
const returnCourierAddress = "7th Floor, Tower 2, HiLITE Business Park, Kozhikode, 673014";

function ReturnCourierAddress({ approved = false }: { approved?: boolean }) {
  const addressField = useRef<HTMLTextAreaElement>(null);
  const [copyMessage, setCopyMessage] = useState("");

  const copyAddress = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(returnCourierAddress);
      setCopyMessage("Address copied.");
    } catch {
      addressField.current?.select();
      setCopyMessage("Select and copy the highlighted address.");
    }
  };

  return (
    <section className="customer-return-courier" aria-label="Return courier address">
      <strong>Return courier address</strong>
      <p>{approved ? "Your return is approved. Courier the item to this address and keep your tracking receipt." : "After your return is approved, courier the item to this address. Please wait for approval before sending it."}</p>
      <label>
        Address to copy
        <textarea ref={addressField} value={returnCourierAddress} readOnly rows={3} />
      </label>
      <button className="module-secondary" type="button" onClick={() => void copyAddress()}>Copy address</button>
      <output className="customer-return-copy-message" role="status">{copyMessage}</output>
    </section>
  );
}

const cartStorageKey = (userId: string) => `fanzzy-cart:${userId}`;
const cartVariantsStorageKey = (userId: string) =>
  `fanzzy-cart-variants:${userId}`;
const defaultImageAdjustments: ImageAdjustments = {
  zoom: 1,
  x: 0,
  y: 0,
  rotate: 0,
};
const normalizeImageAdjustments = (value: unknown): ImageAdjustments => {
  const source =
    value && typeof value === "object"
      ? (value as Partial<ImageAdjustments>)
      : {};
  const numberOr = (candidate: unknown, fallback: number) =>
    typeof candidate === "number" && Number.isFinite(candidate)
      ? candidate
      : fallback;
  return {
    zoom: Math.min(2, Math.max(1, numberOr(source.zoom, 1))),
    x: Math.min(50, Math.max(-50, numberOr(source.x, 0))),
    y: Math.min(50, Math.max(-50, numberOr(source.y, 0))),
    rotate: Math.min(180, Math.max(-180, numberOr(source.rotate, 0))),
  };
};
const imageAdjustmentStyle = (value?: ImageAdjustments) => {
  const adjustments = normalizeImageAdjustments(value);
  const translation = adjustments.zoom - 1;
  return {
    objectPosition: "50% 50%",
    transform: `translate(${adjustments.x * translation}%, ${adjustments.y * translation}%) scale(${adjustments.zoom}) rotate(${adjustments.rotate}deg)`,
  };
};

function normalizeStoredProduct(value: unknown, index: number): Product | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;
  const rawPrice = raw.price;
  const price =
    typeof rawPrice === "number"
      ? rawPrice
      : Number(String(rawPrice ?? "").replace(/[^0-9.]/g, ""));
  const rawCompareAt = raw.compareAt;
  const compareAt =
    typeof rawCompareAt === "number"
      ? rawCompareAt
      : Number(String(rawCompareAt ?? "").replace(/[^0-9.]/g, ""));
  const stock =
    typeof raw.stock === "number" ? raw.stock : Number(raw.stock ?? 0);
  const image = typeof raw.image === "string" ? raw.image : "";
  const sizes = Array.isArray(raw.sizes)
    ? raw.sizes.filter((size): size is string => typeof size === "string")
    : [];
  const variants = Array.isArray(raw.variants)
    ? raw.variants
        .filter((variant): variant is Record<string, unknown> =>
          Boolean(variant && typeof variant === "object"),
        )
        .map((variant) => ({
          name: typeof variant.name === "string" ? variant.name.trim() : "",
          size:
            typeof variant.size === "string" ? variant.size.trim() : undefined,
          image: typeof variant.image === "string" ? variant.image : "",
          stock:
            variant.stock === undefined ||
            variant.stock === null ||
            variant.stock === ""
              ? undefined
              : Number.isFinite(Number(variant.stock))
                ? Math.max(0, Math.floor(Number(variant.stock)))
                : undefined,
          adjustments: normalizeImageAdjustments(variant.adjustments),
        }))
        .filter((variant) => variant.name || variant.size || variant.image)
    : [];
  const inferredSizes = sizes.length
    ? sizes
    : Array.from(
        new Set(
          variants
            .map((variant) => variant.size)
            .filter((size): size is string => Boolean(size)),
        ),
      );
  const storedSizeStock =
    raw.sizeStock && typeof raw.sizeStock === "object"
      ? (raw.sizeStock as Record<string, number>)
      : {};
  const inferredSizeStock = Object.keys(storedSizeStock).length
    ? storedSizeStock
    : Object.fromEntries(
        variants
          .filter((variant) => variant.size && variant.stock !== undefined)
          .map((variant) => [variant.size!, variant.stock!]),
      );
  const idValue =
    typeof raw.id === "string"
      ? raw.id
      : typeof raw.sku === "string"
        ? raw.sku
        : `${name}-${index}`;
  return {
    id: idValue.toLowerCase().replace(/[^a-z0-9]+/g, "-") || `product-${index}`,
    sku: typeof raw.sku === "string" && raw.sku ? raw.sku : idValue,
    name,
    category:
      typeof raw.category === "string" && raw.category
        ? raw.category
        : "Uncategorised",
    stock: Number.isFinite(stock) ? stock : 0,
    price: Number.isFinite(price) ? price : 0,
    compareAt: Number.isFinite(compareAt) ? compareAt : undefined,
    image,
    hoverImage:
      typeof raw.hoverImage === "string" && raw.hoverImage
        ? raw.hoverImage
        : image,
    tag: typeof raw.tag === "string" ? raw.tag : undefined,
    tone:
      typeof raw.tone === "string" && raw.tone
        ? raw.tone
        : productTones[index % productTones.length],
    variants,
    sizes: inferredSizes,
    sizeStock: inferredSizeStock,
    variantType:
      raw.variantType === "size" || raw.variantType === "normal"
        ? raw.variantType
        : inferredSizes.length
          ? "size"
          : "normal",
    billName: typeof raw.billName === "string" ? raw.billName.trim() : "",
    supplierName:
      typeof raw.supplierName === "string" ? raw.supplierName.trim() : "",
    imageAdjustments: normalizeImageAdjustments(raw.imageAdjustments),
    hoverImageAdjustments: normalizeImageAdjustments(raw.hoverImageAdjustments),
    vendorId: typeof raw.vendorId === "string" ? raw.vendorId : undefined,
    vendorName: typeof raw.vendorName === "string" ? raw.vendorName : undefined,
    vendorSlug: typeof raw.vendorSlug === "string" ? raw.vendorSlug : undefined,
  };
}

const isProductOutOfStock = (product: Product) =>
  getProductVariantType(product) === "normal" && product.variants?.length
    ? product.variants.every(
        (variant) => getVariantStock(product, variant) <= 0,
      )
    : getProductVariantType(product) === "size" &&
        getProductSizes(product).length
      ? getProductSizes(product).every(
          (size) => getSizeStock(product, size) <= 0,
        )
      : product.stock <= 0;

const ProductCard = memo(
  function ProductCard({
    product,
    wished,
    promotions,
    itemOffer,
    cartQuantity,
    isLuxury,
    onWishlist,
    onAdd,
    onDecrease,
    onIncrease,
    onQuickView,
    onImageZoom,
  }: {
    product: Product;
    wished: boolean;
    promotions: PromotionOffer[];
    itemOffer: ReturnType<typeof websiteProductOffer>;
    cartQuantity: number;
    isLuxury?: boolean;
    onWishlist: () => void;
    onAdd: () => void;
    onDecrease: () => void;
    onIncrease: () => void;
    onQuickView: () => void;
    onImageZoom: () => void;
  }) {
    const isOutOfStock = isProductOutOfStock(product);
    const priceAvailable = hasSellablePrice(product);
    const isUnavailable = isOutOfStock || !priceAvailable;
    const unavailableLabel = priceAvailable ? "Sold out" : "Price unavailable";
    const discountPercent = itemOffer.name ? itemOffer.discountPercent : getProductDiscountPercent(product);
    const [touchImageRevealed, setTouchImageRevealed] = useState(false);
    const suppressNextImageClick = useRef(false);
    const handleImageSurfacePointerDown = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch") return;
        event.currentTarget.setPointerCapture(event.pointerId);
        suppressNextImageClick.current = true;
        setTouchImageRevealed(true);
      },
      [],
    );
    const handleImageSurfacePointerEnd = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== "touch") return;
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
        setTouchImageRevealed(false);
      },
      [],
    );
    const handleImageSurfaceClick = useCallback(() => {
      if (suppressNextImageClick.current) {
        suppressNextImageClick.current = false;
        return;
      }
      onImageZoom();
    }, [onImageZoom]);
    return (
      <article
        className={`product-card${isLuxury ? " luxury-product-card" : ""}`}
      >
        <div
          className="product-media"
          style={{ backgroundColor: product.tone }}
        >
          <div
            className={`product-image-surface ${touchImageRevealed ? "is-touch-revealed" : ""}`}
            onPointerDown={handleImageSurfacePointerDown}
            onPointerUp={handleImageSurfacePointerEnd}
            onPointerCancel={handleImageSurfacePointerEnd}
            onClick={handleImageSurfaceClick}
          >
            <img
              className={`product-image product-image-zoom primary-image ${isOutOfStock ? "stock-out-image" : ""}`}
              loading="lazy"
              decoding="async"
              src={localPreviewImageSource(product.image || undefined)}
              alt={product.name}
              style={imageAdjustmentStyle(product.imageAdjustments)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") onImageZoom();
              }}
              role="button"
              tabIndex={0}
              title="Click to zoom"
            />
            <img
              className={`product-image product-image-zoom hover-image ${isOutOfStock ? "stock-out-image" : ""}`}
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              src={localPreviewImageSource(product.hoverImage || undefined)}
              alt=""
              aria-hidden="true"
            />
          </div>
          {discountPercent > 0 && <span className="product-discount-badge">{discountPercent}% off</span>}
          {isLuxury && (
            <span className="luxury-product-label">Premium edit</span>
          )}
          {product.tag && (
            <span className="product-tag with-discount">{product.tag}</span>
          )}
          {promotions.slice(0, 1).map((offer) => (
            <span className="promotion-badge" key={offer.id}>
              {offerTypeLabel(offer)}
            </span>
          ))}
          {product.stock === 1 && (
            <span
              className={`low-stock-badge ${product.tag ? "with-tag" : ""} with-discount`}
            >
              Only 1 available
            </span>
          )}
          {isUnavailable && <span className="stock-out-overlay">{unavailableLabel}</span>}
          <button
            className={`wishlist-button ${wished ? "is-wished" : ""}`}
            onClick={onWishlist}
            aria-label={
              wished
                ? `Remove ${product.name} from wishlist`
                : `Add ${product.name} to wishlist`
            }
          >
            {wished ? "♥" : "♡"}
          </button>
          <button className="quick-view" onClick={onQuickView}>
            Quick view <span>↗</span>
          </button>
        </div>
        <div className="product-meta">
          <div>
            <p className="eyebrow">{product.category}</p>
            <h3>{product.name}</h3>
            {product.vendorId && product.vendorName && (
              <a
                className="product-sold-by"
                href={
                  product.vendorSlug
                    ? `/vendors/store/?slug=${encodeURIComponent(product.vendorSlug)}`
                    : "/vendors"
                }
              >
                {product.vendorName}’S PRODUCT
              </a>
            )}
          </div>
          {cartQuantity > 0 && priceAvailable ? (
            <div className="product-cart-control is-added">
              <button
                type="button"
                onClick={onDecrease}
                aria-label={`Decrease ${product.name} quantity`}
              >
                −
              </button>
              <span>{cartQuantity}</span>
              <button
                type="button"
                onClick={onIncrease}
                aria-label={`Increase ${product.name} quantity`}
              >
                +
              </button>
            </div>
          ) : (
            <button
              className="add-to-cart-button"
              type="button"
              onClick={onAdd}
              disabled={isUnavailable}
              aria-label={
                isUnavailable
                  ? `${product.name} is ${unavailableLabel.toLowerCase()}`
                  : `Add ${product.name} to cart`
              }
            >
              {priceAvailable ? "Add to cart" : "Price unavailable"}
            </button>
          )}
        </div>
        {getProductVariantType(product) === "normal" &&
        product.variants?.length ? (
          <button
            className="product-variants-preview"
            onClick={onQuickView}
            aria-label={`View ${product.name} variants`}
          >
            <span>
              {product.variants.length} colour / model option
              {product.variants.length === 1 ? "" : "s"}
            </span>
            <span className="product-variant-thumbs">
              {product.variants.slice(0, 4).map((variant) => (
                <img
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  key={`${product.id}-${variant.name}`}
                  src={localPreviewImageSource(variant.image || product.image)}
                  alt={variant.name}
                  style={imageAdjustmentStyle(variant.adjustments)}
                />
              ))}
            </span>
            <b>View ↗</b>
          </button>
        ) : null}
        <div className="price-row">
          {priceAvailable ? <>
            <span>{formatINR(itemOffer.price)}</span>
            {(itemOffer.name ? product.price : getComparePrice(product)) > itemOffer.price &&
              <del>{formatINR(itemOffer.name ? product.price : getComparePrice(product))}</del>}
          </> : <span>Price unavailable</span>}
        </div>
        {itemOffer.name && <p className="coupon-success">{itemOffer.name} · Applied at checkout</p>}
      </article>
    );
  },
  (previous, next) =>
    previous.product === next.product &&
    previous.wished === next.wished &&
    previous.promotions === next.promotions &&
    previous.itemOffer.price === next.itemOffer.price &&
    previous.itemOffer.name === next.itemOffer.name &&
    previous.itemOffer.discountPercent === next.itemOffer.discountPercent &&
    previous.isLuxury === next.isLuxury &&
    previous.cartQuantity === next.cartQuantity,
);

export default function Home() {
  // Vendor products remain available to carts created in vendor storefronts.
  const [catalogProducts, setProducts] = useState<Product[]>(defaultProducts);
  const products = useMemo(
    () => filterCatalogProducts(catalogProducts, "general"),
    [catalogProducts],
  );
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogLoadFailed, setCatalogLoadFailed] = useState(false);
  const [categoryRecords, setCategories] = useState(defaultCategories);
  const [vendorCategoryNames, setVendorCategoryNames] = useState<string[]>([]);
  // Product counts can update later without holding up category images.
  const categories = useMemo(
    () =>
      mergeStorefrontCategoriesFromProducts(
        categoryRecords,
        products,
        vendorCategoryNames,
      ),
    [categoryRecords, products, vendorCategoryNames],
  );
  const [vendors, setVendors] = useState<StorefrontVendor[]>([]);
  const [merchCollections, setMerchCollections] = useState<StorefrontMerchCollection[]>([]);
  const [activeMerchCollectionId, setActiveMerchCollectionId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState("All pieces");
  const [activeCategorySection, setActiveCategorySection] = useState<
    CatalogCategorySection | "all"
  >("all");
  const [productSort, setProductSort] = useState("price-low");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [savedOpen, setSavedOpen] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartVariants, setCartVariants] = useState<
    Record<string, ProductVariant | null>
  >({});
  const [cartSizes, setCartSizes] = useState<Record<string, string | null>>({});
  const [cartPromotionLines, setCartPromotionLines] = useState<
    Record<string, PromotionCartLine>
  >({});
  const cartOwnerId = useRef<string | null>(null);
  const localInventoryAdjustments = useRef(new Set<string>());
  const [cartReadyOwner, setCartReadyOwner] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  // The compact cart summary is a post-add confirmation, not a persistent
  // banner. Keep it closed on a fresh page load and reopen it from add-to-cart.
  const [cartPreviewOpen, setCartPreviewOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [customerTrackingOrder, setCustomerTrackingOrder] =
    useState<CustomerOrder | null>(null);
  const [orderConfirmation, setOrderConfirmation] =
    useState<CustomerOrder | null>(null);
  const [refundRequests, setRefundRequests] = useState<RefundRequest[]>([]);
  const [refundSubmittingId, setRefundSubmittingId] = useState<string | null>(
    null,
  );
  const [returnTrackingDrafts, setReturnTrackingDrafts] = useState<Record<string, {
    courierName: string; trackingNumber: string; dispatchedOn: string;
  }>>({});
  const [returnPayoutDrafts, setReturnPayoutDrafts] = useState<Record<string, {
    method: "UPI" | "Bank"; upiId: string; holderName: string; accountNumber: string; ifsc: string;
  }>>({});
  const [returnPayoutStatuses, setReturnPayoutStatuses] = useState<Record<string, { maskedDestination: string; status: string } | null>>({});
  const returnPayoutChecked = useRef(new Set<string>());
  const [returnSelectionOrder, setReturnSelectionOrder] =
    useState<CustomerOrder | null>(null);
  const [submittedReturnRequest, setSubmittedReturnRequest] =
    useState<RefundRequest | null>(null);
  const [returnRequestType, setReturnRequestType] =
    useState<ReturnRequestKind>("Return");
  const [returnItemQuantities, setReturnItemQuantities] = useState<
    Record<string, string>
  >({});
  const [exchangeReason, setExchangeReason] = useState<ExchangeReason | "">("");
  const [exchangeReplacement, setExchangeReplacement] = useState<ExchangeReplacement | null>(null);
  const [exchangeEvidenceFiles, setExchangeEvidenceFiles] = useState<File[]>([]);
  const [exchangeEvidenceError, setExchangeEvidenceError] = useState("");
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(
    null,
  );
  const [cancelConfirmationOrder, setCancelConfirmationOrder] =
    useState<CustomerOrder | null>(null);
  const [cancellationReason, setCancellationReason] = useState<
    CustomerCancellationReason | ""
  >("");
  const [cancellationDescription, setCancellationDescription] = useState("");
  const [cancellationItemIndexes, setCancellationItemIndexes] = useState<number[]>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantMessages, setAssistantMessages] = useState<
    AssistantMessage[]
  >([
    {
      role: "assistant",
      text: "Hi, I’m Fanzzy Assistant. I can help you find a piece, choose a gift, check an order, or answer care questions.",
    },
  ]);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authCountry, setAuthCountry] = useState<(typeof CUSTOMER_SMS_COUNTRIES)[number]["country"]>("IN");
  const [authOtp, setAuthOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpCaptcha, setOtpCaptcha] = useState<{ token: string; image: string; expiresAt: number; verified: boolean } | null>(null);
  const [otpCaptchaAnswer, setOtpCaptchaAnswer] = useState("");
  const [otpCaptchaError, setOtpCaptchaError] = useState("");
  const [authJustVerified, setAuthJustVerified] = useState(false);
  // Browser storage is restored after hydration so the server and the first
  // client render produce identical markup.
  const [authUser, setAuthUser] = useState<CustomerAuthUser | null>(null);
  const [checkoutForm, setCheckoutForm] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
    pincode: "",
    landmark: "",
  });
  const [checkoutErrors, setCheckoutErrors] = useState<CheckoutErrors>({});
  const checkoutNameRef = useRef<HTMLInputElement>(null);
  const checkoutPhoneRef = useRef<HTMLInputElement>(null);
  const checkoutEmailRef = useRef<HTMLInputElement>(null);
  const checkoutAddressRef = useRef<HTMLInputElement>(null);
  const checkoutPincodeRef = useRef<HTMLInputElement>(null);
  const checkoutPickupHubRef = useRef<HTMLSelectElement>(null);
  const [couponInput, setCouponInput] = useState("");
  const [onlineSalesPromotions, setOnlineSalesPromotions] = useState<SalesPromotion[]>([]);
  const [salesCouponCode, setSalesCouponCode] = useState("");
  // Keep the validated code separate from the coupon input. An agent coupon
  // does not always create a sales-promotion record, so its code must still
  // travel with the order when checkout is confirmed.
  const [checkoutCouponCode, setCheckoutCouponCode] = useState("");
  // State updates are asynchronous. The checkout action may run immediately
  // after Apply, so keep the validated code in a ref as the source of truth
  // for the order request as well as showing it in state.
  const checkoutCouponCodeRef = useRef("");
  const setValidatedCheckoutCouponCode = (value: string) => {
    const code = normalizeCouponCode(value);
    checkoutCouponCodeRef.current = code;
    setCheckoutCouponCode(code);
  };
  const [firstPurchaseEligible, setFirstPurchaseEligible] = useState(false);
  const [onlineOffersReady, setOnlineOffersReady] = useState(false);
  const [onlineOfferTime, setOnlineOfferTime] = useState(() => new Date());
  const [appliedCoupon, setAppliedCoupon] = useState<MarketingRecord | null>(
    null,
  );
  const [marketingRecords, setMarketingRecords] = useState<MarketingRecord[]>(
    [],
  );
  const [agentCoupons, setAgentCoupons] = useState<MarketingRecord[]>([]);
  const [promotionalOffers, setPromotionalOffers] = useState<PromotionOffer[]>(
    [],
  );
  // Restore saved/URL previews after mount so server and first client markup
  // agree. The URL restoration effect below also handles cached products.
  const [quickProduct, setQuickProduct] = useState<Product | null>(null);
  const [quickProductImageOverride, setQuickProductImageOverride] = useState<
    string | null
  >(null);
  const overlayHistoryStack = useRef<string[]>([]);
  const overlayPageState = useRef<StorefrontPageHistoryState>({
    activeCategory: "All pieces",
    search: "",
    scrollY: 0,
  });
  const overlayScrollY = useRef<number | null>(null);
  const overlayHistoryCleanup = useRef(false);
  const overlayClosedFromBack = useRef(false);
  const overlayLastBackUrl = useRef<string | null>(null);
  const quickProductCloseRequested = useRef(false);
  const quickSelectionProductKey = useRef<string | null>(null);
  const requestedProductSelection = useRef<{
    variantName?: string;
    size?: string;
  } | null>(null);
  const cartActionFromUrl = useRef<string | null>(
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("fanzzy-cart-action")
      : null,
  );
  const overlayRestoredFromUrl = useRef(
    Boolean(
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("fanzzy-product"),
    ),
  );
  const [zoomedImage, setZoomedImage] = useState<{
    src: string;
    alt: string;
    adjustments?: ImageAdjustments;
  } | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(
    null,
  );
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [selectedPromotion, setSelectedPromotion] =
    useState<PromotionOffer | null>(null);
  const [selectedFreeSelections, setSelectedFreeSelections] = useState<
    PromotionSelection[]
  >([]);
  const [selectedBundleSelections, setSelectedBundleSelections] = useState<
    PromotionSelection[]
  >([]);
  const [toast, setToast] = useState("");
  const [email, setEmail] = useState("");
  const [subscribed, setSubscribed] = useState(false);
  const [newsletterMessage, setNewsletterMessage] = useState("");
  const [termsOpen, setTermsOpen] = useState(false);
  const [returnPolicyOpen, setReturnPolicyOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [announcementText, setAnnouncementText] = useState(
    "Complimentary shipping on orders above ₹500",
  );
  const [deliveryCharge, setDeliveryCharge] = useState<DeliveryCharge>(
    defaultDeliveryCharge,
  );
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(
    defaultPaymentSettings,
  );
  const [pickupHubs, setPickupHubs] = useState<PickupHub[]>(defaultPickupHubs);
  const [fulfillmentMethod, setFulfillmentMethod] =
    useState<FulfillmentMethod>("delivery");
  const [selectedPickupHubId, setSelectedPickupHubId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("online");
  const [activeCampaign, setActiveCampaign] = useState<MarketingRecord | null>(
    null,
  );
  const [heroSlides, setHeroSlides] = useState(initialHeroSlides);
  const [storeLogo, setStoreLogo] = useState(defaultStoreLogo);
  const [heroSlideIndex, setHeroSlideIndex] = useState(0);
  const [heroSlideDuration, setHeroSlideDuration] = useState(
    defaultHeroSlideDuration,
  );
  useLayoutEffect(() => {
    const cachedLogo = browserLocalStorage.getItem("fanzzy-store-logo")?.trim();
    if (cachedLogo) setStoreLogo(cachedLogo);
  }, []);
  const profileName = authUser?.phone || "Fanzzy customer";
  const openQuickProduct = useCallback(
    (
      product: Product,
      selection?: { variantName?: string; size?: string; image?: string },
    ) => {
      // Quick view replaces a temporary source drawer (search, saved pieces,
      // orders, or the assistant). This leaves exactly one Back step: product
      // view → the actual page underneath, without briefly showing that drawer.
      quickProductCloseRequested.current = false;
      quickSelectionProductKey.current = null;
      setSearchOpen(false);
      setAssistantOpen(false);
      setSavedOpen(false);
      setOrdersOpen(false);
      requestedProductSelection.current = selection || null;
      setQuickProductImageOverride(selection?.image || null);
      setQuickProduct(product);
    },
    [],
  );
  const closeQuickProduct = useCallback(() => {
    quickProductCloseRequested.current = true;
    setQuickProductImageOverride(null);
    setQuickProduct(null);
  }, []);
  const openCart = useCallback(() => {
    if (cartOpen) return;

    // The cart is opened from several event paths, including add-to-cart and
    // the mobile/profile drawers. Create its same-page entry in the event
    // handler so Back cannot run before the post-render history effect.
    if (overlayHistoryStack.current.length === 0) {
      const pageHistoryState: StorefrontPageHistoryState = {
        activeCategory,
        search,
        scrollY: Math.round(window.scrollY),
      };
      const scrollY = pageHistoryState.scrollY;
      overlayPageState.current = pageHistoryState;
      overlayScrollY.current = scrollY;
      overlayLastBackUrl.current = null;
      window.history.replaceState(
        {
          ...window.history.state,
          fanzzyPage: pageHistoryState,
          fanzzyOverlayScrollY: scrollY,
        },
        "",
        window.location.href,
      );
      window.history.pushState(
        {
          ...window.history.state,
          fanzzyOverlay: "cart",
          fanzzyPage: pageHistoryState,
          fanzzyOverlayScrollY: scrollY,
        },
        "",
        overlayHistoryUrl(["cart"]),
      );
      overlayHistoryStack.current = ["cart"];
    }

    setCartOpen(true);
  }, [activeCategory, cartOpen, search]);
  const selectCategory = useCallback(
    (category: string, section: CatalogCategorySection | "all" = "all") => {
      setActiveCategory(category);
      setActiveCategorySection(section);
      overlayPageState.current = {
        ...overlayPageState.current,
        activeCategory: category,
        scrollY: Math.round(window.scrollY),
      };
    },
    [],
  );
  const openCategoryProducts = useCallback(
    (category: string, section: CatalogCategorySection) => {
      setSearch("");
      selectCategory(category, section);
      // Only the category card navigates to the list. Filter buttons and popup
      // dismissal continue to keep the customer's current browsing position.
      window.requestAnimationFrame(() => {
        document
          .getElementById("shop")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    },
    [selectCategory],
  );
  const selectCategorySection = useCallback(
    (section: CatalogCategorySection) => {
      setActiveCategory("All pieces");
      setActiveCategorySection(section);
      overlayPageState.current = {
        ...overlayPageState.current,
        activeCategory: "All pieces",
        scrollY: Math.round(window.scrollY),
      };
    },
    [],
  );

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setInterval(
      () => setOtpCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  useEffect(() => {
    if (!otpCaptcha) return;
    const delay = Number.isFinite(otpCaptcha.expiresAt)
      ? Math.max(0, otpCaptcha.expiresAt - Date.now())
      : 0;
    const timer = window.setTimeout(() => {
      setOtpCaptcha(null);
      setOtpCaptchaAnswer("");
      setOtpCaptchaError("");
      setAuthMessage((current) => current === "Please enter and verify the CAPTCHA to resend the OTP." ? "" : current);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [otpCaptcha]);

  useEffect(() => {
    let active = true;
    const loadDeliveryCharge = async () => {
      const remote = await fetchStoreSetting("deliveryCharge");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-delivery-charge");
      if (active) setDeliveryCharge(parseDeliveryCharge(stored));
    };
    const refreshDeliveryCharge = () => {
      setDeliveryCharge(
        parseDeliveryCharge(
          browserLocalStorage.getItem("fanzzy-delivery-charge"),
        ),
      );
      void loadDeliveryCharge().catch(() => undefined);
    };
    void loadDeliveryCharge().catch(() => undefined);
    window.addEventListener(
      "fanzzy-delivery-charge-updated",
      refreshDeliveryCharge,
    );
    window.addEventListener("storage", refreshDeliveryCharge);
    return () => {
      active = false;
      window.removeEventListener(
        "fanzzy-delivery-charge-updated",
        refreshDeliveryCharge,
      );
      window.removeEventListener("storage", refreshDeliveryCharge);
    };
  }, []);

  useEffect(() => {
    const syncActiveMerchCollection = () => {
      const collectionId = new URLSearchParams(window.location.search).get("collection");
      setActiveMerchCollectionId(collectionId?.trim() || null);
    };
    syncActiveMerchCollection();
    window.addEventListener("popstate", syncActiveMerchCollection);
    return () => window.removeEventListener("popstate", syncActiveMerchCollection);
  }, []);

  useEffect(() => {
    const productId = new URLSearchParams(window.location.search).get(
      "fanzzy-product",
    );
    if (!productId) {
      quickProductCloseRequested.current = false;
      return;
    }
    if (quickProduct || quickProductCloseRequested.current) return;
    const storedProduct = readOverlayProduct();
    const product =
      products.find((candidate) => matchesProductKey(candidate, productId)) ||
      (storedProduct && matchesProductKey(storedProduct, productId)
        ? storedProduct
        : null);
    if (product) {
      overlayRestoredFromUrl.current = true;
      setQuickProduct(product);
    }
  }, [products, quickProduct]);

  useEffect(() => {
    if (!quickProduct) return;
    const latestProduct = products.find(
      (product) =>
        matchesProductKey(product, quickProduct.id) ||
        matchesProductKey(product, quickProduct.sku),
    );
    if (latestProduct && latestProduct !== quickProduct)
      setQuickProduct(latestProduct);
  }, [products, quickProduct]);

  useEffect(() => {
    let active = true;
    const loadPickupHubs = async () => {
      const remote = await fetchStoreSetting("pickupHubs");
      const remoteHubs = parsePickupHubs(remote.value);
      const localHubs = parsePickupHubs(
        browserLocalStorage.getItem("fanzzy-pickup-hubs"),
      );
      if (active) setPickupHubs(remoteHubs.length ? remoteHubs : localHubs);
    };
    const refreshPickupHubs = () => {
      setPickupHubs(
        parsePickupHubs(browserLocalStorage.getItem("fanzzy-pickup-hubs")),
      );
      void loadPickupHubs().catch(() => undefined);
    };
    void loadPickupHubs().catch(() => undefined);
    window.addEventListener("fanzzy-pickup-hubs-updated", refreshPickupHubs);
    window.addEventListener("storage", refreshPickupHubs);
    return () => {
      active = false;
      window.removeEventListener(
        "fanzzy-pickup-hubs-updated",
        refreshPickupHubs,
      );
      window.removeEventListener("storage", refreshPickupHubs);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncProducts = async () => {
      // Load the shared catalog and its product settings together. Previously
      // these requests ran one by one, leaving an old cached list on screen
      // while the storefront waited for every product setting to finish.
      const [remote, settings] = await withCatalogTimeout(Promise.all([
        fetchCatalogProducts("public"),
        fetchStoreSettings([
          "productVariants",
          "productVariantType",
          "productSizes",
          "productSizeStock",
          "productImageAdjustments",
          "productBillNames",
          "productSupplierNames",
        ]),
      ]));
      const {
        productVariants: variantsRemote,
        productVariantType: variantTypeRemote,
        productSizes: sizesRemote,
        productSizeStock: sizeStockRemote,
        productImageAdjustments: imageAdjustmentsRemote,
        productBillNames: billNameRemote,
        productSupplierNames: supplierNameRemote,
      } = settings;
      if (!active) return;
      setCatalogLoadFailed(Boolean(remote.error));
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      let imageAdjustmentsMap: Record<string, ProductImageAdjustments> = {};
      let billNameMap: Record<string, string> = {};
      let supplierNameMap: Record<string, string> = {};
      if (variantsRemote.value) {
        try {
          const parsed = JSON.parse(variantsRemote.value) as Record<
            string,
            ProductVariant[]
          >;
          if (parsed && typeof parsed === "object") variantsMap = parsed;
        } catch {
          variantsMap = {};
        }
      }
      if (variantTypeRemote.value) {
        try {
          const parsed = JSON.parse(variantTypeRemote.value) as Record<
            string,
            unknown
          >;
          if (parsed && typeof parsed === "object") {
            variantTypeMap = Object.fromEntries(
              Object.entries(parsed).filter(
                (entry): entry is [string, ProductVariantType] =>
                  entry[1] === "normal" || entry[1] === "size",
              ),
            );
          }
        } catch {
          variantTypeMap = {};
        }
      }
      if (sizesRemote.value) {
        try {
          const parsed = JSON.parse(sizesRemote.value) as Record<
            string,
            string[]
          >;
          if (parsed && typeof parsed === "object") sizesMap = parsed;
        } catch {
          sizesMap = {};
        }
      }
      if (sizeStockRemote.value) {
        try {
          const parsed = JSON.parse(sizeStockRemote.value) as Record<
            string,
            Record<string, number>
          >;
          if (parsed && typeof parsed === "object") sizeStockMap = parsed;
        } catch {
          sizeStockMap = {};
        }
      }
      if (imageAdjustmentsRemote.value) {
        try {
          const parsed = JSON.parse(imageAdjustmentsRemote.value) as Record<
            string,
            ProductImageAdjustments
          >;
          if (parsed && typeof parsed === "object")
            imageAdjustmentsMap = parsed;
        } catch {
          imageAdjustmentsMap = {};
        }
      }
      if (billNameRemote.value) {
        try {
          const parsed = JSON.parse(billNameRemote.value) as Record<
            string,
            unknown
          >;
          if (parsed && typeof parsed === "object") {
            billNameMap = Object.fromEntries(
              Object.entries(parsed).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            );
          }
        } catch {
          billNameMap = {};
        }
      }
      if (supplierNameRemote.value) {
        try {
          const parsed = JSON.parse(supplierNameRemote.value) as Record<
            string,
            unknown
          >;
          if (parsed && typeof parsed === "object") {
            supplierNameMap = Object.fromEntries(
              Object.entries(parsed).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            );
          }
        } catch {
          supplierNameMap = {};
        }
      }
      const localVariantsMap: Record<string, ProductVariant[]> = {};
      const storedVariantCache = browserLocalStorage.getItem(dataCacheKey("fanzzy-product-variants"));
      if (storedVariantCache) {
        try {
          const parsed = JSON.parse(storedVariantCache) as Record<
            string,
            ProductVariant[]
          >;
          if (parsed && typeof parsed === "object") {
            Object.entries(parsed).forEach(([key, variants]) => {
              if (Array.isArray(variants) && variants.length)
                localVariantsMap[key] = variants;
            });
          }
        } catch {
          // Ignore malformed local variant cache.
        }
      }
      const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      let localProducts: Product[] = [];
      if (stored) {
        try {
          const parsed: unknown = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            localProducts = filterCatalogProducts(parsed, "general")
              .filter(
                (product) =>
                  !isDemoProduct(product as { name?: string; sku?: string }),
              )
              .map(normalizeStoredProduct)
              .filter((product): product is Product => product !== null)
              .map((product) => {
                const savedVariants = getProductSetting(
                  variantsMap,
                  product.sku,
                  product.id,
                );
                const savedSizes = getProductSetting(
                  sizesMap,
                  product.sku,
                  product.id,
                );
                const savedSizeStock = getProductSetting(
                  sizeStockMap,
                  product.sku,
                  product.id,
                );
                const savedVariantType = getProductSetting(
                  variantTypeMap,
                  product.sku,
                  product.id,
                );
                return {
                  ...product,
                  variants: savedVariants?.length
                    ? savedVariants
                    : product.variants?.length
                      ? product.variants
                      : getProductSetting(
                          localVariantsMap,
                          product.sku,
                          product.id,
                        ) || [],
                  sizes: savedSizes?.length
                    ? savedSizes
                    : product.sizes?.length
                      ? product.sizes
                      : [],
                  sizeStock:
                    savedSizeStock && Object.keys(savedSizeStock).length
                      ? savedSizeStock
                      : product.sizeStock || {},
                  variantType:
                    savedVariantType ||
                    (savedSizes?.length
                      ? "size"
                      : product.variantType ||
                        (product.sizes?.length ? "size" : "normal")),
                  supplierName:
                    getProductSetting(
                      supplierNameMap,
                      product.sku,
                      product.id,
                    ) ||
                    product.supplierName ||
                    "",
                };
              });
          }
        } catch {
          browserLocalStorage.removeItem(dataCacheKey("fanzzy-products"));
        }
      }
      if (!remote.error && remote.data !== null) {
        const remoteProducts = remote.data
          .filter((product) => !isDemoProduct(product))
          .map((product, index) => {
            const savedAdjustments = getProductSetting(
              imageAdjustmentsMap,
              product.sku,
            );
            const savedVariants = getProductSetting(variantsMap, product.sku);
            const variants = (
              savedVariants?.length
                ? savedVariants
                : getProductSetting(localVariantsMap, product.sku) ||
                  product.variants
            ) as ProductVariant[] | undefined;
            const savedSizes = getProductSetting(sizesMap, product.sku);
            const inferredSizes = savedSizes?.length
              ? savedSizes
              : Array.from(
                  new Set(
                    (variants || [])
                      .map((variant) => variant.size)
                      .filter((size): size is string => Boolean(size)),
                  ),
                );
            const savedSizeStock =
              getProductSetting(sizeStockMap, product.sku) || {};
            const inferredSizeStock = Object.keys(savedSizeStock).length
              ? savedSizeStock
              : Object.fromEntries(
                  (variants || [])
                    .filter(
                      (variant) => variant.size && variant.stock !== undefined,
                    )
                    .map((variant) => [variant.size!, variant.stock!]),
                );
            return normalizeStoredProduct(
              {
                id: product.sku,
                sku: product.sku,
                name: product.name,
                category: product.category,
                stock: product.stock,
                price: product.price,
                image: product.image,
                hoverImage: product.hoverImage || product.image,
                tag: product.tag,
                tone: product.tone,
                compareAt: product.compareAt,
                variants: variants?.map((variant, variantIndex) => ({
                  ...variant,
                  name: variant.name || `Option ${variantIndex + 1}`,
                  adjustments: normalizeImageAdjustments(
                    savedAdjustments?.variants?.[variantIndex] ||
                      variant.adjustments,
                  ),
                })),
                sizes: inferredSizes,
                sizeStock: inferredSizeStock,
                variantType:
                  getProductSetting(variantTypeMap, product.sku) ||
                  (inferredSizes.length ? "size" : "normal"),
                imageAdjustments: savedAdjustments?.image,
                hoverImageAdjustments: savedAdjustments?.hoverImage,
                billName: getProductSetting(billNameMap, product.sku) || "",
                supplierName:
                  getProductSetting(supplierNameMap, product.sku) || "",
                vendorId: product.vendorId,
                vendorName: product.vendorName,
                vendorSlug: product.vendorSlug,
              },
              index,
            );
          })
          .filter((product): product is Product => product !== null);
        const remoteWithLocalVariants = remoteProducts.map((product) => ({
          ...product,
          variants: product.variants?.length
            ? product.variants
            : localProducts.find(
                (localProduct) => localProduct.id === product.id,
              )?.variants ||
              localVariantsMap[product.id] ||
              [],
        }));
        // Supabase is the shared catalog. Local storage is only a fallback for
        // devices that are offline or when Supabase has not been configured.
        setProducts(remoteWithLocalVariants);
        persistStorefrontProductCache(remoteWithLocalVariants);
        setCatalogLoading(false);
        return;
      }
      if (localProducts.length)
        setProducts(filterCatalogProducts(localProducts, "general"));
      else setProducts(defaultProducts);
      setCatalogLoading(false);
    };
    const refreshQueue = createCatalogRefreshQueue(syncProducts, () => {
        if (!active) return;
        setCatalogLoadFailed(true);
        setProducts(defaultProducts);
        setCatalogLoading(false);
    });
    const runSyncProducts = () => { void refreshQueue.run(); };
    runSyncProducts();
    const onProductsStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        [
          dataCacheKey("fanzzy-products"),
          dataCacheKey("fanzzy-product-variants"),
          "fanzzy-product-variant-type",
          "fanzzy-product-sizes",
          "fanzzy-product-size-stock",
          "fanzzy-product-image-adjustments",
          "fanzzy-product-bill-names",
          "fanzzy-product-supplier-names",
        ].includes(event.key)
      )
        runSyncProducts();
    };
    const onProductsUpdated = () => {
      runSyncProducts();
    };
    const unsubscribeFromCatalogProducts =
      subscribeToCatalogProducts(runSyncProducts);
    const refreshProductsOnFocus = () => {
      runSyncProducts();
    };
    const unsubscribeFromProductSettings = (
      [
        "productVariants",
        "productVariantType",
        "productSizes",
        "productSizeStock",
        "productBillNames",
        "productSupplierNames",
      ] as const
    ).map((key) =>
      subscribeToStoreSetting(key, () => {
        runSyncProducts();
      }),
    );
    window.addEventListener("focus", refreshProductsOnFocus);
    window.addEventListener("storage", onProductsStorage);
    window.addEventListener("fanzzy-products-updated", onProductsUpdated);
    return () => {
      active = false;
      refreshQueue.dispose();
      unsubscribeFromCatalogProducts();
      unsubscribeFromProductSettings.forEach((unsubscribe) => unsubscribe());
      window.removeEventListener("focus", refreshProductsOnFocus);
      window.removeEventListener("storage", onProductsStorage);
      window.removeEventListener("fanzzy-products-updated", onProductsUpdated);
    };
  }, []);

  useEffect(() => {
    const requestedSelection = requestedProductSelection.current;
    requestedProductSelection.current = null;
    const productKey = quickProduct ? quickProduct.sku || quickProduct.id : null;
    const preserveSelection = Boolean(productKey && productKey === quickSelectionProductKey.current && !requestedSelection);
    quickSelectionProductKey.current = productKey;
    const requestedVariantName = requestedSelection?.variantName
      ?.trim()
      .toLowerCase();
    const requestedVariant =
      quickProduct &&
      requestedVariantName &&
      getProductVariantType(quickProduct) === "normal"
        ? quickProduct.variants?.find(
            (variant, index) =>
              (variant.name || `Option ${index + 1}`).trim().toLowerCase() ===
              requestedVariantName,
          )
        : undefined;
    const availableVariant =
      quickProduct && getProductVariantType(quickProduct) === "normal"
        ? quickProduct.variants?.find(
            (variant) => getVariantStock(quickProduct, variant) > 0,
          )
        : undefined;
    setSelectedVariant((current) => {
      const matches = preserveSelection && current && quickProduct && getProductVariantType(quickProduct) === "normal"
        ? quickProduct.variants?.filter((variant) => variant.name === current.name && variant.size === current.size) || []
        : [];
      const preservedVariant = matches.find((variant) => variant.image === current?.image) || (matches.length === 1 ? matches[0] : undefined);
      return requestedVariant ?? preservedVariant ??
        availableVariant ??
        (quickProduct && getProductVariantType(quickProduct) === "normal"
          ? quickProduct.variants?.[0]
          : null) ??
        null;
    });
    const requestedSizeName = requestedSelection?.size
      ?.trim()
      .replace(/^size\s+/i, "")
      .toLowerCase();
    const requestedSize =
      quickProduct &&
      requestedSizeName &&
      getProductVariantType(quickProduct) === "size"
        ? getProductSizes(quickProduct).find(
            (size) =>
              size
                .trim()
                .replace(/^size\s+/i, "")
                .toLowerCase() === requestedSizeName,
          )
        : undefined;
    const availableSize =
      quickProduct && getProductVariantType(quickProduct) === "size"
        ? getProductSizes(quickProduct).find(
            (size) => getSelectionStock(quickProduct, null, size) > 0,
          )
        : undefined;
    setSelectedSize((current) => {
      const preservedSize = preserveSelection && current && quickProduct && getProductVariantType(quickProduct) === "size" && getProductSizes(quickProduct).includes(current) ? current : undefined;
      return requestedSize ?? preservedSize ?? availableSize ?? quickProduct?.sizes?.[0] ?? null;
    });
    setSelectedPromotion(null);
    setSelectedFreeSelections([]);
    setSelectedBundleSelections([]);
  }, [quickProduct]);

  useEffect(() => {
    let active = true;
    const syncCategories = async () => {
      const stored = browserLocalStorage.getItem("fanzzy-categories");
      let localCategories: StorefrontCategory[] = [];
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as Array<{
            name?: string;
            pieces?: number;
            image?: string;
            section?: CatalogCategorySection;
          }>;
          localCategories = parsed
            .filter((category) => category.name)
            .map((category, index) => ({
              name: category.name!,
              count: `${category.pieces ?? 0} pieces`,
              image:
                category.image || categoryImageFallback(category.name!, index),
              section: category.section || "normal",
            }));
        } catch {
          browserLocalStorage.removeItem("fanzzy-categories");
        }
      }
      if (active && localCategories.length)
        setCategories(dedupeStorefrontCategories(localCategories));
      const [remote, shared, vendorCategories] = await Promise.all([
        fetchCatalogCategories(),
        fetchStoreSetting("categoryCatalog"),
        fetchVendorCategoryNames(),
      ]);
      if (active && !vendorCategories.error)
        setVendorCategoryNames(vendorCategories.data);
      let sharedCategories: StorefrontCategory[] = [];
      if (shared.value) {
        try {
          const parsed = JSON.parse(shared.value) as Array<{
            name?: string;
            pieces?: number;
            image?: string;
            section?: CatalogCategorySection;
          }>;
          if (Array.isArray(parsed)) {
            sharedCategories = parsed
              .filter((category) => category.name)
              .map((category, index) => ({
                name: category.name!,
                count: `${category.pieces ?? 0} pieces`,
                image:
                  category.image ||
                  categoryImageFallback(category.name!, index),
                section: category.section || "normal",
              }));
          }
        } catch {
          // Ignore an invalid shared category snapshot and use the catalog table.
        }
      }
      if (active && !remote.error && remote.data && remote.data.length) {
        const categoryIdentity = (
          name: string,
          section: CatalogCategorySection = "normal",
        ) => `${name.trim()}::${section}`;
        const knownCategories = [...sharedCategories, ...localCategories];
        const localCategoryByIdentity = new Map(
          knownCategories.map((category) => [
            categoryIdentity(category.name, category.section),
            category,
          ]),
        );
        const categoryByExactName = new Map<
          string,
          StorefrontCategory | null
        >();
        knownCategories.forEach((category) => {
          const key = category.name.trim();
          const previous = categoryByExactName.get(key);
          categoryByExactName.set(
            key,
            previous && previous.section !== category.section ? null : category,
          );
        });
        const remoteCategories = remote.data.map((category, index) => ({
          name: category.name,
          count: `${category.pieces} pieces`,
          image: category.image || categoryImageFallback(category.name, index),
          section:
            localCategoryByIdentity.get(
              categoryIdentity(category.name, category.section || "normal"),
            )?.section ||
            categoryByExactName.get(category.name.trim())?.section ||
            category.section ||
            "normal",
        }));
        const remoteIdentities = new Set(
          remoteCategories.map((category) =>
            categoryIdentity(category.name, category.section),
          ),
        );
        const localOnlyCategories = knownCategories.filter(
          (category) =>
            !remoteIdentities.has(
              categoryIdentity(category.name, category.section),
            ),
        );
        setCategories(
          dedupeStorefrontCategories(
            inferLegacyCategorySections([
              ...remoteCategories,
              ...localOnlyCategories,
            ]),
          ),
        );
        return;
      }
      if (active && (sharedCategories.length || localCategories.length)) {
        const merged = [...sharedCategories, ...localCategories];
        setCategories(
          dedupeStorefrontCategories(inferLegacyCategorySections(merged)),
        );
      }
    };
    const runSyncCategories = () => {
      void syncCategories().catch(() => undefined);
    };
    runSyncCategories();
    const unsubscribeFromVendorCategories =
      subscribeToVendorCategories(runSyncCategories);
    window.addEventListener("storage", runSyncCategories);
    window.addEventListener("fanzzy-categories-updated", runSyncCategories);
    window.addEventListener("focus", runSyncCategories);
    return () => {
      active = false;
      unsubscribeFromVendorCategories();
      window.removeEventListener("storage", runSyncCategories);
      window.removeEventListener(
        "fanzzy-categories-updated",
        runSyncCategories,
      );
      window.removeEventListener("focus", runSyncCategories);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const parseRequests = (value: string | null) => {
      if (!value) return [] as RefundRequest[];
      try {
        const parsed = JSON.parse(value) as unknown;
        if (!Array.isArray(parsed)) return [] as RefundRequest[];
        return parsed
          .filter((request): request is Partial<RefundRequest> =>
            Boolean(request && typeof request === "object"),
          )
          .map((request, index) => ({
            id:
              typeof request.id === "string" && request.id
                ? request.id
                : `refund-${index + 1}`,
            orderId: typeof request.orderId === "string" ? request.orderId : "",
            userId: typeof request.userId === "string" ? request.userId : "",
            customerName:
              typeof request.customerName === "string"
                ? request.customerName
                : "Customer",
            phone: typeof request.phone === "string" ? request.phone : "",
            amount: typeof request.amount === "string" ? request.amount : "₹0",
            status: (request.status === "Approved" ||
            request.status === "Rejected" ||
            request.status === "Refunded" ||
            request.status === "Delivered"
              ? request.status
              : "Requested") as RefundRequestStatus,
            requestType: (request.requestType === "Exchange" ? "Exchange" : "Return") as ReturnRequestKind,
            reason:
              typeof request.reason === "string"
                ? request.reason
                : "Customer requested a refund",
            createdAt:
              typeof request.createdAt === "string"
                ? request.createdAt
                : new Date().toISOString(),
            updatedAt:
              typeof request.updatedAt === "string"
                ? request.updatedAt
                : undefined,
            requestedItemIds: Array.isArray(request.requestedItemIds)
              ? request.requestedItemIds.filter(
                  (itemId): itemId is string =>
                    typeof itemId === "string" && itemId.trim().length > 0,
                )
              : undefined,
            requestedItems: Array.isArray(request.requestedItems)
              ? request.requestedItems.filter(
                  (item): item is RequestedReturnItem =>
                    Boolean(
                      item &&
                        typeof item === "object" &&
                        typeof item.orderItemId === "string" &&
                        item.orderItemId.trim() &&
                        Number.isInteger(item.quantity) &&
                        item.quantity > 0,
                    ),
                )
              : undefined,
            returnJourney: request.returnJourney &&
              typeof request.returnJourney.returnId === "string" &&
              typeof request.returnJourney.approvedAt === "string" &&
              typeof request.returnJourney.dispatchDeadline === "string"
              ? request.returnJourney : undefined,
            exchangeDetails: parseExchangeRequestDetails(request.exchangeDetails),
            exchangeShipment: parseExchangeShipment(request.exchangeShipment),
          }))
          .filter((request) => request.orderId && request.userId);
      } catch {
        return [] as RefundRequest[];
      }
    };
    const loadRefundRequests = async () => {
      const remote = await fetchStoreSetting("refundRequests");
      const stored =
        remote.error
          ? browserLocalStorage.getItem("fanzzy-refund-requests")
          : remote.value;
      if (active) setRefundRequests(parseRequests(stored));
    };
    const refreshRefundRequests = () => {
      setRefundRequests(
        parseRequests(browserLocalStorage.getItem("fanzzy-refund-requests")),
      );
      void loadRefundRequests().catch(() => undefined);
    };
    void loadRefundRequests().catch(() => undefined);
    window.addEventListener(
      "fanzzy-refund-requests-updated",
      refreshRefundRequests,
    );
    window.addEventListener("storage", refreshRefundRequests);
    const timer = window.setInterval(() => {
      void loadRefundRequests().catch(() => undefined);
    }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(
        "fanzzy-refund-requests-updated",
        refreshRefundRequests,
      );
      window.removeEventListener("storage", refreshRefundRequests);
    };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    for (const request of refundRequests) {
      if (request.userId !== authUser.id || request.requestType !== "Return" ||
          request.status !== "Approved" || !request.returnJourney?.trackingNumber ||
          orders.find((order) => order.id === request.orderId)?.paymentMethod !== "cod") continue;
      const key = `${authUser.id}:${request.id}`;
      if (returnPayoutChecked.current.has(key)) continue;
      returnPayoutChecked.current.add(key);
      void customerApiFetch(`/returns/cod-payout-details?requestId=${encodeURIComponent(request.id)}`)
        .then(async (response) => {
          if (!response.ok) throw new Error("Payout status unavailable.");
          const result = await response.json() as { destination: { maskedDestination: string; status: string } | null };
          setReturnPayoutStatuses((current) => ({ ...current, [key]: result.destination }));
        })
        .catch(() => { returnPayoutChecked.current.delete(key); });
    }
  }, [authUser, refundRequests, orders]);

  useEffect(() => {
    let active = true;
    const loadPaymentSettings = async () => {
      const remote = await fetchStoreSetting("paymentMethods");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-payment-methods");
      if (active && stored) setPaymentSettings(parsePaymentSettings(stored));
    };
    const refreshPaymentSettings = () => {
      setPaymentSettings(
        parsePaymentSettings(
          browserLocalStorage.getItem("fanzzy-payment-methods"),
        ),
      );
      void loadPaymentSettings().catch(() => undefined);
    };
    void loadPaymentSettings().catch(() => undefined);
    window.addEventListener(
      "fanzzy-payment-methods-updated",
      refreshPaymentSettings,
    );
    window.addEventListener("storage", refreshPaymentSettings);
    return () => {
      active = false;
      window.removeEventListener(
        "fanzzy-payment-methods-updated",
        refreshPaymentSettings,
      );
      window.removeEventListener("storage", refreshPaymentSettings);
    };
  }, []);

  useEffect(() => {
    if (
      paymentMethod === "cod" &&
      !paymentSettings.cod &&
      paymentSettings.online
    )
      setPaymentMethod("online");
    if (
      paymentMethod === "online" &&
      !paymentSettings.online &&
      paymentSettings.cod
    )
      setPaymentMethod("cod");
  }, [paymentMethod, paymentSettings.cod, paymentSettings.online]);

  useEffect(() => {
    const syncAgentCoupons = async () => {
      const remote = await fetchStoreSetting("agents");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-agents");
      setAgentCoupons(parseAgentCoupons(stored));
    };
    const runSyncAgentCoupons = () => {
      void syncAgentCoupons().catch(() => setAgentCoupons([]));
    };
    const unsubscribeFromAgentCoupons = subscribeToStoreSetting(
      "agents",
      runSyncAgentCoupons,
    );
    runSyncAgentCoupons();
    window.addEventListener("storage", runSyncAgentCoupons);
    window.addEventListener("fanzzy-agents-updated", runSyncAgentCoupons);
    return () => {
      unsubscribeFromAgentCoupons();
      window.removeEventListener("storage", runSyncAgentCoupons);
      window.removeEventListener("fanzzy-agents-updated", runSyncAgentCoupons);
    };
  }, []);

  useEffect(() => {
    let active = true;
    siteApiFetch("/vendors", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as {
          vendors?: StorefrontVendor[];
        };
        if (active) setVendors(body.vendors || []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let publishTimer: number | null = null;
    const syncMerchCollections = async () => {
      const remote = await fetchStoreSetting("collections");
      const stored = remote.value || browserLocalStorage.getItem("fanzzy-collections");
      if (active) setMerchCollections(parseLiveMerchCollections(stored));
      if (publishTimer !== null) window.clearTimeout(publishTimer);
      const nextPublishAt = nextScheduledCollectionPublicationAt(stored);
      if (nextPublishAt !== null)
        publishTimer = window.setTimeout(refresh, Math.max(50, nextPublishAt - Date.now() + 50));
    };
    const refresh = () => { void syncMerchCollections(); };
    refresh();
    const unsubscribe = subscribeToStoreSetting("collections", refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("fanzzy-collections-updated", refresh);
    return () => {
      active = false;
      if (publishTimer !== null) window.clearTimeout(publishTimer);
      unsubscribe();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("fanzzy-collections-updated", refresh);
    };
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const requestedCategory = urlParams.get("category")?.trim().toLowerCase();
    const requestedSection = urlParams.get("section");
    if (!categories.length) return;
    if (
      !requestedCategory &&
      (requestedSection === "normal" || requestedSection === "luxury")
    ) {
      setActiveCategory("All pieces");
      setActiveCategorySection(requestedSection);
      overlayPageState.current = {
        ...overlayPageState.current,
        activeCategory: "All pieces",
      };
      return;
    }
    if (!requestedCategory) return;
    if (
      (requestedSection === "luxury" || !requestedSection) &&
      isGenericLuxuryCategoryName(requestedCategory)
    ) {
      setActiveCategory("All pieces");
      setActiveCategorySection("luxury");
      overlayPageState.current = {
        ...overlayPageState.current,
        activeCategory: "All pieces",
      };
      return;
    }
    const matchingCategory = categories.find(
      (category) =>
        (category.name.trim().toLowerCase() === requestedCategory ||
          categoryFilterKey(category.name) ===
            categoryFilterKey(requestedCategory)) &&
        ((requestedSection !== "normal" && requestedSection !== "luxury") ||
          category.section === requestedSection),
    );
    if (!matchingCategory) return;
    setActiveCategory(matchingCategory.name);
    setActiveCategorySection(matchingCategory.section);
    overlayPageState.current = {
      ...overlayPageState.current,
      activeCategory: matchingCategory.name,
    };
  }, [categories]);

  useEffect(() => {
    let active = true;
    let syncInFlight = false;
    const updateOrdersIfChanged = (next: CustomerOrder[]) => {
      if (active)
        setOrders((current) =>
          ordersHaveSameData(current, next) ? current : next,
        );
    };
    const syncOrders = async (recoverCapturedPayments = false) => {
      if (syncInFlight) return;
      syncInFlight = true;
      const userId = authUser?.id;
      if (!userId) {
        updateOrdersIfChanged([]);
        syncInFlight = false;
        return;
      }
      try {
        // Recover captured payments on the initial load in the background so it
        // cannot delay the customer’s already available order list.
        if (recoverCapturedPayments) {
          void siteApiFetch("/razorpay/sync-payments", {
            method: "POST",
          }).catch(() => undefined);
        }

        const remote = await fetchCustomerOrders<CustomerOrder>();
        if (!remote.error && remote.data) {
          updateOrdersIfChanged(
            remote.data.filter(
              (order) => order?.id && isCustomerOrder(order, authUser),
            ),
          );
        }
      } finally {
        syncInFlight = false;
      }
    };
    const runSyncOrders = (recoverCapturedPayments = false) => {
      void syncOrders(recoverCapturedPayments).catch(() => undefined);
    };
    runSyncOrders(true);
    // Realtime is the fast path; this short polling fallback also works when
    // Supabase replication is delayed or unavailable.
    const liveOrderTimer = window.setInterval(() => {
      runSyncOrders(false);
    }, 5000);
    const unsubscribeFromLiveOrders = subscribeToStoreSetting("orders", () => {
      runSyncOrders(false);
    });
    const onStorageOrdersUpdated = () => {
      runSyncOrders(false);
    };
    const onLocalOrdersUpdated = () => {
      runSyncOrders(false);
    };
    window.addEventListener("storage", onStorageOrdersUpdated);
    window.addEventListener("fanzzy-orders-updated", onLocalOrdersUpdated);
    return () => {
      active = false;
      window.clearInterval(liveOrderTimer);
      unsubscribeFromLiveOrders();
      window.removeEventListener("storage", onStorageOrdersUpdated);
      window.removeEventListener("fanzzy-orders-updated", onLocalOrdersUpdated);
    };
  }, [authUser?.id]);

  const delhiveryOrderKey = useMemo(
    () =>
      orders
        .filter((order) => order.delhiveryAwb)
        .map((order) => `${order.id}::${order.delhiveryAwb}`)
        .sort()
        .join("|"),
    [orders],
  );

  useEffect(() => {
    if (!authUser?.id || !delhiveryOrderKey) return;
    let active = true;
    const orderWaybills = delhiveryOrderKey.split("|").map((value) => {
      const [id, waybill] = value.split("::");
      return { id, waybill };
    });
    const refreshTracking = async () => {
      const updates = await Promise.all(
        orderWaybills.map(async ({ id, waybill }) => {
          try {
            const response = await siteApiFetch("/delhivery/track", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ orderId: id, waybill }),
              cache: "no-store",
            });
            if (!response.ok) return null;
            const body = (await response.json()) as {
              tracking?: {
                status?: string;
                statusType?: string;
                statusDate?: string;
                location?: string;
                scans?: DelhiveryScan[];
              };
            };
            return body.tracking ? { id, tracking: body.tracking } : null;
          } catch {
            return null;
          }
        }),
      );
      if (!active) return;
      const byOrder = new Map(
        updates
          .filter((update): update is NonNullable<typeof update> =>
            Boolean(update),
          )
          .map((update) => [update.id, update.tracking]),
      );
      if (!byOrder.size) return;
      const trackedAt = new Date().toISOString();
      setOrders((current) =>
        current.map((order) => {
          const tracking = byOrder.get(order.id);
          if (!tracking) return order;
          return {
            ...order,
            delhiveryLiveStatus: tracking.status || order.delhiveryLiveStatus,
            delhiveryLiveStatusType:
              tracking.statusType || order.delhiveryLiveStatusType,
            delhiveryLiveStatusDate:
              tracking.statusDate || order.delhiveryLiveStatusDate,
            delhiveryLiveLocation:
              tracking.location || order.delhiveryLiveLocation,
            delhiveryScans: tracking.scans?.length
              ? tracking.scans
              : order.delhiveryScans,
            delhiveryLastTrackedAt: trackedAt,
          };
        }),
      );
    };
    void refreshTracking();
    const trackingTimer = window.setInterval(() => {
      void refreshTracking();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(trackingTimer);
    };
  }, [authUser?.id, delhiveryOrderKey]);

  const exchangeShipmentKey = useMemo(
    () =>
      refundRequests
        .filter(
          (request) =>
            request.requestType === "Exchange" &&
            request.status === "Approved" &&
            request.exchangeShipment?.awb,
        )
        .map((request) => `${request.id}::${request.exchangeShipment?.awb}`)
        .sort()
        .join("|"),
    [refundRequests],
  );

  useEffect(() => {
    if (!authUser?.id || !exchangeShipmentKey) return;
    let active = true;
    const shipments = exchangeShipmentKey.split("|").map((value) => {
      const [requestId, waybill] = value.split("::");
      return { requestId, waybill };
    });
    const refreshExchangeTracking = async () => {
      const updates = await Promise.all(
        shipments.map(async ({ requestId, waybill }) => {
          try {
            const response = await siteApiFetch("/exchanges/delhivery/track", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ requestId, waybill }),
              cache: "no-store",
            });
            if (!response.ok) return null;
            const body = (await response.json()) as {
              status?: RefundRequestStatus;
              exchangeShipment?: ExchangeShipment;
            };
            return body.status && body.exchangeShipment
              ? { requestId, status: body.status, exchangeShipment: body.exchangeShipment }
              : null;
          } catch {
            return null;
          }
        }),
      );
      if (!active) return;
      const byRequest = new Map(
        updates
          .filter((update): update is NonNullable<typeof update> => Boolean(update))
          .map((update) => [update.requestId, update]),
      );
      if (!byRequest.size) return;
      setRefundRequests((current) =>
        current.map((request) => {
          const update = byRequest.get(request.id);
          return update
            ? { ...request, status: update.status, exchangeShipment: update.exchangeShipment }
            : request;
        }),
      );
    };
    void refreshExchangeTracking();
    const trackingTimer = window.setInterval(() => {
      void refreshExchangeTracking();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(trackingTimer);
    };
  }, [authUser?.id, exchangeShipmentKey]);

  const activeMerchCollection = useMemo(
    () => merchCollections.find((collection) => collection.id === activeMerchCollectionId) || null,
    [activeMerchCollectionId, merchCollections],
  );
  const activeMerchCollectionSkus = useMemo(
    () => new Set(activeMerchCollection?.productSkus || []),
    [activeMerchCollection],
  );

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products
      .filter((product) => {
        const categoryMatch = activeMerchCollection
          ? true
          : activeCategory === "All pieces"
            ? activeCategorySection === "all" ||
              productCatalogSection(product.category, categories) ===
                activeCategorySection
            : matchesCatalogCategory(
                product.category,
                activeCategory,
                activeCategorySection,
                categories,
              );
        const collectionMatch = !activeMerchCollection || Boolean(product.sku && activeMerchCollectionSkus.has(product.sku));
        const searchMatch =
          !query ||
          `${product.name} ${product.category} ${product.vendorName || ""}`
            .toLowerCase()
            .includes(query);
        return collectionMatch && categoryMatch && searchMatch;
      })
      .sort((left, right) => {
        // Keep low-to-high as the initial storefront order, while allowing customers to change it.
        switch (productSort) {
          case "price-high":
            return getCustomerPrice(right) - getCustomerPrice(left);
          case "name":
            return left.name.localeCompare(right.name);
          case "stock":
            return right.stock - left.stock;
          case "featured":
            return 0;
          case "price-low":
          default:
            return getCustomerPrice(left) - getCustomerPrice(right);
        }
      });
  }, [
    activeCategory,
    activeCategorySection,
    activeMerchCollection,
    activeMerchCollectionSkus,
    categories,
    productSort,
    products,
    search,
  ]);

  const storefrontCategories = useMemo(() => categories, [categories]);
  const filterCategories = useMemo(
    () => ({
      normal: dedupeStorefrontCategories(
        storefrontCategories.filter(
          (category) => category.section !== "luxury",
        ),
      ),
      luxury: dedupeStorefrontCategories(
        storefrontCategories.filter(
          (category) => category.section === "luxury",
        ),
      ),
    }),
    [storefrontCategories],
  );
  useEffect(() => {
    if (activeCategory === "All pieces") return;
    const matchingCategory = storefrontCategories.find(
      (category) =>
        categoryFilterKey(category.name) ===
          categoryFilterKey(activeCategory) &&
        (activeCategorySection === "all" ||
          category.section === activeCategorySection),
    );
    if (!matchingCategory) {
      setActiveCategory("All pieces");
      setActiveCategorySection("all");
    } else if (activeCategory !== matchingCategory.name) {
      setActiveCategory(matchingCategory.name);
    }
  }, [activeCategory, activeCategorySection, storefrontCategories]);
  const duplicateFilterCategoryKeys = useMemo(() => {
    const sectionsByCategory = new Map<string, Set<CatalogCategorySection>>();
    storefrontCategories.forEach((category) => {
      const key = categoryFilterKey(category.name);
      if (!key) return;
      const sections =
        sectionsByCategory.get(key) || new Set<CatalogCategorySection>();
      sections.add(category.section);
      sectionsByCategory.set(key, sections);
    });
    return new Set(
      Array.from(sectionsByCategory.entries())
        .filter(([, sections]) => sections.size > 1)
        .map(([key]) => key),
    );
  }, [storefrontCategories]);

  const offersForProduct = useCallback(
    (product: Product) =>
      promotionalOffers.filter((offer) => {
        const paidScope = offer.eligiblePaid;
        if (!paidScope.length) return true;
        return paidScope.some(
          (selection) =>
            selection.productId === product.id ||
            selection.productId === product.sku ||
            selection.productId ===
              product.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        );
      }),
    [promotionalOffers],
  );
  const promotionsByProductId = useMemo(
    () =>
      new Map(
        products.map(
          (product) => [product.id, offersForProduct(product)] as const,
        ),
      ),
    [offersForProduct, products],
  );
  const makePromotionSelection = (
    product: Product,
    variant?: ProductVariant | null,
    size?: string | null,
  ): PromotionSelection => ({
    productId: product.id,
    sku: product.sku,
    variantName: variant?.name,
    size: size || undefined,
    price: getCustomerPrice(product),
    stock: getSelectionStock(product, variant, size),
  });

  const cartItems = Object.entries(cart).flatMap(([cartKey, quantity]) => {
    const productId = cartKey.split("::", 1)[0];
    const product = catalogProducts.find((item) =>
      matchesProductKey(item, productId),
    );
    return product
      ? [
          {
            ...product,
            cartKey,
            quantity,
            variant: cartVariants[cartKey] ?? null,
            size: cartSizes[cartKey] ?? null,
            promotion: cartPromotionLines[cartKey] ?? null,
          },
        ]
      : [];
  });
  const getProductCartLines = (product: Product) =>
    cartItems.filter((item) => item.id === product.id && !item.promotion);
  const getProductCartQuantity = (product: Product) =>
    getProductCartLines(product).reduce((sum, item) => sum + item.quantity, 0);
  const increaseProductCart = (product: Product) => {
    const line = getProductCartLines(product)[0];
    if (line) updateQuantity(line.cartKey, 1);
  };
  const decreaseProductCart = (product: Product) => {
    const line = getProductCartLines(product)[0];
    if (line) updateQuantity(line.cartKey, -1);
  };
  const cartStockIssues = cartItems.filter((product) => {
    const availableStock = getSelectionStock(
      product,
      product.variant,
      product.size,
    );
    return availableStock <= 0 || product.quantity > availableStock;
  });
  const cartHasSoldOutItems = cartStockIssues.some(
    (product) => getSelectionStock(product, product.variant, product.size) <= 0,
  );
  const cartHasProductsWithoutPrice = cartItems.some(
    (product) => !hasSellablePrice(product),
  );
  // Keep the badge and the drawer in sync when an old cart line no longer
  // resolves to a product in the current catalog.
  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const getCartLinePrice = (product: (typeof cartItems)[number]) =>
    product.promotion?.linePrice ?? getCustomerPrice(product);
  const subtotal = cartItems.reduce(
    (sum, product) => sum + getCartLinePrice(product) * product.quantity,
    0,
  );
  const selectedVariantStock = quickProduct
    ? getSelectionStock(quickProduct, selectedVariant, selectedSize)
    : 0;
  const quickProductPriceAvailable = Boolean(
    quickProduct && hasSellablePrice(quickProduct),
  );
  const legacyCouponDiscount = appliedCoupon
    ? getCouponDiscount(appliedCoupon, subtotal)
    : 0;
  const bogoCampaign = isBogoCampaign(activeCampaign) ? activeCampaign : null;
  const bogoQuantities = getBogoQuantities(bogoCampaign);
  const bogoOfferLabel = getBogoOfferLabel(bogoCampaign);
  const bogoEligibleIds = bogoCampaign?.eligibleProductIds?.length
    ? new Set(bogoCampaign.eligibleProductIds.map((id) => id.toLowerCase()))
    : null;
  const bogoPrices = bogoCampaign
    ? cartItems
        .flatMap((product) => {
          if (bogoEligibleIds && !bogoEligibleIds.has(product.id.toLowerCase()))
            return [];
          return Array.from({ length: product.quantity }, () =>
            getCustomerPrice(product),
          );
        })
        .sort((a, b) => a - b)
    : [];
  const bogoFreeCount =
    Math.floor(bogoPrices.length / (bogoQuantities.buy + bogoQuantities.get)) *
    bogoQuantities.get;
  const legacyBogoDiscount = bogoPrices
    .slice(0, bogoFreeCount)
    .reduce((sum, price) => sum + price, 0);
  const onlinePromotionLines = cartItems.map((product) => ({ productId: product.sku || product.id, category: product.category, price: getCartLinePrice(product), quantity: product.quantity }));
  const appliedCheckoutCouponCode = normalizeCouponCode(
    checkoutCouponCode || salesCouponCode || appliedCoupon?.code,
  );
  const onlineCustomerContext = { couponCode: appliedCheckoutCouponCode, customerPhone: authUser?.phone, historyAvailable: Boolean(authUser && firstPurchaseEligible), previousCustomerPhones: [], now: onlineOfferTime };
  const onlineOffer = calculateWebsiteSalesPromotion({ promotions: onlineSalesPromotions, lines: onlinePromotionLines, context: onlineCustomerContext, legacyCoupon: legacyCouponDiscount, legacyPromotion: legacyBogoDiscount, hasGroupedPromotion: cartItems.some((product) => Boolean(product.promotion)), delivery: deliveryCharge, pickup: fulfillmentMethod === "pickup" });
  const couponDiscount = onlineOffer.couponDiscount;
  const bogoDiscount = onlineOffer.promotionDiscount;
  const selectedPickupHub =
    pickupHubs.find((hub) => hub.id === selectedPickupHubId) || null;
  const deliveryTotal = onlineOffer.shippingTotal;
  const codTotal = paymentMethod === "cod" ? paymentSettings.codCharge : 0;
  const orderTotal = Math.max(
    0,
    subtotal - couponDiscount - bogoDiscount + deliveryTotal + codTotal,
  );

  useEffect(() => {
    if (isPaying) return;
    let alive = true;
    const sync = async () => {
      try {
        const response = await customerApiFetch(`/offers${salesCouponCode ? `?coupon=${encodeURIComponent(salesCouponCode)}` : ""}`, { cache: "no-store", credentials: "include" });
        const body = await response.json() as { promotions?: unknown; firstPurchaseEligible?: boolean };
        if (!response.ok || !Array.isArray(body.promotions)) throw new Error("Offers unavailable");
        if (alive) { setOnlineSalesPromotions(parseSalesPromotions(JSON.stringify(body.promotions))); setFirstPurchaseEligible(body.firstPurchaseEligible === true); setOnlineOffersReady(true); setOnlineOfferTime(new Date()); }
      } catch {
        if (alive) {
          // Local previews can share the admin's device cache. Live checkout
          // accepts only offers loaded from the authoritative server.
          if (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test") { let cachedOffers: string | null = null; try { cachedOffers = browserLocalStorage.getItem("fanzzy-sales-promotions"); } catch { /* Browser storage is optional. */ } setOnlineSalesPromotions(parseSalesPromotions(cachedOffers)); setOnlineOffersReady(true); setOnlineOfferTime(new Date()); }
          else { setOnlineSalesPromotions([]); setOnlineOffersReady(false); }
          setFirstPurchaseEligible(false);
        }
      }
    };
    setFirstPurchaseEligible(false);
    setOnlineOffersReady(false);
    void sync();
    const refresh = () => { void sync(); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("fanzzy-sales-promotions-updated", refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener("fanzzy-sales-promotions-updated", refresh); window.removeEventListener("storage", refresh); window.removeEventListener("focus", refresh); };
  }, [authUser?.id, isPaying, salesCouponCode]);

  useEffect(() => {
    const userId = authUser?.id;
    const ownerId = userId || "guest";
    const readCart = <T,>(key: string): T => {
      try {
        const parsed = JSON.parse(browserLocalStorage.getItem(key) || "{}");
        return parsed && typeof parsed === "object" ? (parsed as T) : ({} as T);
      } catch {
        return {} as T;
      }
    };

    setCartReadyOwner(null);
    if (!userId) {
      setCart(readCart<Record<string, number>>(cartStorageKey(ownerId)));
      setCartVariants(
        readCart<Record<string, ProductVariant | null>>(
          cartVariantsStorageKey(ownerId),
        ),
      );
      setCartSizes(
        readCart<Record<string, string | null>>(`fanzzy-cart-sizes:${ownerId}`),
      );
      cartOwnerId.current = ownerId;
      setCartReadyOwner(ownerId);
      return;
    }

    const guestCart = readCart<Record<string, number>>(cartStorageKey("guest"));
    const userCart = readCart<Record<string, number>>(cartStorageKey(userId));
    const guestVariants = readCart<Record<string, ProductVariant | null>>(
      cartVariantsStorageKey("guest"),
    );
    const userVariants = readCart<Record<string, ProductVariant | null>>(
      cartVariantsStorageKey(userId),
    );
    const guestSizes = readCart<Record<string, string | null>>(
      `fanzzy-cart-sizes:guest`,
    );
    const userSizes = readCart<Record<string, string | null>>(
      `fanzzy-cart-sizes:${userId}`,
    );
    const mergedCart = { ...userCart };
    Object.entries(guestCart).forEach(([cartKey, quantity]) => {
      mergedCart[cartKey] = (mergedCart[cartKey] ?? 0) + quantity;
    });
    setCart(mergedCart);
    setCartVariants({ ...guestVariants, ...userVariants });
    setCartSizes({ ...guestSizes, ...userSizes });
    removeOptionalBrowserCache(cartStorageKey("guest"));
    removeOptionalBrowserCache(cartVariantsStorageKey("guest"));
    removeOptionalBrowserCache("fanzzy-cart-sizes:guest");
    cartOwnerId.current = ownerId;
    setCartReadyOwner(ownerId);
  }, [authUser?.id]);

  useEffect(() => {
    const ownerId = authUser?.id || "guest";
    if (cartReadyOwner !== ownerId || cartOwnerId.current !== ownerId) return;
    writeOptionalBrowserCache(cartStorageKey(ownerId), cart);
    writeOptionalBrowserCache(cartVariantsStorageKey(ownerId), cartVariants);
    writeOptionalBrowserCache(`fanzzy-cart-sizes:${ownerId}`, cartSizes);
  }, [authUser?.id, cartReadyOwner, cart, cartVariants, cartSizes]);

  useEffect(() => {
    let active = true;
    const storedUser = readStoredCustomerAuthUser();
    const loadCustomerSession = async () => {
      try {
        const response = await customerAuthRequest("session", {
          cache: "no-store",
        });
        if (!response.ok) {
          if (active && storedUser) {
            setAuthUser(storedUser);
            setCheckoutForm((current) => ({
              ...current,
              phone: current.phone || storedUser.phone,
            }));
          }
          return;
        }
        const result = (await response.json()) as {
          user?: CustomerAuthUser | null;
        };
        if (!active) return;
        const user = result.user || null;
        if (!user) {
          // A valid browser token is the last known authenticated state. Do not
          // erase it when the external session endpoint briefly returns an
          // empty response during checkout or another network transition.
          if (storedUser) {
            setAuthUser(storedUser);
            setCheckoutForm((current) => ({
              ...current,
              phone: current.phone || storedUser.phone,
            }));
            return;
          }
          setAuthUser(null);
          return;
        }
        setAuthUser(user);
        saveCustomerAuthUser(user);
        if (user)
          setCheckoutForm((current) => ({
            ...current,
            phone: current.phone || user.phone,
          }));
      } catch {
        // Keep a locally restorable session through temporary network/CORS failures.
        // The next successful session check will still validate the token server-side.
        if (active && !storedUser) setAuthUser(null);
      }
    };
    void loadCustomerSession();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    const timeout = window.setTimeout(
      () => {
        if (authJustVerified) {
          setAuthJustVerified(false);
          setAuthOpen(false);
        }
        if (
          browserLocalStorage.getItem(checkoutAfterAuthKey) === "1" &&
          cartItems.length
        ) {
          browserLocalStorage.removeItem(checkoutAfterAuthKey);
          setAuthOpen(false);
          setCheckoutOpen(true);
        }
        if (browserLocalStorage.getItem(ordersAfterAuthKey) === "1") {
          browserLocalStorage.removeItem(ordersAfterAuthKey);
          setAuthOpen(false);
          setOrdersOpen(true);
        }
      },
      authJustVerified ? 1400 : 0,
    );
    return () => window.clearTimeout(timeout);
  }, [authUser, authJustVerified, cartItems.length]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    const syncAnnouncement = async () => {
      const remote = await fetchStoreSetting("announcement");
      if (!remote.error && remote.value !== null) {
        setAnnouncementText(remote.value);
        browserLocalStorage.setItem("fanzzy-announcement", remote.value);
        return;
      }
      const stored = browserLocalStorage.getItem("fanzzy-announcement");
      if (stored !== null) setAnnouncementText(stored);
    };
    const runSyncAnnouncement = () => {
      void syncAnnouncement().catch(() => undefined);
    };
    runSyncAnnouncement();
    window.addEventListener("storage", runSyncAnnouncement);
    window.addEventListener("fanzzy-announcement-updated", runSyncAnnouncement);
    return () => {
      window.removeEventListener("storage", runSyncAnnouncement);
      window.removeEventListener(
        "fanzzy-announcement-updated",
        runSyncAnnouncement,
      );
    };
  }, []);

  useEffect(() => {
    const syncMarketing = async () => {
      const remote = await fetchStoreSetting("marketingRecords");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-marketing-records");
      if (!stored) {
        setMarketingRecords([]);
        setActiveCampaign(null);
        return;
      }
      try {
        const parsed = JSON.parse(stored) as MarketingRecord[];
        const valid = Array.isArray(parsed)
          ? parsed.filter((record) => record?.name)
          : [];
        setMarketingRecords(valid);
        const active = valid.find(
          (record) => record?.status === "Active" && record?.name,
        );
        setActiveCampaign(active ?? null);
      } catch {
        setMarketingRecords([]);
        setActiveCampaign(null);
      }
    };
    const runSyncMarketing = () => {
      void syncMarketing().catch(() => undefined);
    };
    runSyncMarketing();
    window.addEventListener("storage", runSyncMarketing);
    window.addEventListener("fanzzy-marketing-updated", runSyncMarketing);
    return () => {
      window.removeEventListener("storage", runSyncMarketing);
      window.removeEventListener("fanzzy-marketing-updated", runSyncMarketing);
    };
  }, []);

  useEffect(() => {
    const syncPromotions = async () => {
      const remote = await fetchStoreSetting("promotionalOffers");
      const stored =
        remote.value || browserLocalStorage.getItem(promotionStorageKey);
      if (!stored) {
        setPromotionalOffers([]);
        return;
      }
      try {
        const parsed = JSON.parse(stored) as unknown[];
        setPromotionalOffers(
          parsed
            .map(normalizePromotionOffer)
            .filter((offer): offer is PromotionOffer =>
              Boolean(offer && isPromotionLive(offer)),
            ),
        );
      } catch {
        setPromotionalOffers([]);
      }
    };
    const runSyncPromotions = () => {
      void syncPromotions().catch(() => undefined);
    };
    runSyncPromotions();
    window.addEventListener("storage", runSyncPromotions);
    window.addEventListener("fanzzy-promotions-updated", runSyncPromotions);
    return () => {
      window.removeEventListener("storage", runSyncPromotions);
      window.removeEventListener(
        "fanzzy-promotions-updated",
        runSyncPromotions,
      );
    };
  }, []);

  useEffect(() => {
    const syncHeroSlides = async () => {
      const settings = await fetchHomepageSettings();
      const remoteSlides = settings.heroSlides;
      const storedSlides =
        remoteSlides.error ? browserLocalStorage.getItem("fanzzy-hero-slides") : remoteSlides.value;
      if (storedSlides) {
        try {
          const parsed = JSON.parse(storedSlides);
          const allowedSlides = Array.isArray(parsed)
            ? parsed
                .filter(
                  (value): value is string =>
                    typeof value === "string" &&
                    value.trim().length > 0 &&
                    !value.includes(blockedHeroImage),
                )
                .slice(0, 4)
            : [];
          if (!remoteSlides.error) browserLocalStorage.setItem("fanzzy-hero-slides", JSON.stringify(allowedSlides));
          if (allowedSlides.length || !remoteSlides.error) {
            setHeroSlides(allowedSlides);
            return;
          }
        } catch {
          browserLocalStorage.removeItem("fanzzy-hero-slides");
        }
      }
      const legacy = settings.heroImage;
      const storedLegacy =
        legacy.error ? browserLocalStorage.getItem("fanzzy-hero-image") : legacy.value;
      if (storedLegacy && !storedLegacy.includes(blockedHeroImage)) {
        if (!legacy.error) browserLocalStorage.setItem("fanzzy-hero-image", storedLegacy);
        setHeroSlides([storedLegacy]);
      } else if (!remoteSlides.error && !legacy.error) {
        browserLocalStorage.removeItem("fanzzy-hero-slides");
        browserLocalStorage.removeItem("fanzzy-hero-image");
        setHeroSlides([]);
      }
    };
    const runSyncHeroSlides = () => {
      void syncHeroSlides().catch(() => undefined);
    };
    runSyncHeroSlides();
    window.addEventListener("storage", runSyncHeroSlides);
    window.addEventListener("fanzzy-hero-updated", runSyncHeroSlides);
    window.addEventListener("fanzzy-hero-slides-updated", runSyncHeroSlides);
    return () => {
      window.removeEventListener("storage", runSyncHeroSlides);
      window.removeEventListener("fanzzy-hero-updated", runSyncHeroSlides);
      window.removeEventListener(
        "fanzzy-hero-slides-updated",
        runSyncHeroSlides,
      );
    };
  }, []);

  useEffect(() => {
    const syncStoreLogo = async () => {
      const remote = (await fetchHomepageSettings()).storeLogo;
      const saved = remote.error
        ? browserLocalStorage.getItem("fanzzy-store-logo")
        : remote.value;
      const nextLogo = saved?.trim() || defaultStoreLogo;
      setStoreLogo(nextLogo);
      if (!remote.error) {
        if (saved?.trim()) browserLocalStorage.setItem("fanzzy-store-logo", nextLogo);
        else browserLocalStorage.removeItem("fanzzy-store-logo");
      }
    };
    const runSyncStoreLogo = () => { void syncStoreLogo().catch(() => undefined); };
    runSyncStoreLogo();
    window.addEventListener("storage", runSyncStoreLogo);
    window.addEventListener("fanzzy-store-logo-updated", runSyncStoreLogo);
    return () => {
      window.removeEventListener("storage", runSyncStoreLogo);
      window.removeEventListener("fanzzy-store-logo-updated", runSyncStoreLogo);
    };
  }, []);

  useEffect(() => {
    if (!heroSlides.length) return;
    setHeroSlideIndex(0);
    const timer = window.setInterval(() => {
      setHeroSlideIndex((current) => (current + 1) % heroSlides.length);
    }, heroSlideDuration * 1000);
    return () => window.clearInterval(timer);
  }, [heroSlides, heroSlideDuration]);

  useEffect(() => {
    const syncHeroSlideDuration = async () => {
      const remote = (await fetchHomepageSettings()).heroSlideDuration;
      const stored =
        remote.value ||
        browserLocalStorage.getItem("fanzzy-hero-slide-duration");
      const parsed = Number(stored);
      if (Number.isFinite(parsed))
        setHeroSlideDuration(Math.min(30, Math.max(2, parsed)));
    };
    const runSyncHeroSlideDuration = () => {
      void syncHeroSlideDuration().catch(() => undefined);
    };
    runSyncHeroSlideDuration();
    window.addEventListener("storage", runSyncHeroSlideDuration);
    window.addEventListener(
      "fanzzy-hero-slides-updated",
      runSyncHeroSlideDuration,
    );
    return () => {
      window.removeEventListener("storage", runSyncHeroSlideDuration);
      window.removeEventListener(
        "fanzzy-hero-slides-updated",
        runSyncHeroSlideDuration,
      );
    };
  }, []);

  const announce = (message: string) => setToast(message);
  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
  }, []);
  const openSearch = () => {
    setSearchOpen(false);
    document.getElementById("shop")?.scrollIntoView({ behavior: "smooth" });
  };
  const closeSearch = () => {
    setSearch("");
    setSearchOpen(false);
  };
  const subscribeNewsletter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    const remote = await fetchStoreSetting("newsletterSubscribers");
    let subscribers: string[] = [];
    if (remote.value) {
      try {
        const parsed = JSON.parse(remote.value) as unknown;
        if (Array.isArray(parsed))
          subscribers = parsed.filter(
            (item): item is string => typeof item === "string",
          );
      } catch {
        subscribers = [];
      }
    }
    if (!subscribers.includes(normalizedEmail))
      subscribers.push(normalizedEmail);
    const saveError = await saveStoreSetting(
      "newsletterSubscribers",
      JSON.stringify(subscribers),
    );
    if (saveError) {
      setNewsletterMessage("Please try again in a moment.");
      return;
    }
    setEmail("");
    setSubscribed(true);
    setNewsletterMessage("You’re on the list. Welcome to Fanzzy.");
  };
  const toggleWishlist = (id: string) => {
    setWishlist((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
    announce(
      wishlist.includes(id) ? "Removed from wishlist" : "Saved to wishlist",
    );
  };
  const addToCart = (
    product: Product,
    variant: ProductVariant | null = null,
    size: string | null = null,
  ) => {
    if (!hasSellablePrice(product))
      return announce(`${product.name} cannot be purchased until its price is set`);
    if (
      getProductVariantType(product) === "normal" &&
      product.variants?.length &&
      !variant
    ) {
      openQuickProduct(product);
      return;
    }
    if (
      getProductVariantType(product) === "size" &&
      getProductSizes(product).length &&
      !size
    ) {
      openQuickProduct(product);
      return;
    }
    if (getSelectionStock(product, variant, size) <= 0)
      return announce(
        `${product.name}${size ? ` · Size ${size}` : ""}${variant?.name ? ` · ${variant.name}` : ""} is sold out`,
      );
    const cartKey = [
      product.id,
      variant ? variant.name || variant.image : "",
      size || "",
    ]
      .filter(Boolean)
      .join("::");
    setCart((current) => ({ ...current, [cartKey]: 1 }));
    setCartPreviewOpen(true);
    if (variant)
      setCartVariants((current) => ({ ...current, [cartKey]: variant }));
    if (size) setCartSizes((current) => ({ ...current, [cartKey]: size }));
    // Keep the customer on the collection after adding. The compact cart
    // summary below provides the next actions without opening the full drawer.
    if (quickProduct) {
      quickProductCloseRequested.current = true;
      setQuickProduct(null);
    }
  };
  const addPromotionToCart = (offer: PromotionOffer) => {
    if (!quickProduct) return;
    const paidSelection = makePromotionSelection(
      quickProduct,
      selectedVariant,
      selectedSize,
    );
    const paid = Array.from(
      { length: offer.type === "bundle" ? 0 : offer.buyQuantity },
      () => paidSelection,
    );
    const free = offer.type === "bundle" ? [] : selectedFreeSelections;
    const bundle = offer.type === "bundle" ? selectedBundleSelections : [];
    const error = validatePromotionSelection(
      offer,
      offer.type === "bundle" ? bundle : paid,
      free,
    );
    if (error) return announce(error);
    const chosen = offer.type === "bundle" ? bundle : [...paid, ...free];
    if (chosen.some((selection) => (selection.stock || 0) <= 0))
      return announce("One of the selected variants is out of stock");
    if (
      chosen.some((selection) => {
        const product = products.find(
          (item) =>
            item.id === selection.productId || item.sku === selection.sku,
        );
        return !product || !hasSellablePrice(product);
      })
    )
      return announce("One of the selected products has no selling price");
    const selectedQuantities = new Map<string, number>();
    chosen.forEach((selection) =>
      selectedQuantities.set(
        selectionKey(selection),
        (selectedQuantities.get(selectionKey(selection)) || 0) + 1,
      ),
    );
    if (
      Array.from(selectedQuantities.entries()).some(([key, quantity]) => {
        const selection = chosen.find((item) => selectionKey(item) === key);
        return Boolean(selection && quantity > (selection.stock || 0));
      })
    )
      return announce(
        "There is not enough stock for one of the selected variants or sizes",
      );
    const groupId = `${offer.id}-${Date.now()}`;
    const prices =
      offer.type === "bundle"
        ? allocateBundlePrices(bundle, offer.fixedBundlePrice)
        : paid.map(() => 0).concat(free.map(() => 0));
    const promotionLines: Array<{
      cartKey: string;
      variant: ProductVariant | null;
      size: string | null;
      line: PromotionCartLine;
    }> = [];
    const addLine = (
      selection: PromotionSelection,
      index: number,
      role: PromotionCartLine["role"],
      linePrice: number,
    ) => {
      const product =
        products.find(
          (item) =>
            item.id === selection.productId || item.sku === selection.sku,
        ) || quickProduct;
      const variant =
        product.variants?.find((item) => item.name === selection.variantName) ||
        null;
      const size = selection.size || null;
      const cartKey = `${product.id}::${variant?.name || ""}::${size || ""}::offer-${groupId}-${index}`;
      promotionLines.push({
        cartKey,
        variant,
        size,
        line: {
          groupId,
          offerId: offer.id,
          role,
          label: offerTypeLabel(offer),
          regularPrice: selection.price || product.price,
          linePrice,
        },
      });
    };
    if (offer.type === "bundle")
      bundle.forEach((selection, index) =>
        addLine(selection, index, "bundle", prices[index] || 0),
      );
    else {
      paid.forEach((selection, index) =>
        addLine(selection, index, "paid", selection.price || 0),
      );
      free.forEach((selection, index) =>
        addLine(selection, paid.length + index, "free", 0),
      );
    }
    setCart((current) => {
      const next = { ...current };
      promotionLines.forEach(({ cartKey }) => {
        next[cartKey] = 1;
      });
      return next;
    });
    setCartPreviewOpen(true);
    setCartVariants((current) => {
      const next = { ...current };
      promotionLines.forEach(({ cartKey, variant }) => {
        if (variant) next[cartKey] = variant;
      });
      return next;
    });
    setCartSizes((current) => {
      const next = { ...current };
      promotionLines.forEach(({ cartKey, size }) => {
        if (size) next[cartKey] = size;
      });
      return next;
    });
    setCartPromotionLines((current) => {
      const next = { ...current };
      promotionLines.forEach(({ cartKey, line }) => {
        next[cartKey] = line;
      });
      return next;
    });
    quickProductCloseRequested.current = true;
    setQuickProduct(null);
  };
  const updateQuantity = (cartKey: string, delta: number) => {
    const productId = cartKey.split("::", 1)[0];
    const product = catalogProducts.find((item) => item.id === productId);
    const variant = cartVariants[cartKey];
    const size = cartSizes[cartKey];
    if (delta > 0 && product && !hasSellablePrice(product))
      return announce(`${product.name} cannot be purchased until its price is set`);
    if (
      delta > 0 &&
      product &&
      getSelectionStock(product, variant, size) <= (cart[cartKey] ?? 0)
    )
      return announce(
        `${product.name}${size ? ` · Size ${size}` : ""} has no more stock available`,
      );
    setCart((current) => {
      const next = Math.max(0, (current[cartKey] ?? 0) + delta);
      const updated = { ...current };
      if (next === 0) delete updated[cartKey];
      else updated[cartKey] = next;
      return updated;
    });
    if ((cart[cartKey] ?? 0) + delta <= 0) {
      setCartVariants((current) => {
        const updated = { ...current };
        delete updated[cartKey];
        return updated;
      });
      setCartSizes((current) => {
        const updated = { ...current };
        delete updated[cartKey];
        return updated;
      });
      setCartPromotionLines((current) => {
        const updated = { ...current };
        delete updated[cartKey];
        return updated;
      });
    }
  };
  const removeFromCart = (cartKey: string) => {
    setCart((current) => {
      const updated = { ...current };
      delete updated[cartKey];
      return updated;
    });
    setCartVariants((current) => {
      const updated = { ...current };
      delete updated[cartKey];
      return updated;
    });
    setCartSizes((current) => {
      const updated = { ...current };
      delete updated[cartKey];
      return updated;
    });
    setCartPromotionLines((current) => {
      const updated = { ...current };
      delete updated[cartKey];
      return updated;
    });
    announce("Item removed from cart");
  };
  const closeAuth = useCallback(() => {
    browserLocalStorage.removeItem(checkoutAfterAuthKey);
    browserLocalStorage.removeItem(ordersAfterAuthKey);
    setAuthOpen(false);
    setAuthMessage("");
    setAuthOtp("");
    setOtpSent(false);
    setOtpCooldown(0);
    setOtpCaptcha(null);
    setOtpCaptchaAnswer("");
    setOtpCaptchaError("");
    setAuthJustVerified(false);
  }, []);
  const activeOverlayLayers = useMemo(
    () =>
      [
        mobileNavOpen && "mobileNav",
        searchOpen && "search",
        privacyOpen && "privacy",
        returnPolicyOpen && "returnPolicy",
        termsOpen && "terms",
        assistantOpen && "assistant",
        profileOpen && "profile",
        savedOpen && "saved",
        ordersOpen && "orders",
        customerTrackingOrder && "customerTracking",
        cancelConfirmationOrder && "cancelConfirmation",
        quickProduct && "quickProduct",
        cartOpen && "cart",
        authOpen && "auth",
        checkoutOpen && "checkout",
        orderConfirmation && "orderConfirmation",
        zoomedImage && "zoomedImage",
      ].filter((layer): layer is string => Boolean(layer)),
    [
      mobileNavOpen,
      searchOpen,
      privacyOpen,
      returnPolicyOpen,
      termsOpen,
      assistantOpen,
      profileOpen,
      savedOpen,
      ordersOpen,
      customerTrackingOrder,
      cancelConfirmationOrder,
      cartOpen,
      authOpen,
      checkoutOpen,
      orderConfirmation,
      quickProduct,
      zoomedImage,
    ],
  );
  const activeOverlayKey = activeOverlayLayers.join("|");
  const quickViewOpen = Boolean(quickProduct);
  const modalScrollLocked = quickViewOpen || checkoutOpen;

  useLayoutEffect(() => {
    if (!modalScrollLocked) return;
    const root = document.documentElement;
    const body = document.body;
    const position = { left: window.scrollX, top: window.scrollY };
    const previousOverflow = root.style.overflow;
    const previousBodyOverflow = body.style.overflow;
    const previousGutter = root.style.scrollbarGutter;
    const previousScrollBehavior = root.style.scrollBehavior;
    // Keep the listing still while the popup itself scrolls. Retaining the
    // scrollbar gutter also prevents the product grid changing width.
    root.style.scrollbarGutter = "stable";
    root.style.scrollBehavior = "auto";
    // Cancel any in-progress focus/anchor animation before freezing the page.
    window.scrollTo({ ...position, behavior: "instant" });
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      root.style.overflow = previousOverflow;
      body.style.overflow = previousBodyOverflow;
      root.style.scrollbarGutter = previousGutter;
      if (window.scrollX !== position.left || window.scrollY !== position.top) {
        window.scrollTo({ ...position, behavior: "instant" });
      }
      root.style.scrollBehavior = previousScrollBehavior;
    };
  }, [modalScrollLocked]);

  useEffect(() => {
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  useEffect(() => {
    const savedPageState = window.history.state?.fanzzyPage as
      Partial<StorefrontPageHistoryState> | undefined;
    const urlParams = new URLSearchParams(window.location.search);
    const restoringOverlay = Boolean(
      window.history.state?.fanzzyOverlay ||
      urlParams.get("fanzzy-overlay") ||
      urlParams.get("fanzzy-product"),
    );
    if (!savedPageState || !restoringOverlay) return;
    const restoredPageState: StorefrontPageHistoryState = {
      activeCategory: savedPageState.activeCategory || "All pieces",
      search:
        typeof savedPageState.search === "string" ? savedPageState.search : "",
      scrollY: Number.isFinite(Number(savedPageState.scrollY))
        ? Number(savedPageState.scrollY)
        : 0,
    };
    overlayPageState.current = restoredPageState;
    if (savedPageState.activeCategory)
      setActiveCategory(restoredPageState.activeCategory);
    if (typeof savedPageState.search === "string")
      setSearch(restoredPageState.search);
  }, []);

  useLayoutEffect(() => {
    const previousLayers = overlayHistoryStack.current;

    // Product data may arrive after the first client commit. Keep a direct
    // quick-view URL intact until the product can be restored into state.
    if (overlayRestoredFromUrl.current && activeOverlayLayers.length === 0)
      return;

    if (overlayRestoredFromUrl.current) {
      overlayRestoredFromUrl.current = false;
      // A quick-view URL can be restored directly (for example from a
      // refreshed tab or a shared link). Normalize it to two entries so Back
      // returns to this same listing page instead of leaving the storefront.
      const restoredPageHistoryState: StorefrontPageHistoryState = {
        activeCategory,
        search,
        scrollY: Math.round(window.scrollY),
      };
      overlayPageState.current = restoredPageHistoryState;
      const restoredScrollY = Math.round(window.scrollY);
      window.history.replaceState(
        {
          ...window.history.state,
          fanzzyPage: restoredPageHistoryState,
          fanzzyOverlayScrollY: restoredScrollY,
        },
        "",
        overlayHistoryUrl([], undefined),
      );
      for (let index = 0; index < activeOverlayLayers.length; index += 1) {
        window.history.pushState(
          {
            ...window.history.state,
            fanzzyOverlay: activeOverlayLayers[index],
            fanzzyPage: restoredPageHistoryState,
            fanzzyOverlayScrollY: restoredScrollY,
          },
          "",
          overlayHistoryUrl(
            activeOverlayLayers.slice(0, index + 1),
            quickProduct?.id,
          ),
        );
      }
      overlayScrollY.current = restoredScrollY;
      overlayHistoryStack.current = activeOverlayLayers;
      return;
    }

    // State was already reduced by the Back-button handler, so no replacement
    // history entry should be created during this render.
    if (overlayClosedFromBack.current) {
      overlayClosedFromBack.current = false;
      overlayHistoryStack.current = activeOverlayLayers;
      return;
    }

    const previousIsCurrentPrefix = previousLayers.every(
      (layer, index) => activeOverlayLayers[index] === layer,
    );
    const currentIsPreviousPrefix = activeOverlayLayers.every(
      (layer, index) => previousLayers[index] === layer,
    );

    if (
      activeOverlayLayers.length > previousLayers.length &&
      previousIsCurrentPrefix
    ) {
      // Opening a new layer (for example product popup, then photo zoom) gets
      // exactly one same-page history entry per layer.
      overlayLastBackUrl.current = null;
      const pageHistoryState: StorefrontPageHistoryState = {
        activeCategory,
        search,
        scrollY: Math.round(window.scrollY),
      };
      overlayPageState.current = pageHistoryState;
      window.history.replaceState(
        {
          ...window.history.state,
          fanzzyPage: pageHistoryState,
          __vinext_scrollX: window.scrollX,
          __vinext_scrollY: window.scrollY,
        },
        "",
        window.location.href,
      );
      if (previousLayers.length === 0) {
        overlayScrollY.current = Math.round(window.scrollY);
        window.history.replaceState(
          {
            ...window.history.state,
            fanzzyOverlayScrollY: Math.round(window.scrollY),
            fanzzyPage: pageHistoryState,
          },
          "",
          window.location.href,
        );
      }
      if (quickProduct)
        browserSessionStorage.setItem(
          "fanzzy-overlay-product",
          JSON.stringify(quickProduct),
        );
      for (
        let index = previousLayers.length;
        index < activeOverlayLayers.length;
        index += 1
      ) {
        window.history.pushState(
          {
            ...window.history.state,
            fanzzyOverlay: activeOverlayLayers[index],
          },
          "",
          overlayHistoryUrl(
            activeOverlayLayers.slice(0, index + 1),
            quickProduct?.id,
          ),
        );
      }
    } else if (
      activeOverlayLayers.length < previousLayers.length &&
      currentIsPreviousPrefix
    ) {
      if (
        previousLayers.includes("quickProduct") &&
        !activeOverlayLayers.includes("quickProduct")
      ) {
        // Closing a product box is a state change, not a page traversal.
        // A native history.go can restore #shop after the box has disappeared.
        // Replace the popup URL in place so there is no delayed navigation.
        overlayHistoryStack.current = activeOverlayLayers;
        window.history.replaceState(
          {
            ...window.history.state,
            fanzzyOverlay: activeOverlayLayers.at(-1),
            fanzzyPage: overlayPageState.current,
            __vinext_scrollX: window.scrollX,
            __vinext_scrollY: overlayScrollY.current ?? window.scrollY,
          },
          "",
          overlayHistoryUrl(activeOverlayLayers),
        );
        if (!activeOverlayLayers.length) overlayScrollY.current = null;
        return;
      }
      // An on-screen close button is a UI state change, not browser Back.
      // Traversing history here can restore the homepage entry (and its hero
      // position) instead of the point in the listing where the drawer opened.
      // Normalize the current entry in place so the recorded list position is
      // retained while the overlay URL is removed.
      const pageHistoryState = overlayPageState.current ?? {
        activeCategory,
        search,
        scrollY: Math.round(window.scrollY),
      };
      const savedScrollY =
        overlayScrollY.current ?? pageHistoryState.scrollY ?? window.scrollY;
      overlayHistoryStack.current = activeOverlayLayers;
      window.history.replaceState(
        {
          ...window.history.state,
          fanzzyOverlay: activeOverlayLayers.at(-1),
          fanzzyPage: pageHistoryState,
          fanzzyOverlayScrollY: savedScrollY,
          __vinext_scrollX: window.scrollX,
          __vinext_scrollY: savedScrollY,
        },
        "",
        overlayHistoryUrl(activeOverlayLayers, quickProduct?.id),
      );
      restoreOverlayScrollPosition(savedScrollY);
      if (activeOverlayLayers.length === 0) {
        overlayScrollY.current = null;
      }
      return;
    } else if (
      activeOverlayKey !== previousLayers.join("|") &&
      activeOverlayLayers.length
    ) {
      // Replacing one drawer with another (cart -> login, profile -> orders)
      // reuses the current entry instead of adding a misleading extra Back step.
      const pageHistoryState: StorefrontPageHistoryState = {
        activeCategory,
        search,
        scrollY: Math.round(window.scrollY),
      };
      overlayPageState.current = pageHistoryState;
      window.history.replaceState(
        {
          ...window.history.state,
          fanzzyOverlay: activeOverlayLayers.at(-1),
          fanzzyPage: pageHistoryState,
          fanzzyOverlayScrollY: Math.round(window.scrollY),
        },
        "",
        overlayHistoryUrl(activeOverlayLayers, quickProduct?.id),
      );
    }

    overlayHistoryStack.current = activeOverlayLayers;
  }, [activeCategory, activeOverlayKey, activeOverlayLayers, search]);

  useEffect(() => {
    // Keep the current listing snapshot up to date without adding a history
    // entry. This also records a live search query while the search drawer is
    // open, before a product view replaces that drawer in the same entry.
    const pageHistoryState: StorefrontPageHistoryState = {
      activeCategory,
      search,
      scrollY: Math.round(window.scrollY),
    };
    overlayPageState.current = pageHistoryState;
    window.history.replaceState(
      { ...window.history.state, fanzzyPage: pageHistoryState },
      "",
      window.location.href,
    );
  }, [activeCategory, search]);

  useEffect(() => {
    const listingPath = window.location.pathname;
    const closeOverlayFromBack = (event: PopStateEvent) => {
      // These history entries only represent our popup layers. Allowing the
      // page router to process them starts an RSC navigation and restores the
      // URL's #shop anchor, losing the customer's position further down the
      // product list. Real route navigation must still reach the router.
      if (window.location.pathname !== listingPath) return;
      if (
        overlayHistoryCleanup.current ||
        (activeOverlayLayers.length > 0 && event.state?.fanzzyPage)
      ) {
        event.stopImmediatePropagation();
      }
      if (overlayHistoryCleanup.current) {
        overlayHistoryCleanup.current = false;
        return;
      }
      if (overlayClosedFromBack.current) return;
      const backUrl = window.location.href;
      if (overlayLastBackUrl.current === backUrl) return;
      overlayLastBackUrl.current = backUrl;

      const topLayer = activeOverlayLayers.at(-1);
      if (!topLayer) return;

      const pageHistoryState = overlayPageState.current;
      overlayClosedFromBack.current = true;
      overlayHistoryStack.current = activeOverlayLayers.slice(0, -1);

      if (pageHistoryState?.activeCategory)
        setActiveCategory(pageHistoryState.activeCategory);
      if (typeof pageHistoryState?.search === "string")
        setSearch(pageHistoryState.search);

      switch (topLayer) {
        case "zoomedImage":
          setZoomedImage(null);
          break;
        case "quickProduct":
          closeQuickProduct();
          break;
        case "orderConfirmation":
          setOrderConfirmation(null);
          break;
        case "checkout":
          setCheckoutOpen(false);
          break;
        case "auth":
          closeAuth();
          break;
        case "cart":
          setCartOpen(false);
          break;
        case "customerTracking":
          setCustomerTrackingOrder(null);
          break;
        case "cancelConfirmation":
          if (!cancellingOrderId) setCancelConfirmationOrder(null);
          break;
        case "orders":
          setOrdersOpen(false);
          break;
        case "saved":
          setSavedOpen(false);
          break;
        case "profile":
          setProfileOpen(false);
          break;
        case "assistant":
          setAssistantOpen(false);
          break;
        case "search":
          setSearchOpen(false);
          break;
        case "terms":
          setTermsOpen(false);
          break;
        case "returnPolicy":
          setReturnPolicyOpen(false);
          break;
        case "privacy":
          setPrivacyOpen(false);
          break;
        case "mobileNav":
          setMobileNavOpen(false);
          break;
      }
    };

    // Capture runs before router listeners, even if they registered first.
    window.addEventListener("popstate", closeOverlayFromBack, true);
    return () =>
      window.removeEventListener("popstate", closeOverlayFromBack, true);
  }, [
    activeOverlayKey,
    activeOverlayLayers,
    cancellingOrderId,
    closeAuth,
    closeQuickProduct,
  ]);
  const signOut = async () => {
    await customerAuthRequest("sign-out", { method: "POST" });
    clearCustomerAuthTokens();
    setAuthUser(null);
    setProfileOpen(false);
    announce("Signed out successfully");
  };
  const changeOtpCaptcha = async () => {
    const phone = formatCustomerSmsPhone(authPhone, authCountry);
    if (!phone || !otpCaptcha) return;
    setAuthLoading(true);
    setAuthMessage("");
    setOtpCaptchaError("");
    try {
      const response = await customerAuthRequest("send-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, captchaToken: otpCaptcha.token, refreshCaptcha: true }),
      });
      const result = await response.json() as {
        error?: string;
        captchaRequired?: boolean;
        captcha?: { token?: string; image?: string; expiresAt?: number };
      };
      if (!response.ok) {
        setAuthMessage(result.error || "Could not change the security check. Please try again.");
        return;
      }
      if (!result.captchaRequired) {
        setOtpCaptcha(null);
      } else if (result.captcha?.token && result.captcha.image?.startsWith("data:image/svg+xml;base64,")
        && typeof result.captcha.expiresAt === "number" && Number.isFinite(result.captcha.expiresAt)) {
        setOtpCaptcha({ token: result.captcha.token, image: result.captcha.image, expiresAt: result.captcha.expiresAt, verified: false });
        setAuthMessage("Please enter and verify the CAPTCHA to resend the OTP.");
      } else {
        setAuthMessage("Could not change the security check. Please try again.");
        return;
      }
      setOtpCaptchaAnswer("");
    } catch {
      setAuthMessage("Could not change the security check. Check your connection and try again.");
    } finally {
      setAuthLoading(false);
    }
  };
  const verifyOtpCaptcha = async () => {
    const phone = formatCustomerSmsPhone(authPhone, authCountry);
    if (!phone || !otpCaptcha || !otpCaptchaAnswer.trim()) return;
    const captchaToken = otpCaptcha.token;
    setAuthLoading(true);
    setAuthMessage("");
    setOtpCaptchaError("");
    try {
      const response = await customerAuthRequest("send-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, captchaToken, captchaAnswer: otpCaptchaAnswer, verifyCaptcha: true }),
      });
      const result = await response.json() as {
        error?: string;
        captchaRequired?: boolean;
        captchaVerified?: boolean;
        captcha?: { token?: string; image?: string; expiresAt?: number };
      };
      if (response.ok && result.captchaVerified) {
        setOtpCaptcha((current) => current?.token === captchaToken ? { ...current, verified: true } : current);
        setOtpCaptchaAnswer("");
        setAuthMessage("CAPTCHA verified. You can now resend the OTP.");
      } else if (response.ok && result.captchaRequired === false) {
        setOtpCaptcha(null);
        setOtpCaptchaAnswer("");
        setAuthMessage("You can now resend the OTP.");
      } else {
        const next = result.captcha;
        if (next?.token && next.image?.startsWith("data:image/svg+xml;base64,")
          && typeof next.expiresAt === "number" && Number.isFinite(next.expiresAt)) {
          setOtpCaptcha({ token: next.token, image: next.image, expiresAt: next.expiresAt, verified: false });
          setOtpCaptchaAnswer("");
        }
        setOtpCaptchaError(result.error || "Could not verify CAPTCHA. Please try again.");
      }
    } catch {
      setOtpCaptchaError("Could not verify CAPTCHA. Check your connection and try again.");
    } finally {
      setAuthLoading(false);
    }
  };
  const sendOtp = async () => {
    const phone = formatCustomerSmsPhone(authPhone, authCountry);
    if (!phone) {
      setAuthMessage("Enter a valid mobile number for the selected country.");
      return;
    }
    if (otpCooldown > 0) {
      setAuthMessage(
        `Please wait ${otpCooldown} seconds before requesting another OTP.`,
      );
      return;
    }
    if (otpCaptcha && !otpCaptcha.verified) {
      setAuthMessage("Please enter and verify the CAPTCHA to resend the OTP.");
      return;
    }
    setAuthLoading(true);
    setAuthMessage("");
    try {
      const response = await customerAuthRequest("send-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          phone,
          ...(otpCaptcha
            ? { captchaToken: otpCaptcha.token }
            : {}),
        }),
      });
      const responseText = await response.text();
      let result: {
        error?: string;
        pendingToken?: string;
        channel?: string;
        testCode?: string;
        captchaRequired?: boolean;
        captcha?: { token?: string; image?: string; expiresAt?: number };
      } = {};
      if (responseText) {
        try {
          result = JSON.parse(responseText) as typeof result;
        } catch {
          // Static hosts can return an HTML/empty error page instead of JSON.
        }
      }
      if (response.ok || result.captchaRequired) {
        const challenge = result.captcha;
        setOtpCaptcha(
          result.captchaRequired && challenge?.token && challenge.image?.startsWith("data:image/svg+xml;base64,")
            && typeof challenge.expiresAt === "number" && Number.isFinite(challenge.expiresAt)
            ? { token: challenge.token, image: challenge.image, expiresAt: challenge.expiresAt, verified: false }
            : null,
        );
        setOtpCaptchaAnswer("");
        setOtpCaptchaError("");
      }
      if (!response.ok) {
        setAuthMessage(
          result.error ||
            (response.status === 404 || response.status === 405
              ? "SMS login is unavailable on this deployment. Please try again later."
              : response.status >= 500
                ? "The SMS OTP service is temporarily unavailable. Please try again in a moment."
                : "We could not send the SMS OTP."),
        );
        return;
      }
      setOtpSent(true);
      saveCustomerAuthTokens(result);
      setOtpCooldown(45);
      setAuthMessage(
        result.channel === "local-test" && result.testCode
          ? `Local test code: ${result.testCode}. No SMS is sent in this preview.`
          : "OTP sent successfully by SMS",
      );
    } catch {
      setAuthMessage(
        "Could not connect to the SMS OTP service. Check your connection and try again.",
      );
    } finally {
      setAuthLoading(false);
    }
  };
  const verifyOtp = async () => {
    const token = authOtp.trim();
    if (!token) {
      setAuthMessage("Enter the 6-digit verification code from SMS.");
      return;
    }
    setAuthLoading(true);
    setAuthMessage("");
    try {
      const response = await customerAuthRequest("verify-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: token }),
      });
      const result = (await response.json()) as {
        error?: string;
        user?: CustomerAuthUser;
        sessionToken?: string;
      };
      if (!response.ok || !result.user) {
        setAuthMessage(
          result.error ||
            (response.status === 410 ? "OTP expired" : "Invalid OTP"),
        );
        return;
      }
      saveCustomerAuthTokens(result);
      clearPendingCustomerAuthToken();
      saveCustomerAuthUser(result.user);
      setAuthUser(result.user);
      setCheckoutForm((current) => ({
        ...current,
        phone: current.phone || result.user!.phone,
      }));
      setAuthOtp("");
      setOtpSent(false);
      setOtpCooldown(0);
      setOtpCaptcha(null);
      setOtpCaptchaAnswer("");
      setOtpCaptchaError("");
      setAuthJustVerified(true);
      setAuthMessage("Verification successful");
    } catch {
      setAuthMessage("Please try again");
    } finally {
      setAuthLoading(false);
    }
  };
  const openCheckout = async () => {
    if (!cartItems.length) return announce("Add a piece to your cart first");
    if (cartHasProductsWithoutPrice)
      return announce("Remove products with no selling price before checkout");
    if (cartStockIssues.length)
      return announce(
        cartHasSoldOutItems
          ? "Remove sold out items before checkout"
          : "Reduce item quantities before checkout",
      );
    if (!authUser) {
      browserLocalStorage.setItem(checkoutAfterAuthKey, "1");
      setCartOpen(false);
      setQuickProduct(null);
      setAuthMessage("");
      setAuthOpen(true);
      return;
    }
    setCheckoutErrors({});
    setCartOpen(false);
    setQuickProduct(null);
    setCheckoutOpen(true);
  };
  useEffect(() => {
    const action = cartActionFromUrl.current;
    if (!action || !cartReadyOwner || !cartItems.length) return;
    cartActionFromUrl.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("fanzzy-cart-action");
    window.history.replaceState(window.history.state, "", url.href);
    if (action === "buy") void openCheckout();
    else setCartOpen(true);
  }, [cartItems.length, cartReadyOwner]);
  const clearCheckoutError = (field: keyof CheckoutErrors) => {
    setCheckoutErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const openOrders = () => {
    if (authUser) {
      setOrdersOpen(true);
      return;
    }
    browserLocalStorage.setItem(ordersAfterAuthKey, "1");
    setAuthMessage("Sign in with a one-time SMS code to view your orders.");
    setAuthOpen(true);
  };
  const applyCoupon = async () => {
    const code = normalizeCouponCode(couponInput);
    if (!code) return announce("Enter a coupon code");
    let couponOffers = onlineSalesPromotions;
    try {
      const response = await customerApiFetch(`/offers?coupon=${encodeURIComponent(code)}`, { cache: "no-store", credentials: "include" });
      const result = await response.json() as { promotions?: unknown };
      if (response.ok && Array.isArray(result.promotions)) { couponOffers = parseSalesPromotions(JSON.stringify(result.promotions)); setOnlineSalesPromotions(couponOffers); }
    } catch { /* Existing agent coupons remain available if the refresh fails. */ }
    const salesCoupon = evaluateSalesPromotions(couponOffers.filter((promotion) => promotion.type === "coupon"), onlinePromotionLines, { ...onlineCustomerContext, now: websitePromotionClock(onlineOfferTime), couponCode: code });
    setSalesCouponCode("");
    setValidatedCheckoutCouponCode("");
    setAppliedCoupon(null);
    const findCoupon = (source: MarketingRecord[]) =>
      source.find(
        (record) =>
          String(record.kind || "").toLowerCase() === "coupon" &&
          String(record.status || "").toLowerCase() === "active" &&
          normalizeCouponCode(record.code) === code,
      );
    let coupon = findCoupon([...agentCoupons, ...marketingRecords]);
    if (!coupon) {
      const remote = await fetchStoreSetting("agents");
      const freshAgentCoupons = parseAgentCoupons(
        remote.value || browserLocalStorage.getItem("fanzzy-agents"),
      );
      if (freshAgentCoupons.length) {
        setAgentCoupons(freshAgentCoupons);
        coupon = findCoupon([...freshAgentCoupons, ...marketingRecords]);
      }
    }
    if (salesCoupon.promotion && !cartItems.some((item) => item.promotion)) { setAppliedCoupon(coupon || null); setSalesCouponCode(code); setValidatedCheckoutCouponCode(code); setCouponInput(code); return announce(`${code} applied`); }
    if (!coupon) {
      return announce("That coupon is not active or does not exist");
    }
    if (!getCouponDiscount(coupon, subtotal))
      return announce("This coupon has no valid discount");
    setAppliedCoupon(coupon);
    setValidatedCheckoutCouponCode(code);
    setCouponInput(code);
    announce(`${code} applied`);
  };
  const decrementLocalInventory = (
    items: NonNullable<CustomerOrder["items"]>,
  ) => {
    const normalizeInventoryKey = (value?: string) =>
      String(value || "")
        .trim()
        .replace(/[^a-z0-9]/gi, "")
        .toLowerCase();
    let changed = false;
    const next = catalogProducts.map((product) => {
      const matchingItems = items.filter((item) => {
        const itemId = normalizeInventoryKey(item.productId);
        return (
          itemId &&
          (itemId === normalizeInventoryKey(product.id) ||
            itemId === normalizeInventoryKey(product.sku))
        );
      });
      if (!matchingItems.length) return product;

      const updated: Product = {
        ...product,
        variants: product.variants?.map((variant) => ({ ...variant })),
        sizeStock: { ...(product.sizeStock || {}) },
      };
      matchingItems.forEach((item) => {
        const quantity = Math.max(0, Math.floor(Number(item.quantity) || 0));
        if (!quantity) return;
        const normalizedSize = normalizeInventoryKey(item.size);
        const normalizedVariant = normalizeInventoryKey(item.variantName);
        if (normalizedSize) {
          const sizeKey =
            Object.keys(updated.sizeStock || {}).find(
              (key) => normalizeInventoryKey(key) === normalizedSize,
            ) || item.size!;
          const sizeVariantIndex =
            updated.variants?.findIndex(
              (variant) =>
                normalizeInventoryKey(variant.size || variant.name) ===
                normalizedSize,
            ) ?? -1;
          const sizeVariant =
            sizeVariantIndex >= 0
              ? updated.variants?.[sizeVariantIndex]
              : undefined;
          const currentSizeStock =
            updated.sizeStock?.[sizeKey] ?? sizeVariant?.stock ?? updated.stock;
          updated.sizeStock = {
            ...(updated.sizeStock || {}),
            [sizeKey]: Math.max(
              0,
              Math.floor(Number(currentSizeStock) - quantity),
            ),
          };
          if (sizeVariantIndex >= 0 && updated.variants) {
            updated.variants[sizeVariantIndex] = {
              ...updated.variants[sizeVariantIndex],
              stock: Math.max(
                0,
                Math.floor(
                  Number(
                    updated.variants[sizeVariantIndex].stock ??
                      currentSizeStock,
                  ) - quantity,
                ),
              ),
            };
          }
          changed = true;
          return;
        }
        if (normalizedVariant && updated.variants?.length) {
          const variantIndex = updated.variants.findIndex(
            (variant, index) =>
              normalizeInventoryKey(variant.name || `Option ${index + 1}`) ===
              normalizedVariant,
          );
          if (variantIndex >= 0) {
            const variant = updated.variants[variantIndex];
            updated.variants[variantIndex] = {
              ...variant,
              stock: Math.max(
                0,
                Math.floor(Number(variant.stock ?? updated.stock) - quantity),
              ),
            };
            changed = true;
            return;
          }
        }
        updated.stock = Math.max(
          0,
          Math.floor(Number(updated.stock) - quantity),
        );
        changed = true;
      });
      return updated;
    });
    if (!changed) return false;
    setProducts(next);
    writeOptionalBrowserCache(dataCacheKey("fanzzy-products"), next);
    const variantCache = Object.fromEntries(
      next
        .filter((product) => product.variants?.length)
        .flatMap((product) => [
          [product.sku, product.variants],
          [product.id, product.variants],
        ]),
    );
    writeOptionalBrowserCache(dataCacheKey("fanzzy-product-variants"), variantCache);
    window.dispatchEvent(new Event("fanzzy-products-updated"));
    return true;
  };
  const decrementLocalInventoryOnce = (order: CustomerOrder) => {
    const adjustmentId = order.razorpayPaymentId || order.id;
    if (!adjustmentId) return;
    const storageKey = `fanzzy-local-inventory-adjustments:${authUser?.id || "guest"}`;
    const sessionKey = `${storageKey}:${adjustmentId}`;
    if (localInventoryAdjustments.current.has(sessionKey)) return;
    let adjustedIds: string[] = [];
    try {
      const parsed = JSON.parse(
        browserLocalStorage.getItem(storageKey) || "[]",
      ) as unknown;
      if (Array.isArray(parsed))
        adjustedIds = parsed.filter(
          (value): value is string => typeof value === "string",
        );
    } catch {
      adjustedIds = [];
    }
    if (
      adjustedIds.includes(adjustmentId) ||
      !decrementLocalInventory(order.items || [])
    )
      return;
    localInventoryAdjustments.current.add(sessionKey);
    writeOptionalBrowserCache(
      storageKey,
      [...adjustedIds, adjustmentId].slice(-250),
    );
  };
  const refundRequestForOrder = (orderId: string) =>
    refundRequests.find(
      (request) =>
        request.orderId === orderId && request.userId === authUser?.id,
    );
  const saveReturnTracking = async (request: RefundRequest) => {
    if (!authUser || request.userId !== authUser.id || request.status !== "Approved" || !request.returnJourney) return;
    setRefundSubmittingId(request.orderId);
    try {
      const draft = returnTrackingDrafts[request.id];
      if (!draft) throw new Error("Enter your courier and tracking details.");
      const remote = await fetchStoreSetting("refundRequests");
      if (remote.error) throw new Error("Return request could not be loaded.");
      const current = JSON.parse(remote.value || "[]") as RefundRequest[];
      const saved = current.find((item) => item.id === request.id && item.userId === authUser.id && item.orderId === request.orderId);
      if (!saved?.returnJourney || saved.status !== "Approved") throw new Error("This return is no longer awaiting courier details.");
      const journey = recordReturnDispatch(saved.returnJourney, draft.courierName, draft.trackingNumber, draft.dispatchedOn);
      const order = orders.find((item) => item.id === request.orderId);
      let payoutDestination: { maskedDestination: string } | null = null;
      if (order?.paymentMethod === "cod") {
        const payout = returnPayoutDrafts[request.id];
        if (!payout) throw new Error("Choose where to receive your COD refund.");
        const response = await customerApiFetch("/returns/cod-payout-details", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestId: request.id, ...payout }),
        });
        if (!response.ok) {
          const result = await response.json() as { error?: string };
          throw new Error(result.error || "Payout details could not be saved.");
        }
        payoutDestination = await response.json() as { maskedDestination: string };
      }
      const next = current.map((item) => item.id === request.id ? { ...item, returnJourney: journey } : item);
      const error = await saveStoreSetting("refundRequests", JSON.stringify(next));
      if (error) throw new Error("Tracking details could not be saved.");
      setRefundRequests(next);
      if (payoutDestination && authUser) setReturnPayoutStatuses((current) => ({ ...current,
        [`${authUser.id}:${request.id}`]: { maskedDestination: payoutDestination.maskedDestination, status: "Awaiting payout" } }));
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      if (order?.paymentMethod === "cod") setReturnPayoutDrafts((current) => {
        const nextDrafts = { ...current }; delete nextDrafts[request.id]; return nextDrafts;
      });
      announce(`Tracking submitted for ${journey.returnId}`);
    } catch (error) {
      announce(error instanceof Error ? error.message : "Tracking details could not be submitted.");
    } finally {
      setRefundSubmittingId(null);
    }
  };
  const saveReturnPayoutDestination = async (request: RefundRequest) => {
    if (!authUser || request.userId !== authUser.id) return;
    setRefundSubmittingId(request.orderId);
    try {
      const payout = returnPayoutDrafts[request.id];
      if (!payout) throw new Error("Choose where to receive your COD refund.");
      const response = await customerApiFetch("/returns/cod-payout-details", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: request.id, ...payout }),
      });
      const result = await response.json() as { maskedDestination?: string; error?: string };
      if (!response.ok || !result.maskedDestination) throw new Error(result.error || "Payout details could not be saved.");
      setReturnPayoutStatuses((current) => ({ ...current,
        [`${authUser.id}:${request.id}`]: { maskedDestination: result.maskedDestination!, status: "Awaiting payout" } }));
      setReturnPayoutDrafts((current) => { const next = { ...current }; delete next[request.id]; return next; });
      announce("Refund destination saved for this return.");
    } catch (error) {
      announce(error instanceof Error ? error.message : "Payout details could not be saved.");
    } finally {
      setRefundSubmittingId(null);
    }
  };
  const codPayoutFields = (requestId: string) => {
    const draft = returnPayoutDrafts[requestId];
    const update = (patch: Partial<NonNullable<typeof draft>>) => setReturnPayoutDrafts((current) => ({
      ...current, [requestId]: { ...(current[requestId] ?? { method: "UPI", upiId: "", holderName: "", accountNumber: "", ifsc: "" }), ...patch },
    }));
    return <>
      <p>Where should we send your COD refund after the returned item passes inspection?</p>
      <label>Refund destination<select value={draft?.method || "UPI"} onChange={(event) => update({ method: event.target.value as "UPI" | "Bank" })}><option value="UPI">UPI ID</option><option value="Bank">Bank account</option></select></label>
      {(draft?.method || "UPI") === "UPI"
        ? <label>UPI ID<input required autoComplete="off" maxLength={165} placeholder="name@bank" value={draft?.upiId || ""} onChange={(event) => update({ upiId: event.target.value })} /></label>
        : <>
            <label>Account holder name<input required autoComplete="off" maxLength={80} value={draft?.holderName || ""} onChange={(event) => update({ holderName: event.target.value })} /></label>
            <label>Account number<input required autoComplete="off" inputMode="numeric" maxLength={24} value={draft?.accountNumber || ""} onChange={(event) => update({ accountNumber: event.target.value })} /></label>
            <label>IFSC<input required autoComplete="off" maxLength={11} value={draft?.ifsc || ""} onChange={(event) => update({ ifsc: event.target.value })} /></label>
          </>}
      <small>These details are saved privately for the refund. They will not appear in your public return record.</small>
    </>;
  };
  const requestRefund = async (
    order: CustomerOrder,
    requestedItems: RequestedReturnItem[] = [],
    requestType: ReturnRequestKind = "Return",
  ) => {
    if (!authUser || order.status !== "Delivered")
      return announce(`${requestType} requests are available after delivery.`);
    const eligibility = getOnlineReturnEligibility(order);
    if (!eligibility.eligible) return announce(eligibility.message);
    const returnChoices = onlineRefundChoices(order);
    const selectedItemIds = new Set<string>();
    const validRequestedItems: RequestedReturnItem[] = [];
    for (const requestedItem of requestedItems) {
      const choice = returnChoices.find(
        (candidate) => candidate.id === requestedItem.orderItemId,
      );
      const quantity = Math.floor(Number(requestedItem.quantity));
      if (
        !choice ||
        selectedItemIds.has(choice.id) ||
        !Number.isFinite(quantity) ||
        quantity < 1 ||
        quantity > choice.quantity
      )
        continue;
      selectedItemIds.add(choice.id);
      validRequestedItems.push({ orderItemId: choice.id, quantity });
    }
    if (returnChoices.length > 1 && !validRequestedItems.length) {
      return announce(`Select one or more items to ${requestType === "Exchange" ? "exchange" : "return"}.`);
    }
    if (requestType === "Exchange") {
      if (validRequestedItems.length !== 1) {
        return announce("Select one product line at a time for an exchange.");
      }
      if (!exchangeReason) return announce("Select the reason for your exchange.");
      const selectedChoice = returnChoices.find((choice) => choice.id === validRequestedItems[0]?.orderItemId);
      const replacementOptions = selectedChoice ? getExchangeReplacementOptions(selectedChoice) : [];
      const sizeIssue = exchangeReason === "Size too small" || exchangeReason === "Size too large";
      const requestedReplacementOptions = sizeIssue
        ? replacementOptions.filter((option) => Boolean(option.size.trim()))
        : [];
      if (requestedReplacementOptions.length && !requestedReplacementOptions.some((option) => option.key === exchangeReplacement?.key)) {
        return announce("Select an available replacement size.");
      }
      if ((exchangeReason === "Wrong product received" || exchangeReason === "Damaged product") && !exchangeEvidenceFiles.length) {
        return announce("Upload at least one image so our team can review this exchange.");
      }
    }
    const existing = refundRequestForOrder(order.id);
    if (existing)
      return announce(
        existing.status === "Requested"
          ? `${existing.requestType} request already sent`
          : `${existing.requestType} request: ${existing.status}`,
      );
    setRefundSubmittingId(order.id);
    try {
      let exchangeDetails: ExchangeRequestDetails | undefined;
      if (requestType === "Exchange" && exchangeReason) {
        const evidenceImages: string[] = [];
        for (const file of exchangeEvidenceFiles) {
          const upload = await uploadStoreImage(file, "exchange-requests");
          if (upload.error || !upload.url) {
            throw new Error(`Could not upload ${file.name}. Please try again.`);
          }
          evidenceImages.push(upload.url);
        }
        const selectedChoice = returnChoices.find((choice) => choice.id === validRequestedItems[0]?.orderItemId);
        const replacementOptions = selectedChoice ? getExchangeReplacementOptions(selectedChoice) : [];
        const sizeIssue = exchangeReason === "Size too small" || exchangeReason === "Size too large";
        const requestedReplacementOptions = sizeIssue
          ? replacementOptions.filter((option) => Boolean(option.size.trim()))
          : [];
        const selectedReplacement = requestedReplacementOptions.find((option) => option.key === exchangeReplacement?.key);
        exchangeDetails = {
          reason: exchangeReason,
          replacement: selectedReplacement,
          evidenceImages: evidenceImages.length ? evidenceImages : undefined,
        };
      }
      const remote = await fetchStoreSetting("refundRequests");
      let allRequests: RefundRequest[] = [];
      try {
        const parsed = JSON.parse(
          (remote.error
            ? browserLocalStorage.getItem("fanzzy-refund-requests")
            : remote.value) || "[]",
        ) as unknown;
        if (Array.isArray(parsed))
          allRequests = parsed.filter((request): request is RefundRequest =>
            Boolean(
              request &&
              typeof request === "object" &&
              typeof (request as RefundRequest).orderId === "string" &&
              typeof (request as RefundRequest).userId === "string",
            ),
          );
      } catch {
        allRequests = [];
      }
      if (
        allRequests.some(
          (request) =>
            request.orderId === order.id && request.userId === authUser.id,
        )
      ) {
        setRefundRequests(allRequests);
        announce("Refund request already sent");
        return;
      }
      const token =
        globalThis.crypto
          ?.randomUUID?.()
          .replace(/-/g, "")
          .slice(-8)
          .toUpperCase() || Date.now().toString(36).toUpperCase();
      const nextRequest: RefundRequest = {
        id: `#RF-${token}`,
        orderId: order.id,
        userId: authUser.id,
        customerName: order.customerName,
        phone: order.phone || authUser.phone,
        amount: order.total,
        status: "Requested",
        requestType,
        reason: exchangeDetails
          ? `${exchangeDetails.reason}${exchangeDetails.reasonNote ? ` · ${exchangeDetails.reasonNote}` : ""}`
          : "Customer requested a return",
        createdAt: new Date().toISOString(),
        requestedItemIds: validRequestedItems.map((item) => item.orderItemId),
        requestedItems: validRequestedItems,
        exchangeDetails,
      };
      const nextRequests = [
        nextRequest,
        ...allRequests.filter((request) => request.id !== nextRequest.id),
      ];
      const saveError = await saveStoreSetting(
        "refundRequests",
        JSON.stringify(nextRequests),
      );
      if (saveError)
        throw new Error("Refund request could not be sent. Please try again.");
      browserLocalStorage.setItem(
        "fanzzy-refund-requests",
        JSON.stringify(nextRequests),
      );
      setRefundRequests(nextRequests);
      setReturnSelectionOrder(null);
      if (requestType === "Return") setSubmittedReturnRequest(nextRequest);
      setReturnRequestType("Return");
      setReturnItemQuantities({});
      resetExchangeRequestDetails();
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("fanzzy-refund-requests");
        channel.postMessage({ type: "updated", requests: nextRequests });
        channel.close();
      }
      announce(`${requestType} request sent for ${order.id}`);
    } catch (error) {
      announce(
        error instanceof Error
          ? error.message
          : `${requestType} request could not be sent. Please try again.`,
      );
    } finally {
      setRefundSubmittingId(null);
    }
  };
  const openReturnRequest = (order: CustomerOrder, requestType: ReturnRequestKind) => {
    const eligibility = getOnlineReturnEligibility(order);
    if (!eligibility.eligible) return announce(eligibility.message);
    setReturnItemQuantities({});
    setReturnRequestType(requestType);
    resetExchangeRequestDetails();
    setReturnSelectionOrder(order);
  };
  const returnSelectionChoices = returnSelectionOrder
    ? onlineRefundChoices(returnSelectionOrder)
    : [];
  const closeCancellationConfirmation = () => {
    if (cancellingOrderId) return;
    setCancelConfirmationOrder(null);
    setCancellationReason("");
    setCancellationDescription("");
    setCancellationItemIndexes([]);
  };
  const openCancellationConfirmation = (order: CustomerOrder) => {
    setCancellationReason("");
    setCancellationDescription("");
    setCancellationItemIndexes([]);
    setCancelConfirmationOrder(order);
  };
  const cancelCustomerOrder = async (order: CustomerOrder) => {
    if (!authUser) return announce("Sign in to cancel an order.");
    const eligibility = getCustomerCancellationEligibility(order);
    if (!eligibility.eligible) return announce(eligibility.message);
    if (!isCustomerCancellationReason(cancellationReason))
      return announce("Please select a cancellation reason.");
    const description = cancellationDescription.trim().replace(/\s+/g, " ");
    if (cancellationReason === "Other" && !description)
      return announce("Please describe why you want to cancel this order.");
    if (!cancellationItemIndexes.length)
      return announce("Select one or more items to cancel.");

    setCancellingOrderId(order.id);
    try {
      const response = await customerApiFetch("/orders/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          cancellationReason,
          cancellationDescription: description,
          itemIndexes: cancellationItemIndexes,
        }),
      });
      const body = (await response.json()) as {
        error?: string;
        order?: CustomerOrder;
      };
      if (!response.ok || !body.order)
        throw new Error(body.error || "Could not cancel the order.");

      const cancelledOrder = body.order;
      setOrders((current) =>
        current.map((candidate) =>
          candidate.id === cancelledOrder.id ? cancelledOrder : candidate,
        ),
      );
      setOrderConfirmation((current) =>
        current?.id === cancelledOrder.id ? cancelledOrder : current,
      );
      setCustomerTrackingOrder((current) =>
        current?.id === cancelledOrder.id ? null : current,
      );
      closeCancellationConfirmation();
      window.dispatchEvent(new Event("fanzzy-orders-updated"));
      window.dispatchEvent(new Event("fanzzy-products-updated"));
      announce(
        cancelledOrder.refundStatus === "Pending"
          ? `${cancelledOrder.id} cancelled. Your refund is being processed.`
          : `${cancelledOrder.id} cancelled successfully.`,
      );
    } catch (error) {
      announce(
        error instanceof Error ? error.message : "Could not cancel the order.",
      );
    } finally {
      setCancellingOrderId(null);
    }
  };
  const cancellableCancellationItems = (cancelConfirmationOrder?.items || [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.cancelled);
  const selectedCancellationItems = cancellableCancellationItems.filter(
    ({ index }) => cancellationItemIndexes.includes(index),
  );
  const cancellationSelectionIsFull =
    cancellableCancellationItems.length > 0 &&
    selectedCancellationItems.length === cancellableCancellationItems.length;
  const cancellationSelectionAmount = selectedCancellationItems.reduce(
    (total, { item }) =>
      total +
      (Number(String(item.price || "").replace(/[^0-9.-]/g, "")) || 0) *
        Math.max(0, Number(item.quantity) || 0),
    0,
  );
  const cancellationSelectionAmountLabel = `₹${cancellationSelectionAmount.toLocaleString(
    "en-IN",
    {
      minimumFractionDigits: cancellationSelectionAmount % 1 ? 2 : 0,
      maximumFractionDigits: 2,
    },
  )}`;
  const persistConfirmedOrder = async (newOrder: CustomerOrder) => {
    if (!authUser) {
      setIsPaying(false);
      setCheckoutOpen(false);
      setAuthMessage(
        "Sign in with a one-time SMS code before placing an order.",
      );
      setAuthOpen(true);
      return;
    }
    const remote = await fetchCustomerOrders<CustomerOrder>();
    const canonical = remote.data?.find(
      (order) =>
        order.id === newOrder.id &&
        belongsToCustomer(order, authUser) &&
        isPaidOrder(order),
    );
    if (remote.error || !canonical)
      throw new Error(
        "Order confirmation is still awaiting server verification.",
      );
    newOrder = canonical;
    const nextOrders = remote.data || [];
    const userOrders = nextOrders.filter(
      (order) => belongsToCustomer(order, authUser) && isPaidOrder(order),
    );
    window.dispatchEvent(new Event("fanzzy-orders-updated"));
    setOrders(userOrders);
    setOrderConfirmation(newOrder);
    setCart({});
    setCartVariants({});
    setCartPromotionLines({});
    setCheckoutOpen(false);
    setFulfillmentMethod("delivery");
    setSelectedPickupHubId("");
    setCheckoutForm({
      name: "",
      phone: "",
      email: "",
      address: "",
      pincode: "",
      landmark: "",
    });
    setCouponInput("");
    setAppliedCoupon(null);
    setSalesCouponCode("");
    setValidatedCheckoutCouponCode("");
    setIsPaying(false);
    if (newOrder.inventoryAdjusted === true)
      decrementLocalInventoryOnce(newOrder);
    window.dispatchEvent(new Event("fanzzy-products-updated"));
    announce(`${newOrder.id} placed successfully`);
  };
  const persistPendingOrder = async (newOrder: CustomerOrder) => {
    if (!authUser) throw new Error("Sign in before placing an order");
    if (newOrder.inventoryReserved || newOrder.razorpayOrderId) return;
    await savePendingCustomerOrder(newOrder);
  };
  const submitCheckout = async () => {
    if (isPaying) return;
    if (!onlineOffersReady) return announce("Offers are still loading. Please try again shortly.");
    if (!authUser) {
      setCheckoutOpen(false);
      setAuthMessage(
        "Sign in with a one-time SMS code before placing an order.",
      );
      setAuthOpen(true);
      return;
    }
    if (cartStockIssues.length)
      return announce(
        cartHasSoldOutItems
          ? "Remove sold out items before checkout"
          : "Reduce item quantities before checkout",
      );
    if (!paymentSettings.online && !paymentSettings.cod)
      return announce(
        "No payment method is currently available. Please try again shortly.",
      );
    if (paymentMethod === "online" && !paymentSettings.online)
      return announce(
        "Online payment is currently unavailable. Choose COD instead.",
      );
    if (paymentMethod === "cod" && !paymentSettings.cod)
      return announce(
        "COD is currently unavailable. Choose online payment instead.",
      );
    const name = checkoutForm.name.trim();
    const digits = checkoutForm.phone.replace(/\D/g, "");
    const email = checkoutForm.email.trim();
    const pincode = checkoutForm.pincode.replace(/\D/g, "");
    const validationErrors: CheckoutErrors = {};
    if (!name)
      validationErrors.name = "Enter the customer name for this order.";
    if (!email)
      validationErrors.email = "Enter an email address for this order.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      validationErrors.email = "Enter a valid email address.";
    if (digits.length < 10)
      validationErrors.phone =
        "Enter a valid WhatsApp number with at least 10 digits.";
    if (fulfillmentMethod === "pickup" && !selectedPickupHub)
      validationErrors.pickupHub =
        "Select the hub where you will collect this order.";
    if (fulfillmentMethod === "delivery" && !checkoutForm.address.trim())
      validationErrors.address = "Enter the complete delivery address.";
    if (fulfillmentMethod === "delivery" && pincode.length !== 6)
      validationErrors.pincode = "Enter a valid 6-digit delivery pincode.";
    if (fulfillmentMethod === "delivery" && !checkoutForm.landmark.trim())
      validationErrors.landmark = "Enter a nearby landmark for delivery.";
    const firstValidationError =
      validationErrors.name ||
      validationErrors.email ||
      validationErrors.phone ||
      validationErrors.pickupHub ||
      validationErrors.address ||
      validationErrors.pincode ||
      validationErrors.landmark;
    if (firstValidationError) {
      setCheckoutErrors(validationErrors);
      requestAnimationFrame(() => {
        if (validationErrors.name) checkoutNameRef.current?.focus();
        else if (validationErrors.email) checkoutEmailRef.current?.focus();
        else if (validationErrors.phone) checkoutPhoneRef.current?.focus();
        else if (validationErrors.pickupHub)
          checkoutPickupHubRef.current?.focus();
        else if (validationErrors.address) checkoutAddressRef.current?.focus();
        else checkoutPincodeRef.current?.focus();
      });
      announce(firstValidationError);
      return;
    }
    setCheckoutErrors({});
    const orderAddress =
      fulfillmentMethod === "pickup" && selectedPickupHub
        ? `Pickup from ${selectedPickupHub.name} · ${selectedPickupHub.place}`
        : `${checkoutForm.address.trim()}, Landmark: ${checkoutForm.landmark.trim()}, ${pincode}`;

    if (!globalThis.crypto?.randomUUID) {
      announce("Secure checkout is unavailable in this browser.");
      return;
    }
    const orderToken = globalThis.crypto
      .randomUUID()
      .replace(/-/g, "")
      .toUpperCase();
    const orderId = `#FZ-${orderToken}`;
    // Prefer the synchronously stored, validated value. This prevents an
    // Agent coupon from disappearing if Apply and Place order occur in the
    // same React update cycle.
    const persistedCouponCode = normalizeCouponCode(
      checkoutCouponCodeRef.current || appliedCheckoutCouponCode,
    );
    const pendingOrder: CustomerOrder = {
      id: orderId,
      userId: authUser.id,
      userPhone: authUser.phone,
      date: new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
      status: "Processing",
      total: formatINR(orderTotal),
      customerName: name,
      phone: checkoutForm.phone.trim(),
      email: checkoutForm.email.trim(),
      address: orderAddress,
      fulfillmentMethod,
      ...(fulfillmentMethod === "pickup" && selectedPickupHub
        ? {
            pickupHubId: selectedPickupHub.id,
            pickupHubName: selectedPickupHub.name,
            pickupHubPlace: selectedPickupHub.place,
          }
        : {}),
      paymentStatus: "pending",
      ...(persistedCouponCode ? { coupon: persistedCouponCode } : {}),
      couponDiscount,
      promotionDiscount: bogoDiscount,
      shippingTotal: deliveryTotal,
      paymentMethod,
      codCharge: codTotal,
      items: cartItems.map((product) => ({
        productId: product.sku || product.id,
        productName: product.name,
        name: `${product.billName || product.name}${product.variant?.name ? ` · ${product.variant.name}` : ""}${product.size ? ` · Size ${product.size}` : ""}`,
        quantity: product.quantity,
        price: formatINR(getCartLinePrice(product)),
        regularPrice: getCustomerPrice(product),
        image: product.image,
        variantName: product.variant?.name,
        variantImage: product.variant?.image,
        size: product.size || undefined,
        hsnCode: product.hsnCode || undefined,
        supplierName: product.supplierName || undefined,
        vendorId: product.vendorId || null,
        vendorName: product.vendorName || "Vestano",
        vendorSlug: product.vendorSlug,
        promotion: product.promotion || undefined,
      })),
    };

    setIsPaying(true);
    let stockReserved = false;
    let reservedPendingOrder = pendingOrder;
    const releaseCheckoutStock = async () => {
      if (!stockReserved) return;
      // Flip the local guard first so a dismiss callback and a verification
      // failure cannot release the same reservation twice.
      stockReserved = false;
      try {
        await customerAuthorizedFetch(razorpayApiUrl("release-stock"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fanzzyOrderId: orderId }),
        });
      } catch {
        // The server-side payment sync also releases abandoned reservations
        // after their timeout, so a temporary network error is recoverable.
      }
    };
    try {
      // Save before opening Razorpay so a completed payment can always be matched
      // in Admin Orders, even if the customer's browser closes during the callback.
      await persistPendingOrder(pendingOrder);
      const reservationResponse = await customerAuthorizedFetch(
        razorpayApiUrl("reserve-stock"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fanzzyOrderId: orderId }),
        },
      );
      const reservation = await readRazorpayResponse<{
        reserved?: boolean;
        reservedAt?: string;
        error?: string;
      }>(reservationResponse);
      if (!reservationResponse.ok || !reservation.reserved) {
        throw new Error(
          reservation.error ||
            "This product is no longer available in the requested quantity",
        );
      }
      stockReserved = true;
      reservedPendingOrder = {
        ...pendingOrder,
        inventoryReserved: true,
        inventoryReservedAt: reservation.reservedAt || new Date().toISOString(),
        inventoryReleased: false,
        inventoryAdjusted: false,
      };
      await persistPendingOrder(reservedPendingOrder);
      if (paymentMethod === "cod") {
        const codResponse = await customerApiFetch("/orders/confirm-cod", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fanzzyOrderId: orderId }),
        });
        const confirmation = await readRazorpayResponse<{
          confirmed?: boolean;
          order?: Partial<CustomerOrder>;
          error?: string;
        }>(codResponse);
        if (!codResponse.ok || !confirmation.confirmed)
          throw new Error(
            confirmation.error || "COD order confirmation failed",
          );
        stockReserved = false;
        const codOrder: CustomerOrder = {
          ...reservedPendingOrder,
          ...(confirmation.order || {}),
          paymentMethod: "cod",
          paymentStatus: "cod_pending",
          inventoryAdjusted: confirmation.order?.inventoryAdjusted === true,
        };
        await persistConfirmedOrder(codOrder);
        return;
      }
      const orderResponse = await customerAuthorizedFetch(
        razorpayApiUrl("order"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Math.round(orderTotal * 100),
            receipt: orderId.replace("#", ""),
            fanzzyOrderId: orderId,
          }),
        },
      );
      const razorpayOrder = await readRazorpayResponse<{
        id?: string;
        amount?: number;
        currency?: string;
        keyId?: string;
        error?: string;
      }>(orderResponse);
      if (!orderResponse.ok || !razorpayOrder.id || !razorpayOrder.keyId)
        throw new Error(
          razorpayOrder.error || "Razorpay order creation failed",
        );
      reservedPendingOrder = {
        ...reservedPendingOrder,
        razorpayOrderId: razorpayOrder.id,
      };
      await persistPendingOrder(reservedPendingOrder);
      const Razorpay = await loadRazorpayCheckout();
      // Razorpay expects a complete international-format contact value when
      // it pre-fills Checkout. Its documented Test Mode contact keeps the
      // local simulation independent of a customer's real mobile number.
      const razorpayContact = razorpayOrder.keyId.startsWith("rzp_test_")
        ? "+919000090000"
        : checkoutForm.phone.trim().startsWith("+")
          ? checkoutForm.phone.trim()
          : `+91${checkoutForm.phone.replace(/\D/g, "").slice(-10)}`;
      const checkout = new Razorpay({
        key: razorpayOrder.keyId,
        amount: razorpayOrder.amount || Math.round(orderTotal * 100),
        currency: razorpayOrder.currency || "INR",
        name: "Fanzzy",
        description: `Fanzzy order ${orderId}`,
        order_id: razorpayOrder.id,
        prefill: {
          name,
          contact: razorpayContact,
          ...(checkoutForm.email.trim()
            ? { email: checkoutForm.email.trim() }
            : {}),
        },
        notes: { address: orderAddress, fanzzy_order_id: orderId },
        theme: { color: "#4b1c2b" },
        handler: (payment) => {
          void (async () => {
            try {
              const verifyResponse = await customerAuthorizedFetch(
                razorpayApiUrl("verify"),
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    razorpayOrderId: payment.razorpay_order_id,
                    razorpayPaymentId: payment.razorpay_payment_id,
                    razorpaySignature: payment.razorpay_signature,
                  }),
                },
              );
              const verification = await readRazorpayResponse<{
                verified?: boolean;
                error?: string;
                inventoryAdjusted?: boolean;
              }>(verifyResponse);
              if (!verifyResponse.ok || !verification.verified)
                throw new Error(
                  verification.error || "Payment verification failed",
                );
              const paidOrder = {
                ...reservedPendingOrder,
                paymentStatus: "paid" as const,
                razorpayOrderId: payment.razorpay_order_id,
                razorpayPaymentId: payment.razorpay_payment_id,
                inventoryAdjusted: verification.inventoryAdjusted === true,
              };
              // The verify endpoint has now made the reservation permanent for
              // this paid order. Never release it after this point.
              stockReserved = false;
              await persistConfirmedOrder(paidOrder);
            } catch (error) {
              await releaseCheckoutStock();
              setIsPaying(false);
              announce(
                error instanceof Error
                  ? error.message
                  : "Payment could not be verified",
              );
            }
          })();
        },
        modal: {
          ondismiss: () => {
            void releaseCheckoutStock();
            setIsPaying(false);
          },
        },
      });
      checkout.open();
    } catch (error) {
      await releaseCheckoutStock();
      setIsPaying(false);
      announce(
        error instanceof Error
          ? error.message
          : "Online payment could not start",
      );
    }
  };
  const getOrderedItemSelection = (
    item: NonNullable<CustomerOrder["items"]>[number],
  ) => ({
    size: item.size || item.name.match(/(?:^| · )Size (.+)$/i)?.[1] || "",
    variant:
      item.variantName ||
      (item.name.includes(" · ")
        ? item.name
            .split(" · ")
            .slice(1)
            .filter((part) => !/^Size /i.test(part))
            .join(" · ")
        : ""),
  });
  const getOrderedProduct = (
    item: NonNullable<CustomerOrder["items"]>[number],
  ) => {
    const orderedName = (item.productName || item.name.split(" · ")[0])
      .trim()
      .toLowerCase();
    return products.find(
      (candidate) =>
        matchesProductKey(candidate, item.productId) ||
        candidate.name.trim().toLowerCase() === orderedName ||
        candidate.billName?.trim().toLowerCase() === orderedName,
    );
  };
  const getExchangeReplacementOptions = (
    choice: ReturnType<typeof onlineRefundChoices>[number],
  ): ExchangeReplacement[] => {
    const product = products.find((candidate) =>
      matchesProductKey(candidate, choice.productId) ||
      candidate.name.trim().toLowerCase() === choice.productName.trim().toLowerCase(),
    );
    if (!product) return [];
    const originalVariant = choice.variantName.trim().toLowerCase();
    const originalSize = choice.size.trim().toLowerCase();
    const isOriginalSelection = (variantName: string, size: string) =>
      variantName.trim().toLowerCase() === originalVariant &&
      size.trim().toLowerCase() === originalSize;
    if (product.variants?.length) {
      return product.variants.flatMap((variant, index) => {
        const variantName = (variant.name || `Option ${index + 1}`).trim();
        const size = (variant.size || "").trim();
        const stock = Math.max(0, Number(variant.stock ?? product.sizeStock?.[size] ?? product.stock) || 0);
        if (stock < 1 || isOriginalSelection(variantName, size)) return [];
        return [{
          key: `${product.id}::${variantName}::${size}`,
          productId: product.id,
          productName: product.name,
          variantName,
          size,
          image: variant.image || product.image,
          stock,
        }];
      });
    }
    return (product.sizes || []).flatMap((size) => {
      const normalizedSize = size.trim();
      const stock = Math.max(0, Number(product.sizeStock?.[normalizedSize] ?? product.stock) || 0);
      if (!normalizedSize || stock < 1 || isOriginalSelection("", normalizedSize)) return [];
      return [{
        key: `${product.id}::::${normalizedSize}`,
        productId: product.id,
        productName: product.name,
        variantName: "",
        size: normalizedSize,
        image: product.image,
        stock,
      }];
    });
  };
  const resetExchangeRequestDetails = () => {
    setExchangeReason("");
    setExchangeReplacement(null);
    setExchangeEvidenceFiles([]);
    setExchangeEvidenceError("");
  };
  const selectExchangeEvidence = (files: FileList | null) => {
    const candidates = Array.from(files || []);
    const validImages = candidates.filter(
      (file) => file.type.startsWith("image/") && file.size <= 4 * 1024 * 1024,
    ).slice(0, 3);
    if (validImages.length !== candidates.length) {
      setExchangeEvidenceError("Use up to 3 images in JPG, PNG, or WebP format, each no larger than 4 MB.");
    } else {
      setExchangeEvidenceError("");
    }
    setExchangeEvidenceFiles(validImages);
  };
  const selectedExchangeChoice = returnRequestType === "Exchange"
    ? returnSelectionChoices.find((choice) => Object.prototype.hasOwnProperty.call(returnItemQuantities, choice.id))
    : undefined;
  const exchangeReplacementOptions = selectedExchangeChoice
    ? getExchangeReplacementOptions(selectedExchangeChoice)
    : [];
  const exchangeSizeIssue = exchangeReason === "Size too small" || exchangeReason === "Size too large";
  const exchangeRequestedReplacementOptions = exchangeSizeIssue
    ? exchangeReplacementOptions.filter((option) => Boolean(option.size.trim()))
    : [];
  const exchangeEvidenceRequired = exchangeReason === "Wrong product received" || exchangeReason === "Damaged product";
  const exchangeDetailsReady = returnRequestType !== "Exchange" || (
    Boolean(exchangeReason) &&
    (!exchangeRequestedReplacementOptions.length || Boolean(exchangeReplacement)) &&
    (!exchangeEvidenceRequired || exchangeEvidenceFiles.length > 0)
  );
  const returnSubmitWarning = (() => {
    if (refundSubmittingId === returnSelectionOrder?.id) return "";
    if (!Object.keys(returnItemQuantities).length) {
      return `Select at least one item to ${returnRequestType === "Exchange" ? "exchange" : "return"}.`;
    }
    if (returnRequestType !== "Exchange") return "";
    if (!exchangeReason) return "Choose an exchange reason to continue.";
    if (exchangeSizeIssue && exchangeRequestedReplacementOptions.length && !exchangeReplacement) {
      return "Choose a preferred replacement size to continue.";
    }
    if (exchangeEvidenceRequired && !exchangeEvidenceFiles.length) {
      return "Upload at least one image so our team can review this exchange.";
    }
    return "";
  })();
  const openOrderedProduct = (
    item: NonNullable<CustomerOrder["items"]>[number],
  ) => {
    const product = getOrderedProduct(item);
    if (!product) {
      announce("This product is no longer available in the collection.");
      return;
    }
    const { variant, size } = getOrderedItemSelection(item);
    const orderedVariant = size
      ? product.variants?.find(
          (candidate) =>
            String(candidate.size || candidate.name)
              .trim()
              .replace(/^size\s+/i, "")
              .toLowerCase() ===
            size
              .trim()
              .replace(/^size\s+/i, "")
              .toLowerCase(),
        )
      : variant
        ? product.variants?.find(
            (candidate, index) =>
              (candidate.name || `Option ${index + 1}`).trim().toLowerCase() ===
              variant.trim().toLowerCase(),
          )
        : undefined;
    openQuickProduct(product, {
      variantName: variant || undefined,
      size: size || undefined,
      image:
        item.variantImage ||
        orderedVariant?.image ||
        item.image ||
        product.image,
    });
  };

  const visibleOrders = useMemo(() => {
    if (!authUser) return [];
    return orders
      .filter((order) => isCustomerOrder(order, authUser))
      .map((order) =>
        /^manifested$/i.test(String(order.delhiveryLiveStatus || "").trim())
          ? {
              ...order,
              delhiveryLiveStatus: customerShipmentStatus(
                order.delhiveryLiveStatus,
              ),
            }
          : order,
      );
  }, [authUser, orders]);
  const assistantReply = (message: string) => {
    const query = message.toLowerCase();
    const money = (value: number) => formatINR(value);
    const productSummary = (items: Product[]) =>
      items
        .slice(0, 3)
        .map(
          (product) => `${product.name} (${money(getCustomerPrice(product))})`,
        )
        .join(", ");
    if (/hello|hi|hey|help/.test(query))
      return "I can help with almost anything in the store: latest arrivals, product suggestions, budgets, gifts, stock, a new order, order tracking, shipping, returns, payments, and jewellery care. Ask me anything.";
    if (/latest|new arrival|newest|recent|just in|arrived/.test(query)) {
      const latest = [...products].reverse().slice(0, 3);
      return latest.length
        ? `Our latest arrivals are ${productSummary(latest)}. Ask me about any one of them or tell me your budget.`
        : "There are no new arrivals loaded yet. Please check back after Admin adds the next pieces.";
    }
    if (
      /new order|place an order|buy|purchase|checkout|how do i order/.test(
        query,
      )
    )
      return cartCount
        ? `You have ${cartCount} piece${cartCount === 1 ? "" : "s"} in your cart. Open Cart, choose Proceed to buy, add your details, and place the order.`
        : "To place a new order, open Shop, choose a piece, tap + to add it to your cart, then use Proceed to buy at checkout.";
    if (/order|track|delivery|status/.test(query)) {
      if (!orders.length)
        return "I don’t see an order on this device yet. Place an order first, then open My orders to track it with your WhatsApp number.";
      const latest = orders[0];
      return `Your latest order ${latest.id} is currently ${latest.status}. The total is ${latest.total}. Open My orders for the full history.`;
    }
    if (/price|cost|budget|under|below|less than/.test(query)) {
      const budget = query.match(
        /(?:under|below|less than|within|budget)\s*(?:₹|rs\.?\s*)?([\d,]+)/,
      )?.[1];
      if (budget) {
        const amount = Number(budget.replace(/,/g, ""));
        const matches = products.filter(
          (product) => getCustomerPrice(product) <= amount,
        );
        return matches.length
          ? `Within ${money(amount)}, I found ${productSummary(matches)}.`
          : `I couldn’t find a piece under ${money(amount)} yet. Try increasing your budget or ask for our lowest-priced pieces.`;
      }
      return `Our pieces currently range from ${money(Math.min(...products.map((product) => getCustomerPrice(product))))} to ${money(Math.max(...products.map((product) => getCustomerPrice(product))))}. Tell me a maximum budget and I’ll filter them.`;
    }
    if (/stock|available|availability|in stock/.test(query)) {
      const available = products.filter((product) => product.price >= 0);
      return available.length
        ? `These pieces are currently listed in the catalog: ${productSummary(available)}. Ask me for a specific product and I’ll check its listing.`
        : "The catalog is updating. Please check again in a moment.";
    }
    if (/ship|deliver/.test(query))
      return "We offer complimentary shipping above ₹999. Your order updates are shared using the WhatsApp number entered at checkout.";
    if (/return|exchange/.test(query))
      return "Request a return within 7 days of delivery for eligible unworn pieces. After approval, dispatch the parcel within 7 days. Keep the packaging and tracking receipt safe.";
    if (/care|clean|maintain/.test(query))
      return "Keep jewellery away from perfume, water, and sprays. Store each piece separately in a soft pouch and gently wipe it after wear.";
    if (/gift|present|birthday|anniversary/.test(query))
      return "For gifting, I’d start with a versatile pair of earrings or a delicate necklace. Tell me the recipient’s style or your budget and I’ll narrow it down.";
    if (/offer|discount|coupon|promo|sale/.test(query))
      return "Look for the current offer banner on the storefront. You can copy an active coupon code there before checkout.";
    if (/payment|cod|cash|online|razorpay/.test(query))
      return "At checkout, enter your name, WhatsApp number, email address, and delivery address. Available payment options are shown when the order is placed.";
    if (/category|collection|what do you sell|jewellery|jewelry/.test(query))
      return "Fanzzy has earrings, necklaces, bracelets, and rings. Ask for a category or open View all categories to browse the full edit.";
    const category = ["earrings", "necklaces", "bracelets", "rings"].find(
      (item) => query.includes(item),
    );
    if (category) {
      const matches = products
        .filter((product) => product.category.toLowerCase().includes(category))
        .slice(0, 3);
      if (matches.length)
        return `Here are a few ${category} to explore: ${matches.map((product) => `${product.name} (${formatINR(getCustomerPrice(product))})`).join(", ")}.`;
    }
    const matches = products
      .filter((product) =>
        `${product.name} ${product.category}`.toLowerCase().includes(query),
      )
      .slice(0, 3);
    if (matches.length)
      return `I found ${matches.map((product) => `${product.name} (${formatINR(getCustomerPrice(product))})`).join(", ")}. Open the collection to take a closer look.`;
    return "I’m here to help with products, latest arrivals, budgets, gifts, new orders, order status, shipping, payments, returns, offers, and jewellery care. Try asking: ‘What’s new?’, ‘Show me rings under ₹1500’, or ‘How do I place a new order?’";
  };
  const assistantProducts = (message: string) => {
    const query = message.toLowerCase();
    if (
      /order|track|delivery|status|ship|return|exchange|care|clean|payment|cod|razorpay/.test(
        query,
      )
    )
      return [];
    if (/latest|new arrival|newest|recent|just in|arrived/.test(query))
      return [...products].reverse().slice(0, 3);
    const budget = query.match(
      /(?:under|below|less than|within|budget)\s*(?:₹|rs\.?\s*)?([\d,]+)/,
    )?.[1];
    if (budget)
      return products
        .filter(
          (product) =>
            getCustomerPrice(product) <= Number(budget.replace(/,/g, "")),
        )
        .slice(0, 3);
    const category = ["earrings", "necklaces", "bracelets", "rings"].find(
      (item) => query.includes(item),
    );
    if (category)
      return products
        .filter((product) => product.category.toLowerCase().includes(category))
        .slice(0, 3);
    if (/gift|present|birthday|anniversary/.test(query))
      return products
        .filter(
          (product) => product.tag === "Bestseller" || product.tag === "New in",
        )
        .slice(0, 3);
    return products
      .filter((product) =>
        `${product.name} ${product.category}`.toLowerCase().includes(query),
      )
      .slice(0, 3);
  };
  const sendAssistantMessage = (value = assistantInput) => {
    const message = value.trim();
    if (!message) return;
    const matches = assistantProducts(message);
    setAssistantMessages((current) => [
      ...current,
      { role: "user", text: message },
      {
        role: "assistant",
        text: assistantReply(message),
        productIds: matches.map((product) => product.id),
      },
    ]);
    setAssistantInput("");
  };
  const quickOffers = quickProduct ? offersForProduct(quickProduct) : [];
  const activeQuickOffer =
    selectedPromotion &&
    quickOffers.some((offer) => offer.id === selectedPromotion.id)
      ? selectedPromotion
      : quickOffers[0] || null;
  const quickFreeChoices =
    activeQuickOffer && quickProduct
      ? getProductVariantType(quickProduct) === "normal" &&
        quickProduct.variants?.length
        ? quickProduct.variants.map((variant) =>
            makePromotionSelection(quickProduct, variant, null),
          )
        : getProductVariantType(quickProduct) === "size" &&
            getProductSizes(quickProduct).length
          ? getProductSizes(quickProduct).map((size) =>
              makePromotionSelection(quickProduct, null, size),
            )
          : [makePromotionSelection(quickProduct, null, null)]
      : [];
  const quickBundleChoices =
    activeQuickOffer?.type === "bundle"
      ? products.flatMap((product) =>
          getProductVariantType(product) === "normal" &&
          product.variants?.length
            ? product.variants.map((variant) =>
                makePromotionSelection(product, variant, null),
              )
            : [makePromotionSelection(product)],
        )
      : [];
  const isSelectionEligible = (
    offer: PromotionOffer,
    selection: PromotionSelection,
    bucket: "paid" | "free",
  ) => {
    const scope = bucket === "paid" ? offer.eligiblePaid : offer.eligibleFree;
    if (!scope.length) return true;
    return scope.some(
      (item) =>
        item.productId === selection.productId &&
        (selectionKey(item) === selectionKey(selection) ||
          (!item.variantName && !item.size)),
    );
  };
  const categoryGroups = (["normal", "luxury"] as CatalogCategorySection[]).map(
    (section) => ({
      section,
      categories: storefrontCategories
        .filter((category) => category.section === section)
        .slice(0, 2),
    }),
  );
  const getCategoryPieceCount = (category: StorefrontCategory) =>
    products.length
      ? products.filter((product) =>
          matchesCatalogCategory(
            product.category,
            category.name,
            category.section,
            categories,
          ),
        ).length
      : Number.parseInt(category.count, 10) || 0;

  return (
    <main
      className={`site-shell${activeCategorySection === "luxury" ? " luxury-filter-active" : ""}`}
      id="top"
    >
      <div className="announcement">
        <div className="announcement-promo">
          <strong>{announcementText}</strong>
          <button onClick={() => announce("Explore the collection below")}>
            Explore now&nbsp; ↗
          </button>
        </div>
        <span className="announcement-powered">
          Driven by Excellence. Powered by Vestano Retail
        </span>
      </div>

      <header className="site-header">
        <a
          href="#top"
          className="wordmark"
          aria-label="fanZZy home"
          onClick={(event) => scrollToPageAnchor(event, "top")}
        >
          <img
            {...storefrontImageProps(storeLogo, "110px")}
            decoding="async"
            alt="fanZZy"
            className="brand-logo"
            onError={() => setStoreLogo(defaultStoreLogo)}
          />
          <span className="navbar-brand-name">fanZZy</span>
        </a>
        <nav className="desktop-nav" aria-label="Main navigation">
          <a
            href="#shop"
            onClick={(event) => scrollToPageAnchor(event, "shop")}
          >
            Shop
          </a>
          <a
            href="#categories"
            onClick={(event) => scrollToPageAnchor(event, "categories")}
          >
            Collections
          </a>
          <a
            href="#story"
            onClick={(event) => scrollToPageAnchor(event, "story")}
          >
            The journal
          </a>
          <a href={`${siteBasePath}/track-order`}>Track order</a>
          <a
            href="#footer"
            onClick={(event) => scrollToPageAnchor(event, "footer")}
          >
            About
          </a>
        </nav>
        <div className="header-actions">
          <label className="navbar-search">
            <span aria-hidden="true">⌕</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search jewellery"
              onFocus={openSearch}
              aria-label="Search jewellery"
            />
            {search && (
              <button
                className="navbar-search-clear"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </label>
          <button
            className="header-action-with-icon saved-header-action"
            onClick={() => setSavedOpen(true)}
            aria-label="View saved pieces"
          >
            <svg
              className="header-action-icon"
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
            >
              <path d="M8 13.25S2.75 10.15 2.75 6.55A2.55 2.55 0 0 1 8 5.8a2.55 2.55 0 0 1 5.25.75C13.25 10.15 8 13.25 8 13.25Z" />
            </svg>
            <span className="action-label">Saved</span>
            {wishlist.length > 0 && <b>{wishlist.length}</b>}
          </button>
          <button
            className="header-action-with-icon"
            onClick={openOrders}
            aria-label="View my orders"
          >
            <svg
              className="header-action-icon"
              viewBox="0 0 16 16"
              aria-hidden="true"
              fill="none"
            >
              <path d="M5 2.5h6v11L8 11.7 5 13.5v-11Z" />
              <path d="M6.6 5.4h2.8M6.6 7.7h2.1" />
            </svg>
            <span className="action-label">My orders</span>
            {orders.length > 0 && <b>{orders.length}</b>}
          </button>
          <button
            className="header-action-with-icon"
            onClick={openCart}
            aria-label={
              cartCount > 0
                ? `Open shopping cart, ${cartCount} item${cartCount === 1 ? "" : "s"}`
                : "Open shopping cart"
            }
          >
            <svg
              className="header-action-icon cart-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
            >
              <path d="M3 4h2l2.2 11h10.9l3-8H6" />
              <circle cx="9" cy="19" r="1.5" />
              <circle cx="18" cy="19" r="1.5" />
            </svg>
            <span className="action-label">Cart</span>
            {cartCount > 0 && <span className="bag-count">({cartCount})</span>}
          </button>
          <button
            className="profile-button"
            onClick={() => setProfileOpen(true)}
            aria-label="View account profile"
          >
            <span
              className="profile-logo"
              data-signed-in={authUser ? "true" : "false"}
              aria-hidden="true"
            >
              <span />
            </span>
            <span className="action-label">Profile</span>
          </button>
        </div>
        <button
          className="mobile-menu"
          onClick={() =>
            mobileNavOpen ? closeMobileNav() : setMobileNavOpen(true)
          }
          aria-label={mobileNavOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileNavOpen}
        >
          {mobileNavOpen ? "×" : "☰"}
        </button>
      </header>

      {mobileNavOpen && (
        <div
          className="mobile-nav-panel"
          role="dialog"
          aria-label="Mobile navigation"
        >
          <nav aria-label="Mobile navigation links">
            <a
              href="#shop"
              onClick={(event) => {
                closeMobileNav();
                scrollToPageAnchor(event, "shop");
              }}
            >
              Shop <span>↗</span>
            </a>
            <a
              href="#categories"
              onClick={(event) => {
                closeMobileNav();
                scrollToPageAnchor(event, "categories");
              }}
            >
              Collections <span>↗</span>
            </a>
            <a
              href="#story"
              onClick={(event) => {
                closeMobileNav();
                scrollToPageAnchor(event, "story");
              }}
            >
              The journal <span>↗</span>
            </a>
            <a
              href={`${siteBasePath}/track-order`}
              onClick={closeMobileNav}
            >
              Track order <span>↗</span>
            </a>
            <a
              href="#footer"
              onClick={(event) => {
                closeMobileNav();
                scrollToPageAnchor(event, "footer");
              }}
            >
              About <span>↗</span>
            </a>
          </nav>
          <div className="mobile-nav-actions">
            <button
              onClick={() => {
                setMobileNavOpen(false);
                openSearch();
              }}
            >
              Search the collection <span>⌕</span>
            </button>
            <button
              onClick={() => {
                setMobileNavOpen(false);
                setSavedOpen(true);
              }}
            >
              Saved pieces <span>♡</span>
            </button>
            <button
              onClick={() => {
                setMobileNavOpen(false);
                openOrders();
              }}
            >
              My orders <span>↗</span>
            </button>
            <button
              onClick={() => {
                setMobileNavOpen(false);
                setProfileOpen(true);
              }}
            >
              Profile{" "}
              <span className="mobile-profile-logo" aria-hidden="true">
                <span />
              </span>
            </button>
            <button
              onClick={() => {
                setMobileNavOpen(false);
                openCart();
              }}
            >
              Your cart {cartCount > 0 && <span>({cartCount})</span>}
            </button>
          </div>
        </div>
      )}

      {heroSlides.length > 0 && (
        <section className="hero hero-background">
          <div className="hero-slide-layer" key={heroSlides[heroSlideIndex]}>
            <img
              {...storefrontImageProps(heroSlides[heroSlideIndex], "100vw")}
              fetchPriority="high"
              decoding="async"
              alt="Fanzzy collection highlight"
            />
          </div>
        </section>
      )}

      <section className="section-block" id="categories">
        <div className="category-showcase">
          <div className="category-intro">
            <h2>
              Find your <em>signature.</em>
            </h2>
          </div>
          <div className="category-section-grids">
            {categoryGroups.map(({ section, categories: sectionCategories }) =>
              sectionCategories.length ? (
                <div
                  className={`category-display-group ${section === "luxury" ? "luxury-category-group" : "normal-category-group"}`}
                  key={section}
                >
                  <a
                    className="category-group-heading"
                    href={`${siteBasePath}/collections#${section}`}
                    aria-label={`View all ${section === "luxury" ? "Luxury" : "Everyday Collection"} categories`}
                  >
                    <div>
                      <h3>
                        {section === "luxury"
                          ? "Luxury Category"
                          : "Everyday Collection"}
                      </h3>
                    </div>
                    <span className="category-group-link">
                      View <span>↗</span>
                    </span>
                  </a>
                  <div className="category-grid">
                    {sectionCategories.map((category, index) => (
                      <button
                        className={`category-card category-${index + 1}`}
                        key={category.name}
                        onClick={() =>
                          openCategoryProducts(category.name, section)
                        }
                      >
                        <img
                          {...storefrontImageProps(
                            offlineCategoryImage(category, products, categoryImageFallback(category.name, index),
                              process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && ["live-read-only", "production-snapshot"].includes(process.env.NEXT_PUBLIC_FANZZY_DATA_MODE || "")),
                            "(max-width: 640px) 46vw, 24vw",
                          )}
                          loading={index < 4 ? "eager" : "lazy"}
                          decoding="async"
                          alt={category.name}
                        />
                        <span className="category-overlay" />
                        <span className="category-info">
                          <strong>{category.name}</strong>
                          <small>
                            {getCategoryPieceCount(category)} pieces
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null,
            )}
          </div>
        </div>
      </section>
      {vendors.length > 0 && (
        <section
          className="section-block vendor-strip-section"
          aria-labelledby="vendor-strip-title"
        >
          <div className="vendor-strip-heading">
            <div>
              <p className="eyebrow">SHOP BY VENDOR</p>
              <h2 id="vendor-strip-title">
                Meet the <em>makers.</em>
              </h2>
            </div>
            <a className="text-link" href={`${siteBasePath}/vendors`}>
              View all vendors <span>↗</span>
            </a>
          </div>
          <div className="vendor-strip" role="list">
            {vendors.map((vendor) => {
              const image = vendor.logoUrl || vendor.coverUrl;
              return (
                <a
                  className="vendor-strip-card"
                  href={`${siteBasePath}/vendors/store/?slug=${encodeURIComponent(vendor.slug)}`}
                  key={vendor.id}
                  role="listitem"
                >
                  <span className="vendor-strip-logo">
                    {image ? (
                      <img loading="lazy" decoding="async" src={localPreviewImageSource(image)} alt="" />
                    ) : (
                      <strong>
                        {vendor.businessName.trim().charAt(0).toUpperCase()}
                      </strong>
                    )}
                  </span>
                  <span className="vendor-strip-copy">
                    <strong>{vendor.businessName}</strong>
                    <small>
                      {vendor.featured ? "Featured vendor" : "Explore store"}{" "}
                      <span>↗</span>
                    </small>
                  </span>
                </a>
              );
            })}
          </div>
        </section>
      )}

      {merchCollections.length > 0 && (
        <section className="section-block landing-collections-section" aria-labelledby="landing-collections-title">
          <div className="merch-collections-heading">
            <div>
              <p className="eyebrow">CURATED COLLECTIONS</p>
              <h2 id="landing-collections-title">Explore our <em>edits.</em></h2>
            </div>
            <a className="text-link" href={`${siteBasePath}/collections`}>View all collections <span>↗</span></a>
          </div>
          <div className="merch-collection-grid">
            {merchCollections.map((collection, index) => {
              const coverProduct = collection.productSkus
                .map((sku) => products.find((product) => product.sku === sku))
                .find((product): product is Product => Boolean(product));
              return <a className="merch-collection-card" href={`${siteBasePath}/?collection=${encodeURIComponent(collection.id)}#shop`} key={collection.id}>
                <img {...storefrontImageProps(collection.coverImage || coverProduct?.image || categoryImageFallback(collection.name, index), "(max-width: 640px) 92vw, 32vw")} loading="lazy" decoding="async" alt={`${collection.name} collection`} />
                <span className="merch-collection-overlay" />
                <span>
                  <small>{collection.featured ? "FEATURED COLLECTION" : "CURATED COLLECTION"}</small>
                  <strong>{collection.name}</strong>
                  <em>{collection.productSkus.length} pieces · Explore ↗</em>
                </span>
              </a>;
            })}
          </div>
        </section>
      )}

      <section className="manifesto">
        <p className="eyebrow">THE FANZZY STANDARD</p>
        <h2>
          Jewellery with a point of view.
          <br />
          <em>Made for your everyday extraordinary.</em>
        </h2>
        <p className="manifesto-copy">
          Fanzzy is a study in contrast — soft and sculptural, familiar and
          unexpected. Every piece is made in small batches with considered
          materials and a little bit of magic.
        </p>
      </section>

      <section
        className={`section-block product-section${activeCategorySection === "luxury" ? " luxury-filter-active" : ""}`}
        id="shop"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">{activeMerchCollection ? "CURATED COLLECTION" : "CURATED FOR YOU"}</p>
            {activeMerchCollection ? <h2>{activeMerchCollection.name} <em>edit.</em></h2> : <h2>Pieces worth <em>keeping.</em></h2>}
          </div>
          <a className="text-link" href={activeMerchCollection ? `${siteBasePath}/#shop` : "#shop"} onClick={activeMerchCollection ? undefined : (event) => scrollToPageAnchor(event, "shop")}>
            {activeMerchCollection ? "All pieces" : "Shop all"} <span>↗</span>
          </a>
        </div>
        {promotionalOffers.length > 0 && (
          <div className="storefront-offer-rail">
            <span className="eyebrow">LIVE OFFERS</span>
            <div className="storefront-offer-list">
              {promotionalOffers.map((offer) => (
                <button
                  key={offer.id}
                  onClick={() => {
                    const first = products.find((product) =>
                      offersForProduct(product).some(
                        (item) => item.id === offer.id,
                      ),
                    );
                    if (first) openQuickProduct(first);
                  }}
                >
                  {offerTypeLabel(offer)}{" "}
                  {offer.freeQuantity > 0 && (
                    <span className="offer-free-label">FREE</span>
                  )}{" "}
                  <b>↗</b>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="filter-row">
          {activeMerchCollection ? <a className="text-link" href={`${siteBasePath}/#shop`}>← Browse all pieces</a> : <div className="filter-pills">
            <button
              className={activeCategory === "All pieces" ? "active" : ""}
              onClick={() => selectCategory("All pieces")}
            >
              All pieces
            </button>
            {filterCategories.normal.map((category) => (
              <button
                className={`${activeCategory === category.name && (activeCategorySection === "all" || activeCategorySection === category.section) ? "active " : ""}`}
                key={`${category.section}-${category.name}`}
                onClick={() => selectCategory(category.name, category.section)}
              >
                {category.name}
                {duplicateFilterCategoryKeys.has(
                  categoryFilterKey(category.name),
                ) && <span className="category-section-marker"> · Normal</span>}
              </button>
            ))}
            {filterCategories.luxury.length > 0 && (
              <span className="luxury-category-badge">Luxury categories</span>
            )}
            {filterCategories.luxury.map((category) => (
              <button
                className={`${activeCategory === category.name && (activeCategorySection === "all" || activeCategorySection === category.section) ? "active " : ""}luxury-category-filter`}
                key={`${category.section}-${category.name}`}
                onClick={() => selectCategory(category.name, category.section)}
              >
                {category.name}
                {duplicateFilterCategoryKeys.has(
                  categoryFilterKey(category.name),
                ) && (
                  <span className="category-section-marker is-luxury">
                    {" "}
                    · Luxury
                  </span>
                )}
              </button>
            ))}
          </div>}
          <div className="filter-tools">
            <label className="product-sort-control">
              <span>Sort by</span>
              <select
                value={productSort}
                onChange={(event) => setProductSort(event.target.value)}
                aria-label="Sort products"
              >
                <option value="price-low">Price: low to high</option>
                <option value="price-high">Price: high to low</option>
                <option value="featured">Featured</option>
                <option value="name">Name: A to Z</option>
                <option value="stock">Availability</option>
              </select>
            </label>
            <span className="result-count">
              {catalogLoading
                ? "Loading pieces…"
                : `${filteredProducts.length} pieces`}
            </span>
          </div>
        </div>
        {catalogLoadFailed && <p role="status" className="muted">The latest pieces could not be loaded. <button type="button" className="text-link" onClick={() => { setCatalogLoading(true); window.dispatchEvent(new Event("fanzzy-products-updated")); }}>Retry loading pieces</button></p>}
        <div className="product-grid">
          {catalogLoading ? (
            <p className="muted">Loading pieces…</p>
          ) : !filteredProducts.length ? (
            <p className="muted">
              {activeMerchCollection ? "No pieces have been added to this collection yet." : "No pieces found. Try another category or search."}
            </p>
          ) : (
            filteredProducts.map((product) => {
              const productPromotions =
                promotionsByProductId.get(product.id) ?? [];
              const productIsLuxury =
                productCatalogSection(product.category, categories) ===
                "luxury";
              return (
                <ProductCard
                  key={product.id}
                  product={product}
                  isLuxury={productIsLuxury}
                  promotions={productPromotions}
                  itemOffer={websiteProductOffer(onlineSalesPromotions, { productId: product.sku || product.id, category: product.category, price: product.price }, onlineOfferTime)}
                  cartQuantity={getProductCartQuantity(product)}
                  wished={wishlist.includes(product.id)}
                  onWishlist={() => toggleWishlist(product.id)}
                  onAdd={() =>
                    (getProductVariantType(product) === "normal" &&
                      product.variants?.length) ||
                    (getProductVariantType(product) === "size" &&
                      product.sizes?.length) ||
                    productPromotions.length
                      ? openQuickProduct(product)
                      : addToCart(product)
                  }
                  onDecrease={() => decreaseProductCart(product)}
                  onIncrease={() => increaseProductCart(product)}
                  onQuickView={() => openQuickProduct(product)}
                  onImageZoom={() =>
                    setZoomedImage({
                      src: product.image,
                      alt: product.name,
                      adjustments: product.imageAdjustments,
                    })
                  }
                />
              );
            })
          )}
        </div>
      </section>
      <section className="editorial" id="story">
        <div className="editorial-image">
          <img
            loading="lazy"
            decoding="async"
            src="https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=1100&q=85"
            alt="Close-up of sculptural gold jewelry"
          />
          <span>
            THE ART OF
            <br />
            <em>ADORNMENT</em>
          </span>
        </div>
        <div className="editorial-copy">
          <p className="eyebrow">A NOTE FROM THE STUDIO</p>
          <h2>
            Less noise.
            <br />
            <em>More meaning.</em>
          </h2>
          <p>
            There is beauty in the in-between. The way a quiet chain layers with
            your favourite shirt. A ring that becomes part of your hand. Fanzzy
            is made for these small rituals — the ones that make a day feel like
            yours.
          </p>
          <a
            className="button button-dark"
            href="#story"
            onClick={(event) => scrollToPageAnchor(event, "story")}
          >
            Read our story <span>↗</span>
          </a>
          <div className="editorial-sign">
            F / 19
            <br />
          </div>
        </div>
      </section>

      <section className="offer-banner">
        <div>
          <p className="eyebrow light">
            {activeCampaign
              ? activeCampaign.kind === "Coupon"
                ? "EXCLUSIVE OFFER"
                : "SEASONAL EDIT"
              : "LIMITED OFFER"}
          </p>
          <h2>
            {activeCampaign ? activeCampaign.name : "Buy 1, get 1"}
            <br />
            <em>{activeCampaign ? "is here." : "on us."}</em>
          </h2>
        </div>
        <div>
          <p>
            {activeCampaign ? (
              <>
                {activeCampaign.detail}
                {activeCampaign.discount && (
                  <>
                    {" "}
                    · <strong>{activeCampaign.discount}</strong>
                  </>
                )}
                {activeCampaign.code && (
                  <>
                    {" "}
                    with code <strong>{activeCampaign.code}</strong>
                  </>
                )}
              </>
            ) : (
              <>Choose two eligible pieces and enjoy our Buy 1 Get 1 offer.</>
            )}
          </p>
          {activeCampaign?.code ? (
            <button
              className="button button-light"
              onClick={() => {
                const code = activeCampaign.code ?? "";
                navigator.clipboard?.writeText(code);
                announce(`Code copied: ${code}`);
              }}
            >
              Copy code <span>↗</span>
            </button>
          ) : (
            <button
              className="button button-light"
              onClick={() =>
                announce(
                  activeCampaign && isBogoCampaign(activeCampaign)
                    ? `${getBogoOfferLabel(activeCampaign)} offer opened`
                    : "Offer collection opened",
                )
              }
            >
              Shop the offer <span>↗</span>
            </button>
          )}
        </div>
      </section>

      <section className="newsletter">
        <div>
          <p className="eyebrow">THE FANZZY LETTER</p>
          <h2>
            A little light
            <br />
            <em>in your inbox.</em>
          </h2>
        </div>
        <form onSubmit={subscribeNewsletter}>
          <p>
            New drops, studio notes, and 10% off your first order — no noise,
            promise.
          </p>
          <div className="email-line">
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Your email address"
              aria-label="Your email address"
              required
            />
            <button aria-label="Subscribe to newsletter">↗</button>
          </div>
          {(subscribed || newsletterMessage) && (
            <span className="success-message">{newsletterMessage}</span>
          )}
        </form>
      </section>

      <footer className="site-footer" id="footer">
        <div className="footer-brand">
          <a
            href="#top"
            className="wordmark wordmark-light"
            onClick={(event) => scrollToPageAnchor(event, "top")}
          >
            <img
              {...storefrontImageProps(storeLogo, "110px")}
              decoding="async"
              alt="Fanzzy"
              className="brand-logo"
              onError={() => setStoreLogo(defaultStoreLogo)}
            />
          </a>
          <p>
            Quietly remarkable jewellery
            <br />
            for all your becoming.
          </p>
        </div>
        <div>
          <p className="eyebrow light">Explore</p>
          <a
            href="#shop"
            onClick={(event) => scrollToPageAnchor(event, "shop")}
          >
            New arrivals
          </a>
          <a
            href="#shop"
            onClick={(event) => scrollToPageAnchor(event, "shop")}
          >
            Bestsellers
          </a>
          <a
            href="#categories"
            onClick={(event) => scrollToPageAnchor(event, "categories")}
          >
            Collections
          </a>
          <a
            href="#shop"
            onClick={(event) => scrollToPageAnchor(event, "shop")}
          >
            Gift cards
          </a>
        </div>
        <div>
          <p className="eyebrow light">Need a hand?</p>
          <a
            href="#footer"
            onClick={(event) => scrollToPageAnchor(event, "footer")}
          >
            Contact us
          </a>
          <a className="contact-link" href="tel:+919249536162">
            <svg
              className="contact-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M7.1 3.8 5.7 5.2c-.8.8-.9 2-.4 3.1 2.2 4.7 5.7 8.2 10.4 10.4 1 .5 2.3.3 3.1-.4l1.4-1.4c.5-.5.5-1.3 0-1.8l-2.7-2.7c-.5-.5-1.2-.5-1.7-.1l-1.5 1.1a13.8 13.8 0 0 1-4.7-4.7l1.1-1.5c.4-.5.3-1.3-.1-1.7L8.9 3.8c-.5-.5-1.3-.5-1.8 0Z" />
            </svg>
            9249536162
          </a>
          <a className="contact-link" href="mailto:fanzzy@vestanoretail.com">
            <svg
              className="contact-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <rect x="3.5" y="5.5" width="17" height="13" rx="1.5" />
              <path d="m4.5 7 7.5 6 7.5-6" />
            </svg>
            fanzzy@vestanoretail.com
          </a>
          <a
            href="#footer"
            onClick={(event) => scrollToPageAnchor(event, "footer")}
          >
            Shipping &amp; returns
          </a>
          <a
            href="#footer"
            onClick={(event) => scrollToPageAnchor(event, "footer")}
          >
            Care guide
          </a>
          <a
            href="#footer"
            onClick={(event) => scrollToPageAnchor(event, "footer")}
          >
            FAQs
          </a>
        </div>
        <div>
          <p className="eyebrow light">Follow along</p>
          <a
            href="https://www.instagram.com/fanzzy.in/?hl=en"
            target="_blank"
            rel="noreferrer"
          >
            Instagram ↗
          </a>
          <a
            href="https://www.facebook.com/profile.php?id=61593401750910"
            target="_blank"
            rel="noreferrer"
          >
            Facebook ↗
          </a>
          <a
            href="https://www.pinterest.com/fanzzyv/"
            target="_blank"
            rel="noreferrer"
          >
            Pinterest ↗
          </a>
          <a
            href="https://wa.me/919249536162"
            target="_blank"
            rel="noreferrer"
          >
            WhatsApp ↗
          </a>
          <p className="footer-small">
            Made with intention in India.
            <br />© Fanzzy 2024
          </p>
        </div>
        <div className="footer-bottom">
          <button type="button" onClick={() => setPrivacyOpen(true)}>
            Privacy
          </button>
          <button type="button" onClick={() => setTermsOpen(true)}>
            Terms
          </button>
          <button type="button" onClick={() => setReturnPolicyOpen(true)}>
            Return Policy
          </button>
          <span>Accessibility</span>
          <span>India / INR ₹</span>
        </div>
      </footer>

      <button
        className={`whatsapp-float ${cartItems.length > 0 && !cartOpen && cartPreviewOpen ? "cart-preview-visible" : ""}`}
        onClick={() => setAssistantOpen(true)}
        aria-label="Open Fanzzy AI Assistant"
      >
        ✦ <span>Chat with AI</span>
      </button>

      {cartItems.length > 0 && !cartOpen && cartPreviewOpen && (
        <aside className="cart-preview-bar" aria-label="Cart summary">
          <div className="cart-preview-heading">
            <div>
              <p className="eyebrow">YOUR CART</p>
              <strong>
                {cartCount} piece{cartCount === 1 ? "" : "s"}
              </strong>
            </div>
            <div className="cart-preview-heading-total">
              <b>{formatINR(orderTotal)}</b>
              <button
                type="button"
                onClick={() => setCartPreviewOpen(false)}
                aria-label="Close cart preview"
              >
                ×
              </button>
            </div>
          </div>
          <div className="cart-preview-items">
            {cartItems.slice(0, 2).map((item) => (
              <span key={item.cartKey}>
                {item.name}
                {item.variant?.name ? ` · ${item.variant.name}` : ""}
                {item.size ? ` · Size ${item.size}` : ""} × {item.quantity}
              </span>
            ))}
            {cartItems.length > 2 && (
              <span>
                + {cartItems.length - 2} more item
                {cartItems.length - 2 === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <div className="cart-preview-actions">
            <button
              type="button"
              className="cart-preview-view"
              onClick={openCart}
            >
              View cart
            </button>
            <button
              type="button"
              className="button button-dark"
              onClick={() => void openCheckout()}
              disabled={cartStockIssues.length > 0}
            >
              Proceed to buy <span>↗</span>
            </button>
          </div>
        </aside>
      )}

      {termsOpen && (
        <div
          className="drawer-backdrop terms-backdrop"
          onClick={() => setTermsOpen(false)}
        >
          <section
            className="terms-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="terms-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">FANZZY</p>
                <h2 id="terms-title">Terms &amp; Conditions</h2>
              </div>
              <button
                aria-label="Close terms"
                onClick={() => setTermsOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="terms-content">
              <p>
                By using <strong>Fanzzy</strong> and placing an order, you agree
                to the following terms:
              </p>
              <ul>
                <li>
                  Product colours and appearance may slightly vary from images
                  shown.
                </li>
                <li>
                  Where a product video is available, customers can view it by
                  opening the product details.
                </li>
                <li>
                  Prices, offers and product availability may change without
                  prior notice.
                </li>
                <li>
                  Orders are confirmed only after successful
                  payment/confirmation.
                </li>
                <li>
                  Delivery time may vary depending on location and courier
                  service.
                </li>
                <li>
                  Returns, exchanges and refunds are subject to our{" "}
                  <strong>Return &amp; Refund Policy</strong>.
                </li>
                <li>
                  Fanzzy reserves the right to cancel orders due to stock,
                  payment, pricing or technical issues.
                </li>
                <li>
                  Customer information will be handled according to our{" "}
                  <strong>Privacy Policy</strong>.
                </li>
                <li>
                  All website content, images and the Fanzzy brand are protected
                  and may not be copied without permission.
                </li>
                <li>
                  These terms are governed by applicable laws of{" "}
                  <strong>India</strong>.
                </li>
              </ul>
              <p>
                For any assistance, please contact{" "}
                <strong>Fanzzy Customer Support</strong>.
              </p>
              <p>
                <strong>© 2026 Fanzzy. All Rights Reserved.</strong>
              </p>
            </div>
          </section>
        </div>
      )}

      {returnPolicyOpen && (
        <div
          className="drawer-backdrop terms-backdrop"
          onClick={() => setReturnPolicyOpen(false)}
        >
          <section
            className="terms-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-policy-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">FANZZY</p>
                <h2 id="return-policy-title">Return Policy</h2>
              </div>
              <button
                aria-label="Close return policy"
                onClick={() => setReturnPolicyOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="terms-content">
              <p>
                Customers may request a return for eligible products within 7
                days of delivery.
              </p>
              <p>
                Once a return request is approved, the{" "}
                <strong>
                  customer must send the product to the return hub/address
                  provided by Fanzzy
                </strong>
                .
              </p>
              <ul>
                <li>
                  The product must be unused, undamaged, and returned in its
                  original packaging with all tags/accessories intact.
                </li>
                <li>
                  <strong>
                    Return courier/shipping charges must be paid by the
                    customer. Fanzzy will not bear the cost of sending the
                    returned product to our hub.
                  </strong>
                </li>
                <li>
                  Customers are responsible for safely packing and dispatching
                  the return item.
                </li>
                <li>
                  We recommend using a trackable courier service. Fanzzy will
                  not be responsible for return parcels lost or damaged during
                  transit.
                </li>
                <li>
                  Refund/replacement processing will begin only after the
                  returned item reaches our hub and successfully passes the
                  quality inspection.
                </li>
                <li>
                  Original delivery/shipping charges, if any, are non-refundable
                  unless the return is due to a wrong or defective product
                  supplied by Fanzzy.
                </li>
                <li>
                  Products that are used, damaged, altered, or returned without
                  original packaging may not be eligible for refund or
                  replacement.
                </li>
                <li>
                  Certain products may be marked as{" "}
                  <strong>non-returnable</strong> for hygiene or other
                  applicable reasons.
                </li>
              </ul>
              <p>
                If a customer receives a{" "}
                <strong>wrong, damaged, or defective product</strong>, they
                should contact Fanzzy customer support within the specified
                return period with the order details and supporting
                photos/videos.
              </p>
            </div>
          </section>
        </div>
      )}
      {privacyOpen && (
        <div
          className="drawer-backdrop terms-backdrop"
          onClick={() => setPrivacyOpen(false)}
        >
          <section
            className="terms-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="privacy-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">FANZZY</p>
                <h2 id="privacy-title">Privacy Policy</h2>
              </div>
              <button
                aria-label="Close privacy policy"
                onClick={() => setPrivacyOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="terms-content">
              <p>
                At <strong>Fanzzy</strong>, we respect and protect your privacy.
                We collect necessary information such as your name, contact
                details, address, and order information to process orders,
                arrange delivery, manage returns/refunds, and provide customer
                support.
              </p>
              <p>
                Your information may be shared with trusted{" "}
                <strong>payment, courier, and service partners</strong> only
                when required to complete our services. We do not sell
                customers' personal information to third parties.
              </p>
              <p>
                We take reasonable measures to keep your information secure. By
                using the Fanzzy website, you agree to this Privacy Policy and
                any updates made to it.
              </p>
            </div>
          </section>
        </div>
      )}

      {assistantOpen && (
        <div
          className="drawer-backdrop"
          onClick={() => setAssistantOpen(false)}
        >
          <aside
            className="assistant-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="assistant-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">FANZZY AI</p>
                <h2 id="assistant-title">How can I help?</h2>
              </div>
              <button
                aria-label="Close AI assistant"
                onClick={() => setAssistantOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="assistant-messages" aria-live="polite">
              {assistantMessages.map((message, index) => (
                <div
                  className={`assistant-message ${message.role}`}
                  key={`${message.role}-${index}`}
                >
                  <span>
                    {message.text}
                    {message.productIds?.length ? (
                      <div className="assistant-product-actions">
                        {message.productIds.map((productId) => {
                          const product = catalogProducts.find(
                            (item) => item.id === productId,
                          );
                          return product ? (
                            <button
                              key={product.id}
                              onClick={() => {
                                openQuickProduct(product);
                                setAssistantOpen(false);
                              }}
                            >
                              View {product.name} ·{" "}
                              {formatINR(getCustomerPrice(product))} ↗
                            </button>
                          ) : null;
                        })}
                      </div>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
            <div className="assistant-prompts">
              <button
                onClick={() => sendAssistantMessage("Help me choose a gift")}
              >
                Choose a gift
              </button>
              <button onClick={() => sendAssistantMessage("Track my order")}>
                Track my order
              </button>
              <button
                onClick={() =>
                  sendAssistantMessage("How do I care for my jewellery?")
                }
              >
                Jewellery care
              </button>
            </div>
            <form
              className="assistant-form"
              onSubmit={(event) => {
                event.preventDefault();
                sendAssistantMessage();
              }}
            >
              <input
                value={assistantInput}
                onChange={(event) => setAssistantInput(event.target.value)}
                placeholder="Ask Fanzzy Assistant..."
                aria-label="Ask Fanzzy Assistant"
              />
              <button type="submit" aria-label="Send message">
                ↗
              </button>
            </form>
          </aside>
        </div>
      )}

      {searchOpen && (
        <div
          className="overlay search-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Search"
        >
          <div className="overlay-top">
            <span className="wordmark">
              <img
                {...storefrontImageProps(storeLogo, "110px")}
                decoding="async"
                alt="Fanzzy"
                className="brand-logo"
                onError={() => setStoreLogo(defaultStoreLogo)}
              />
            </span>
            <button onClick={closeSearch}>Close&nbsp; ×</button>
          </div>
          <div className="search-content">
            <p className="eyebrow">SEARCH THE COLLECTION</p>
            <div className="large-search">
              <input
                autoFocus
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Try “gold hoops”"
              />
              <span>⌕</span>
            </div>
            {search && (
              <div className="search-results">
                {filteredProducts.length ? (
                  filteredProducts.map((product) => (
                    <button
                      key={product.id}
                      onClick={() => {
                        openQuickProduct(product);
                      }}
                    >
                      <img src={localPreviewImageSource(product.image)} alt="" />
                      <span>
                        <strong>{product.name}</strong>
                        <small>
                          {product.category} ·{" "}
                          {formatINR(getCustomerPrice(product))}
                        </small>
                      </span>
                      <b>↗</b>
                    </button>
                  ))
                ) : (
                  <p className="muted">No pieces found. Try another search.</p>
                )}
              </div>
            )}
            {!search && (
              <div className="search-suggestions">
                <span>Trending now</span>
                <button onClick={() => setSearch("hoops")}>Hoops</button>
                <button onClick={() => setSearch("pearl")}>Pearls</button>
                <button onClick={() => setSearch("chain")}>Chains</button>
              </div>
            )}
          </div>
        </div>
      )}

      {orderConfirmation && (
        <div
          className="drawer-backdrop"
          onClick={() => setOrderConfirmation(null)}
        >
          <section
            className="order-confirmation"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-confirmation-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close order confirmation"
              onClick={() => setOrderConfirmation(null)}
            >
              ×
            </button>
            <p className="eyebrow">
              {orderConfirmation.paymentMethod === "cod"
                ? "COD ORDER CONFIRMED"
                : "PAYMENT SUCCESSFUL"}
            </p>
            <h2 id="order-confirmation-title">
              {orderConfirmation.paymentMethod === "cod"
                ? "Your order is confirmed."
                : "Your payment is complete."}
            </h2>
            <p>
              {orderConfirmation.paymentMethod === "cod" ? (
                <>
                  Please pay <strong>{orderConfirmation.total}</strong> to the
                  delivery partner when order{" "}
                  <strong>{orderConfirmation.id}</strong> arrives.
                </>
              ) : (
                <>
                  We received <strong>{orderConfirmation.total}</strong> for
                  order <strong>{orderConfirmation.id}</strong>. Your order has
                  been confirmed.
                </>
              )}
            </p>
            {orderConfirmation.fulfillmentMethod === "pickup" && (
              <p className="pickup-confirmation">
                <strong>
                  Pickup from {orderConfirmation.pickupHubName || "hub"}
                </strong>
                <br />
                {orderConfirmation.pickupHubPlace ||
                  "Pickup place saved with your order."}
                <br />
                <small>No delivery charges.</small>
              </p>
            )}
            {orderConfirmation.razorpayPaymentId && (
              <p className="payment-reference">
                Payment ID: {orderConfirmation.razorpayPaymentId}
              </p>
            )}
            <div className="confirmation-actions">
              <button
                className="save-text"
                onClick={() => {
                  setOrderConfirmation(null);
                  setOrdersOpen(true);
                }}
              >
                View my orders
              </button>
            </div>
          </section>
        </div>
      )}

      {savedOpen && (
        <div className="drawer-backdrop" onClick={() => setSavedOpen(false)}>
          <aside
            className="orders-drawer saved-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="saved-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">YOUR EDIT</p>
                <h2 id="saved-title">Saved pieces</h2>
              </div>
              <button
                aria-label="Close saved pieces"
                onClick={() => setSavedOpen(false)}
              >
                ×
              </button>
            </div>
            {wishlist.length ? (
              <div className="saved-list">
                {wishlist.map((productId) => {
                  const product = catalogProducts.find(
                    (item) => item.id === productId,
                  );
                  return product ? (
                    <article className="saved-card" key={product.id}>
                      <button
                        className="saved-product"
                        onClick={() => {
                          openQuickProduct(product);
                          setSavedOpen(false);
                        }}
                      >
                        <img src={localPreviewImageSource(product.image)} alt="" />
                        <span>
                          <strong>{product.name}</strong>
                          <small>
                            {product.category} ·{" "}
                            {hasSellablePrice(product)
                              ? formatINR(getCustomerPrice(product))
                              : "Price unavailable"}
                          </small>
                        </span>
                        <b>↗</b>
                      </button>
                      <div className="saved-card-actions">
                        <button
                          className="module-secondary"
                          disabled={!hasSellablePrice(product)}
                          onClick={() => {
                            addToCart(product);
                            setSavedOpen(false);
                          }}
                        >
                          Add to cart
                        </button>
                        <button
                          className="saved-remove"
                          onClick={() => toggleWishlist(product.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </article>
                  ) : null;
                })}
              </div>
            ) : (
              <div className="orders-empty saved-empty">
                <div>♡</div>
                <h3>Your edit is waiting.</h3>
                <p>
                  Tap the heart on any piece to keep it close while you decide.
                </p>
                <button
                  className="button button-dark"
                  onClick={() => setSavedOpen(false)}
                >
                  Explore pieces <span>↗</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {profileOpen && (
        <div className="drawer-backdrop" onClick={() => setProfileOpen(false)}>
          <aside
            className="orders-drawer profile-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">YOUR FANZZY ACCOUNT</p>
                <h2 id="profile-title">Profile</h2>
              </div>
              <button
                aria-label="Close profile"
                onClick={() => setProfileOpen(false)}
              >
                ×
              </button>
            </div>
            {authUser ? (
              <div className="profile-content">
                <div className="profile-avatar" aria-hidden="true">
                  {profileName.slice(0, 1).toUpperCase()}
                </div>
                <p className="eyebrow">SIGNED IN</p>
                <h3>{profileName}</h3>
                <p className="profile-welcome">
                  Your saved pieces, cart and order history stay together here.
                </p>
                <dl className="profile-details">
                  <div>
                    <dt>Login mobile number</dt>
                    <dd>{authUser.phone}</dd>
                  </div>
                  <div>
                    <dt>Account ID</dt>
                    <dd>{authUser.id}</dd>
                  </div>
                </dl>
                <div className="profile-shortcuts">
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      setOrdersOpen(true);
                    }}
                  >
                    <span>Orders</span>
                    <b>{orders.length.toString().padStart(2, "0")} ↗</b>
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      setSavedOpen(true);
                    }}
                  >
                    <span>Saved</span>
                    <b>{wishlist.length.toString().padStart(2, "0")} ♡</b>
                  </button>
                </div>
                <button
                  className="button button-dark full-width"
                  onClick={() => {
                    setProfileOpen(false);
                    openCart();
                  }}
                >
                  Open my cart <span>↗</span>
                </button>
                <button className="profile-sign-out" onClick={signOut}>
                  Sign out
                </button>
              </div>
            ) : (
              <div className="profile-content profile-signed-out">
                <div className="profile-avatar" aria-hidden="true">
                  ○
                </div>
                <p className="eyebrow">NOT SIGNED IN</p>
                <h3>Welcome to Fanzzy.</h3>
                <p>
                  Sign in with a one-time SMS code to keep your cart and orders
                  connected to your mobile number.
                </p>
                <button
                  className="button button-dark full-width"
                  onClick={() => {
                    setProfileOpen(false);
                    setAuthMessage("");
                    setAuthOpen(true);
                  }}
                >
                  Sign in with mobile OTP <span>↗</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {ordersOpen && (
        <div className="drawer-backdrop" onClick={() => setOrdersOpen(false)}>
          <aside
            className="orders-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="orders-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">YOUR FANZZY ACCOUNT</p>
                <h2 id="orders-title">My orders</h2>
              </div>
              <button
                aria-label="Close orders"
                onClick={() => setOrdersOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="orders-intro">
              <p>
                These are the orders placed using your signed-in account. Only
                you can see this account’s orders.
              </p>
            </div>
            {visibleOrders.length ? (
              <div className="customer-order-list">
                {visibleOrders.map((order) => {
                  const refundRequest = refundRequestForOrder(order.id);
                  const refundCompleted =
                    refundRequest?.status === "Refunded" ||
                    order.returnStatus === "Refunded" ||
                    order.refundStatus === "Completed" ||
                    order.refundStatus === "Refunded";
                  const displayedStatus = refundCompleted
                    ? "Refunded"
                    : refundRequest?.requestType === "Exchange" &&
                        refundRequest.status !== "Delivered"
                      ? `Exchange ${refundRequest.status}`
                      : order.status;
                  const displayedStatusClass = displayedStatus
                    .toLowerCase()
                    .replace(/\s+/g, "-");
                  return (
                  <article className="customer-order-card" key={order.id}>
                    <div className="customer-order-head">
                      <div>
                        <strong>{order.id}</strong>
                        <small>
                          {formatOrderDate(order.date)}
                          {formatOrderTime(order.createdAt)
                            ? ` · ${formatOrderTime(order.createdAt)}`
                            : ""}{" "}
                          · {order.customerName}
                        </small>
                      </div>
                      <span
                        className={`customer-order-status ${displayedStatusClass}`}
                      >
                        {displayedStatus}
                      </span>
                    </div>
                    {order.items?.length ? (
                      <div className="customer-order-items">
                        {order.items.map((item, itemIndex) => {
                          const product = getOrderedProduct(item);
                          const { size, variant } =
                            getOrderedItemSelection(item);
                          const orderedProductName =
                            item.productName?.trim() ||
                            product?.name.trim() ||
                            item.name.split(" · ")[0].trim();
                          const promotion = item.promotion;
                          const promotionRole =
                            promotion?.role === "free"
                              ? "FREE ITEM"
                              : promotion?.role === "bundle"
                                ? "BUNDLE ITEM"
                                : "PAID ITEM";
                          const selectedVariant = size
                            ? product?.variants?.find(
                                (candidate) =>
                                  String(candidate.size || candidate.name)
                                    .trim()
                                    .replace(/^size\s+/i, "")
                                    .toLowerCase() ===
                                  size
                                    .trim()
                                    .replace(/^size\s+/i, "")
                                    .toLowerCase(),
                              )
                            : variant
                              ? product?.variants?.find(
                                  (candidate, index) =>
                                    (candidate.name || `Option ${index + 1}`)
                                      .trim()
                                      .toLowerCase() ===
                                    variant.trim().toLowerCase(),
                                )
                              : undefined;
                          const displayImage =
                            item.variantImage ||
                            selectedVariant?.image ||
                            item.image ||
                            product?.image;
                          return (
                            <button
                              className="customer-order-product"
                              key={`${order.id}-${item.productId || item.name}-${variant}-${size}-${promotion?.groupId || "legacy"}-${itemIndex}`}
                              onClick={() => openOrderedProduct(item)}
                              aria-label={`View ${orderedProductName} details`}
                            >
                              {displayImage ? (
                                <img src={localPreviewImageSource(displayImage)} alt="" />
                              ) : (
                                <span
                                  className="order-product-placeholder"
                                  aria-hidden="true"
                                >
                                  ✦
                                </span>
                              )}
                              <span className="order-product-copy">
                                <strong>{orderedProductName}</strong>
                                <b>× {item.quantity}</b>
                                {item.cancelled && (
                                  <small className="order-product-cancelled">
                                    Cancelled
                                  </small>
                                )}
                                {(variant || size) && (
                                  <span className="order-product-selection">
                                    {variant && `Variant: ${variant}`}
                                    {variant && size && " · "}
                                    {size && `Size: ${size}`}
                                  </span>
                                )}
                                {promotion && (
                                  <small
                                    className={`order-product-promotion ${promotion.role === "free" ? "is-free" : ""}`}
                                  >
                                    {promotionRole} · {promotion.label}
                                  </small>
                                )}
                                {product ? (
                                  <em>{product.category} · View details ↗</em>
                                ) : (
                                  <em>Product no longer in the collection</em>
                                )}
                              </span>
                              <small>{item.price}</small>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="customer-order-items legacy-order">
                        Order details are available in your confirmation.
                      </p>
                    )}
                    <div className="customer-order-total">
                      {order.status === "Cancelled" ? (
                        <>
                          <span>No payment due</span>
                          <strong>₹0</strong>
                        </>
                      ) : order.paymentMethod === "cod" ||
                      order.paymentStatus === "cod_pending" ||
                      order.paymentStatus === "cod_collected" ? (
                        <>
                          <span>
                            {order.paymentStatus === "cod_collected"
                              ? "Cash on delivery collected"
                              : "Cash on delivery"}
                          </span>
                          <strong>
                            {order.paymentStatus === "cod_collected"
                              ? order.total
                              : `${order.total} due`}
                          </strong>
                        </>
                      ) : (
                        <>
                          <span>Total paid</span>
                          <strong>{order.total}</strong>
                        </>
                      )}
                    </div>
                    {order.status === "Processing" &&
                      (() => {
                        const cancellation =
                          getCustomerCancellationEligibility(order);
                        return (
                          <div className="customer-cancel-action">
                            {cancellation.eligible ? (
                              <>
                                <button
                                  className="module-secondary"
                                  type="button"
                                  disabled={cancellingOrderId === order.id}
                                  aria-busy={cancellingOrderId === order.id}
                                  onClick={() => openCancellationConfirmation(order)}
                                >
                                  Cancel order
                                </button>
                                <span>{cancellation.message}</span>
                              </>
                            ) : (
                              <span>{cancellation.message}</span>
                            )}
                          </div>
                        );
                      })()}
                    {order.status === "Delivered" && (
                      <div className="customer-refund-action">
                        {refundRequest ? (
                          <>
                          <div
                            className={`customer-return-request-status ${refundRequest.requestType === "Exchange" ? "is-exchange" : "is-return"}`}
                            role="status"
                            aria-label={`${refundRequest.requestType} request ${refundRequest.status}`}
                          >
                            <span>
                              {refundRequest.requestType === "Exchange"
                                ? "Exchange request"
                                : refundCompleted
                                  ? "Return refund"
                                  : "Return request"}
                            </span>
                            <strong>
                              {refundCompleted && refundRequest.requestType !== "Exchange"
                                ? "Completed"
                                : refundRequest.requestType === "Exchange" && refundRequest.status === "Delivered"
                                  ? "Replacement delivered"
                                : refundRequest.status}
                            </strong>
                            <small>
                              {refundRequest.requestType === "Exchange"
                                ? [
                                    refundRequest.returnJourney?.returnId ? `Return ID ${refundRequest.returnJourney.returnId}` : undefined,
                                    refundRequest.exchangeDetails?.reason,
                                    refundRequest.exchangeDetails?.replacement?.size
                                      ? `Preferred size: ${refundRequest.exchangeDetails.replacement.size}`
                                      : undefined,
                                    refundRequest.exchangeShipment?.liveStatus
                                      ? `Delhivery: ${refundRequest.exchangeShipment.liveStatus}`
                                      : refundRequest.exchangeShipment?.awb
                                        ? `Replacement AWB: ${refundRequest.exchangeShipment.awb}`
                                        : undefined,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ") || "We’ll review your exchange request shortly."
                                : refundRequest.returnJourney?.inspectionResult === "rejected"
                                  ? `Return ID ${refundRequest.returnJourney.returnId} · Warehouse inspection failed. Contact support.`
                                  : `Request ID ${refundRequest.id}`}
                            </small>
                          </div>
                          {refundRequest.requestType === "Return" && (refundRequest.status === "Requested" || refundRequest.status === "Approved") && (
                            <ReturnCourierAddress approved={refundRequest.status === "Approved"} />
                          )}
                          {refundRequest.requestType === "Return" && refundRequest.status === "Approved" && refundRequest.returnJourney && (
                            <section className="customer-return-courier" aria-label="Return shipment details">
                              <strong>Return ID {refundRequest.returnJourney.returnId}</strong>
                              <p>Send the parcel within 7 days of approval, by {new Date(refundRequest.returnJourney.dispatchDeadline).toLocaleDateString("en-IN")}. Keep the courier receipt.</p>
                              {refundRequest.returnJourney.trackingNumber ? (
                                <>
                                  <p>Courier: {refundRequest.returnJourney.courierName} · Tracking: {refundRequest.returnJourney.trackingNumber} · Dispatched: {refundRequest.returnJourney.dispatchedOn}. {refundRequest.returnJourney.inspectionResult === "accepted" ? "Warehouse inspection passed." : refundRequest.returnJourney.receivedAt ? "Received at warehouse; inspection pending." : refundRequest.returnJourney.shipmentVerifiedAt ? "Shipment verified; awaiting warehouse receipt." : "Awaiting shipment verification."}</p>
                                  {order.paymentMethod === "cod" && (returnPayoutStatuses[`${authUser?.id}:${refundRequest.id}`] === undefined
                                    ? <p>Checking COD refund destination…</p>
                                    : returnPayoutStatuses[`${authUser?.id}:${refundRequest.id}`]
                                      ? <p>COD refund destination: {returnPayoutStatuses[`${authUser?.id}:${refundRequest.id}`]?.maskedDestination}</p>
                                      : <form onSubmit={(event) => { event.preventDefault(); void saveReturnPayoutDestination(refundRequest); }}>
                                          {codPayoutFields(refundRequest.id)}
                                          <button className="module-primary" type="submit" disabled={refundSubmittingId === order.id}>Save refund destination</button>
                                        </form>)}
                                </>
                              ) : (
                                <form onSubmit={(event) => { event.preventDefault(); void saveReturnTracking(refundRequest); }}>
                                  <label>Courier name<input required maxLength={100} value={returnTrackingDrafts[refundRequest.id]?.courierName || ""} onChange={(event) => setReturnTrackingDrafts((current) => ({ ...current, [refundRequest.id]: { courierName: event.target.value, trackingNumber: current[refundRequest.id]?.trackingNumber || "", dispatchedOn: current[refundRequest.id]?.dispatchedOn || "" } }))} /></label>
                                  <label>Tracking number<input required maxLength={120} value={returnTrackingDrafts[refundRequest.id]?.trackingNumber || ""} onChange={(event) => setReturnTrackingDrafts((current) => ({ ...current, [refundRequest.id]: { courierName: current[refundRequest.id]?.courierName || "", trackingNumber: event.target.value, dispatchedOn: current[refundRequest.id]?.dispatchedOn || "" } }))} /></label>
                                  <label>Dispatch date
                                    <select required value={returnTrackingDrafts[refundRequest.id]?.dispatchedOn || ""} onChange={(event) => setReturnTrackingDrafts((current) => ({ ...current, [refundRequest.id]: { courierName: current[refundRequest.id]?.courierName || "", trackingNumber: current[refundRequest.id]?.trackingNumber || "", dispatchedOn: event.target.value } }))}>
                                      <option value="">Select dispatch date</option>
                                      {returnDispatchDates(refundRequest.returnJourney).map((day) => (
                                        <option key={day} value={day}>{new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</option>
                                      ))}
                                    </select>
                                  </label>
                                  {order.paymentMethod === "cod" && <>
                                    <p>Where should we send your COD refund after the returned item passes inspection?</p>
                                    <label>Refund destination<select value={returnPayoutDrafts[refundRequest.id]?.method || "UPI"} onChange={(event) => setReturnPayoutDrafts((current) => ({ ...current, [refundRequest.id]: { method: event.target.value as "UPI" | "Bank", upiId: current[refundRequest.id]?.upiId || "", holderName: current[refundRequest.id]?.holderName || "", accountNumber: current[refundRequest.id]?.accountNumber || "", ifsc: current[refundRequest.id]?.ifsc || "" } }))}><option value="UPI">UPI ID</option><option value="Bank">Bank account</option></select></label>
                                    {(returnPayoutDrafts[refundRequest.id]?.method || "UPI") === "UPI"
                                      ? <label>UPI ID<input required autoComplete="off" maxLength={165} placeholder="name@bank" value={returnPayoutDrafts[refundRequest.id]?.upiId || ""} onChange={(event) => setReturnPayoutDrafts((current) => ({ ...current, [refundRequest.id]: { method: "UPI", upiId: event.target.value, holderName: current[refundRequest.id]?.holderName || "", accountNumber: current[refundRequest.id]?.accountNumber || "", ifsc: current[refundRequest.id]?.ifsc || "" } }))} /></label>
                                      : <>
                                        <label>Account holder name<input required autoComplete="off" maxLength={80} value={returnPayoutDrafts[refundRequest.id]?.holderName || ""} onChange={(event) => setReturnPayoutDrafts((current) => ({ ...current, [refundRequest.id]: { method: "Bank", upiId: current[refundRequest.id]?.upiId || "", holderName: event.target.value, accountNumber: current[refundRequest.id]?.accountNumber || "", ifsc: current[refundRequest.id]?.ifsc || "" } }))} /></label>
                                        <label>Account number<input required autoComplete="off" inputMode="numeric" maxLength={24} value={returnPayoutDrafts[refundRequest.id]?.accountNumber || ""} onChange={(event) => setReturnPayoutDrafts((current) => ({ ...current, [refundRequest.id]: { method: "Bank", upiId: current[refundRequest.id]?.upiId || "", holderName: current[refundRequest.id]?.holderName || "", accountNumber: event.target.value, ifsc: current[refundRequest.id]?.ifsc || "" } }))} /></label>
                                        <label>IFSC<input required autoComplete="off" maxLength={11} value={returnPayoutDrafts[refundRequest.id]?.ifsc || ""} onChange={(event) => setReturnPayoutDrafts((current) => ({ ...current, [refundRequest.id]: { method: "Bank", upiId: current[refundRequest.id]?.upiId || "", holderName: current[refundRequest.id]?.holderName || "", accountNumber: current[refundRequest.id]?.accountNumber || "", ifsc: event.target.value } }))} /></label>
                                      </>}
                                    <small>These details are saved privately for the refund. They will not appear in your public return record.</small>
                                  </>}
                                  <button className="module-primary" type="submit" disabled={refundSubmittingId === order.id}>Submit tracking</button>
                                </form>
                              )}
                            </section>
                          )}
                          </>
                        ) : (
                          <div>
                            {getOnlineReturnEligibility(order).eligible ? (
                              <button
                                className="module-secondary"
                                type="button"
                                disabled={refundSubmittingId === order.id}
                                onClick={() => openReturnRequest(order, "Return")}
                              >Return</button>
                            ) : <small>{getOnlineReturnEligibility(order).message}</small>}
                          </div>
                        )}
                      </div>
                    )}
                    {order.fulfillmentMethod !== "pickup" &&
                      (order.delhiveryAwb ? (
                        <div className="customer-order-tracking">
                          <div>
                            <span>
                              Delhivery ·{" "}
                              {order.delhiveryLiveStatus || "Shipment created"}
                            </span>
                            <strong>{order.delhiveryAwb}</strong>
                            {order.delhiveryLiveLocation && (
                              <small>{order.delhiveryLiveLocation}</small>
                            )}
                            {order.delhiveryLastTrackedAt && (
                              <small>
                                Updated{" "}
                                {formatOrderTime(order.delhiveryLastTrackedAt)}
                              </small>
                            )}
                          </div>
                          <a
                            href={
                              order.delhiveryTrackingUrl ||
                              `https://www.delhivery.com/tracking?uniqueIdentifier=${encodeURIComponent(order.delhiveryAwb)}`
                            }
                            target="_blank"
                            rel="noreferrer"
                          >
                            Track shipment ↗
                          </a>
                        </div>
                      ) : order.delhiveryShipmentStatus === "pending" ? (
                        <p className="customer-order-shipping-note">
                          Your Delhivery shipment is being prepared.
                        </p>
                      ) : order.delhiveryShipmentStatus === "failed" ? (
                        <p className="customer-order-shipping-note">
                          Tracking will appear after the shipment is confirmed.
                        </p>
                      ) : null)}
                    <div className="customer-order-actions">
                      {order.fulfillmentMethod !== "pickup" && (
                        <button
                          className="module-primary customer-track-button"
                          type="button"
                          disabled={order.status === "Cancelled"}
                          aria-disabled={order.status === "Cancelled"}
                          title={
                            order.status === "Cancelled"
                              ? "Tracking is unavailable for a cancelled order"
                              : undefined
                          }
                          onClick={() => {
                            if (order.status !== "Cancelled")
                              setCustomerTrackingOrder(order);
                          }}
                        >
                          Track order
                        </button>
                      )}
                    </div>
                  </article>
                  );
                })}
              </div>
            ) : (
              <div className="orders-empty">
                <div>✦</div>
                <h3>No orders found for this account.</h3>
                <p>
                  Orders appear here after you complete payment while signed in
                  to this account.
                </p>
                <button
                  className="button button-dark"
                  onClick={() => setOrdersOpen(false)}
                >
                  Shop the collection <span>↗</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {submittedReturnRequest && (
        <div
          className="drawer-backdrop customer-cancel-confirmation-backdrop"
          onClick={() => setSubmittedReturnRequest(null)}
        >
          <section
            className="customer-cancel-confirmation customer-return-submitted"
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-submitted-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              type="button"
              aria-label="Close return confirmation"
              onClick={() => setSubmittedReturnRequest(null)}
            >×</button>
            <p className="eyebrow">RETURN REQUEST SENT</p>
            <h2 id="return-submitted-title">We’ve received your request</h2>
            <p className="customer-return-submitted-id">Request ID <strong>{submittedReturnRequest.id}</strong></p>
            <ol>
              <li>Follow your return status in My orders. Wait for Fanzzy to approve the request before sending the item.</li>
              <li>Once approved, courier the item to the return address shown in My orders within 7 days of approval. Keep the courier receipt.</li>
              <li>After dispatch, open My orders and submit the courier name, tracking number, and dispatch date for this return so Fanzzy can track it.</li>
            </ol>
            <p className="customer-return-submitted-note">The refund is reviewed after the returned item reaches the warehouse and passes inspection.</p>
            <button className="module-primary" type="button" autoFocus onClick={() => setSubmittedReturnRequest(null)}>View My orders</button>
          </section>
        </div>
      )}

      {returnSelectionOrder && (
        <div
          className="drawer-backdrop customer-cancel-confirmation-backdrop"
          onClick={() => {
            if (refundSubmittingId !== returnSelectionOrder.id) {
              setReturnSelectionOrder(null);
              setReturnRequestType("Return");
              setReturnItemQuantities({});
              resetExchangeRequestDetails();
            }
          }}
        >
          <section
            className="customer-cancel-confirmation customer-return-selection"
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-selection-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              type="button"
              aria-label="Close return selection"
              disabled={refundSubmittingId === returnSelectionOrder.id}
              onClick={() => {
                setReturnSelectionOrder(null);
                setReturnRequestType("Return");
                setReturnItemQuantities({});
                resetExchangeRequestDetails();
              }}
            >
              ×
            </button>
            <p className="eyebrow">SELECT {returnRequestType.toUpperCase()} ITEMS</p>
            <h2 id="return-selection-title">What would you like to {returnRequestType === "Exchange" ? "exchange" : "return"}?</h2>
            <form
              className="customer-cancel-confirmation-form"
              onSubmit={(event) => {
                event.preventDefault();
                void requestRefund(
                  returnSelectionOrder,
                  Object.entries(returnItemQuantities).map(
                    ([orderItemId, quantity]) => ({
                      orderItemId,
                      quantity: Math.floor(Number(quantity)),
                    }),
                  ),
                  returnRequestType,
                );
              }}
            >
              <p>
                {returnRequestType === "Exchange"
                  ? "Choose the product lines you want to exchange. Our team will review your request and arrange the replacement."
                  : "Choose the product lines you want to return. Our team will review your request before a refund is issued."}
              </p>
              {returnRequestType === "Return" && <ReturnCourierAddress />}
              <fieldset
                className="customer-cancel-items"
                disabled={refundSubmittingId === returnSelectionOrder.id}
              >
                <legend>
                  Select items to {returnRequestType === "Exchange" ? "exchange" : "return"} <span aria-hidden="true">*</span>
                </legend>
                {returnRequestType === "Exchange" && <p className="customer-exchange-hint">Choose one product line. You can exchange more items in a separate request.</p>}
                {returnSelectionChoices.map((choice) => {
                  const selected = Object.prototype.hasOwnProperty.call(
                    returnItemQuantities,
                    choice.id,
                  );
                  const label = [
                    choice.productName,
                    choice.variantName,
                    choice.size ? `Size ${choice.size}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <div className="customer-return-choice" key={choice.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(event) => {
                            if (returnRequestType === "Exchange") {
                              resetExchangeRequestDetails();
                              setReturnItemQuantities(event.target.checked ? { [choice.id]: "1" } : {});
                              return;
                            }
                            setReturnItemQuantities((current) => {
                              const next = { ...current };
                              if (event.target.checked) next[choice.id] = "1";
                              else delete next[choice.id];
                              return next;
                            });
                          }}
                        />
                        <span>
                          <strong>{label}</strong>
                          <small>{choice.quantity} bought</small>
                        </span>
                      </label>
                      <label className="customer-return-quantity">
                        Quantity
                        <input
                          type="number"
                          min="1"
                          max={choice.quantity}
                          value={returnItemQuantities[choice.id] || "1"}
                          disabled={!selected}
                          onChange={(event) =>
                            setReturnItemQuantities((current) => ({
                              ...current,
                              [choice.id]: event.target.value,
                            }))
                          }
                          onWheel={(event) => event.currentTarget.blur()}
                        />
                      </label>
                    </div>
                  );
                })}
              </fieldset>
              {returnRequestType === "Exchange" && (
                <section className="customer-exchange-details" aria-label="Exchange details">
                  <label>
                    Exchange reason <span aria-hidden="true">*</span>
                    <select
                      value={exchangeReason}
                      disabled={!selectedExchangeChoice || refundSubmittingId === returnSelectionOrder.id}
                      onChange={(event) => {
                        setExchangeReason(event.target.value as ExchangeReason | "");
                        setExchangeReplacement(null);
                        setExchangeEvidenceError("");
                      }}
                    >
                      <option value="">Choose a reason</option>
                      {exchangeReasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                    </select>
                  </label>
                  {!selectedExchangeChoice && <p className="customer-exchange-hint">Select a product above before choosing an exchange reason.</p>}
                  {exchangeSizeIssue && <fieldset className="customer-exchange-replacement" disabled={!selectedExchangeChoice || refundSubmittingId === returnSelectionOrder.id}>
                    <legend>Preferred replacement size</legend>
                    {!selectedExchangeChoice ? (
                      <p>Select a product above to see available sizes.</p>
                    ) : exchangeRequestedReplacementOptions.length ? (
                      <div className="customer-exchange-options">
                        {exchangeRequestedReplacementOptions.map((option) => (
                          <button
                            className={exchangeReplacement?.key === option.key ? "active" : ""}
                            key={option.key}
                            type="button"
                            onClick={() => setExchangeReplacement(option)}
                          >
                            <strong>Size {option.size}</strong>
                            <small>{option.size && option.variantName ? `Size ${option.size} · ` : ""}{option.stock} available</small>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p>No alternate size is currently available. You can still submit the request and our team will contact you about a replacement.</p>
                    )}
                  </fieldset>}
                  <label className="customer-exchange-evidence">
                    Images for review {exchangeEvidenceRequired ? <span aria-hidden="true">*</span> : <em>optional</em>}
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => selectExchangeEvidence(event.target.files)} />
                    <small>{exchangeEvidenceRequired ? "Required for damaged or incorrect products. " : "Optional. "}Upload up to 3 JPG, PNG, or WebP images, each up to 4 MB.</small>
                  </label>
                  {exchangeEvidenceFiles.length > 0 && <ul className="customer-exchange-files">{exchangeEvidenceFiles.map((file) => <li key={`${file.name}-${file.lastModified}`}>{file.name}</li>)}</ul>}
                  {exchangeEvidenceError && <p className="customer-exchange-error" role="alert">{exchangeEvidenceError}</p>}
                </section>
              )}
              <p className="customer-cancel-selection-summary">
                <strong>{Object.keys(returnItemQuantities).length}</strong> product
                {Object.keys(returnItemQuantities).length === 1 ? "" : "s"} selected · {" "}
                <strong>{Object.values(returnItemQuantities).reduce((total, quantity) => total + Math.max(0, Math.floor(Number(quantity) || 0)), 0)}</strong> unit{Object.values(returnItemQuantities).reduce((total, quantity) => total + Math.max(0, Math.floor(Number(quantity) || 0)), 0) === 1 ? "" : "s"}
              </p>
              {returnSubmitWarning && <p className="customer-return-submit-warning" id="return-submit-warning" role="status"><strong>Before you continue:</strong> {returnSubmitWarning}</p>}
              <div className="confirmation-actions">
                <button
                  className="module-secondary"
                  type="button"
                  disabled={refundSubmittingId === returnSelectionOrder.id}
                  onClick={() => {
                    setReturnSelectionOrder(null);
                    setReturnRequestType("Return");
                    setReturnItemQuantities({});
                    resetExchangeRequestDetails();
                  }}
                >
                  Cancel
                </button>
                <button
                  className="module-primary customer-return-submit"
                  type="submit"
                  disabled={
                    !Object.keys(returnItemQuantities).length ||
                    !exchangeDetailsReady ||
                    refundSubmittingId === returnSelectionOrder.id
                  }
                  aria-disabled={
                    !Object.keys(returnItemQuantities).length ||
                    !exchangeDetailsReady ||
                    refundSubmittingId === returnSelectionOrder.id
                  }
                  aria-describedby={returnSubmitWarning ? "return-submit-warning" : undefined}
                  title={returnSubmitWarning || undefined}
                >
                  {refundSubmittingId === returnSelectionOrder.id
                    ? "Sending request…"
                    : `Send ${returnRequestType.toLowerCase()} request`}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {cancelConfirmationOrder && (
        <div
          className="drawer-backdrop customer-cancel-confirmation-backdrop"
          onClick={() => {
            if (cancellingOrderId !== cancelConfirmationOrder.id)
              closeCancellationConfirmation();
          }}
        >
          <section
            className="customer-cancel-confirmation"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-order-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              type="button"
              aria-label="Close cancellation confirmation"
              disabled={cancellingOrderId === cancelConfirmationOrder.id}
              onClick={closeCancellationConfirmation}
            >
              ×
            </button>
            <p className="eyebrow">CONFIRM CANCELLATION</p>
            <h2 id="cancel-order-title">
              Cancel {cancelConfirmationOrder.id}?
            </h2>
            <form
              className="customer-cancel-confirmation-form"
              onSubmit={(event) => {
                event.preventDefault();
                void cancelCustomerOrder(cancelConfirmationOrder);
              }}
            >
              {cancelConfirmationOrder.paymentMethod === "cod" ||
              cancelConfirmationOrder.paymentStatus === "cod_pending" ? (
                <p>
                  No payment has been collected. The selected items will be
                  cancelled and returned to stock.
                </p>
              ) : (
                <p>
                  Confirming will start a refund for the selected items. The
                  final refund amount is confirmed after cancellation.
                </p>
              )}
              <fieldset
                className="customer-cancel-items"
                disabled={cancellingOrderId === cancelConfirmationOrder.id}
              >
                <legend>
                  Select items to cancel <span aria-hidden="true">*</span>
                </legend>
                {cancellableCancellationItems.map(({ item, index }) => {
                  const selected = cancellationItemIndexes.includes(index);
                  return (
                    <label key={`${item.productId || item.name}-${index}`}>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) =>
                          setCancellationItemIndexes((current) =>
                            event.target.checked
                              ? [...current, index]
                              : current.filter((value) => value !== index),
                          )
                        }
                      />
                      <span>
                        <strong>{item.productName || item.name}</strong>
                        <small>
                          {item.quantity} item{item.quantity === 1 ? "" : "s"} · {item.price}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              {selectedCancellationItems.length > 0 && (
                <p className="customer-cancel-selection-summary">
                  {cancellationSelectionIsFull
                    ? "All items selected"
                    : `${selectedCancellationItems.length} item${selectedCancellationItems.length === 1 ? "" : "s"} selected`}
                  {" · "}
                  <strong>
                    {cancellationSelectionIsFull
                      ? cancelConfirmationOrder.total
                      : cancellationSelectionAmountLabel}
                  </strong>
                </p>
              )}
              <fieldset
                className="customer-cancel-reasons"
                disabled={cancellingOrderId === cancelConfirmationOrder.id}
              >
                <legend>
                  Why are you cancelling? <span aria-hidden="true">*</span>
                </legend>
                {customerCancellationReasons.map((reason) => (
                  <label key={reason}>
                    <input
                      type="radio"
                      name="cancellation-reason"
                      value={reason}
                      required
                      checked={cancellationReason === reason}
                      onChange={() => setCancellationReason(reason)}
                    />
                    <span>{reason}</span>
                  </label>
                ))}
              </fieldset>
              {cancellationReason === "Other" && (
                <label className="customer-cancel-description">
                  Describe your reason <span aria-hidden="true">*</span>
                  <textarea
                    value={cancellationDescription}
                    onChange={(event) =>
                      setCancellationDescription(event.target.value)
                    }
                    placeholder="Tell us why you would like to cancel"
                    maxLength={500}
                    required
                  />
                  <small>Required · up to 500 characters</small>
                </label>
              )}
              <div className="customer-cancel-confirmation-actions">
                <button
                  className="module-secondary"
                  type="button"
                  disabled={cancellingOrderId === cancelConfirmationOrder.id}
                  onClick={closeCancellationConfirmation}
                >
                  Keep order
                </button>
                <button
                  className="button button-dark customer-cancel-submit"
                  type="submit"
                  disabled={
                    cancellingOrderId === cancelConfirmationOrder.id ||
                    !selectedCancellationItems.length
                  }
                  aria-disabled={
                    cancellingOrderId === cancelConfirmationOrder.id ||
                    !selectedCancellationItems.length
                  }
                  aria-busy={cancellingOrderId === cancelConfirmationOrder.id}
                >
                  {cancellingOrderId === cancelConfirmationOrder.id
                    ? "Cancelling…"
                    : cancellationSelectionIsFull
                      ? cancelConfirmationOrder.paymentMethod === "cod" ||
                        cancelConfirmationOrder.paymentStatus === "cod_pending"
                        ? "Confirm cancellation"
                          : "Confirm cancellation & refund"
                      : cancelConfirmationOrder.paymentMethod === "cod" ||
                          cancelConfirmationOrder.paymentStatus === "cod_pending"
                        ? "Cancel selected items"
                          : "Cancel selected items & refund"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {customerTrackingOrder &&
        customerTrackingOrder.status !== "Cancelled" &&
        customerTrackingOrder.fulfillmentMethod !== "pickup" && (
          <div
            className="drawer-backdrop customer-tracking-backdrop"
            onClick={() => setCustomerTrackingOrder(null)}
          >
            <section
              className="customer-tracking-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="customer-tracking-title"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                className="modal-close"
                type="button"
                aria-label="Close order tracking"
                onClick={() => setCustomerTrackingOrder(null)}
              >
                ×
              </button>
              <header>
                <p className="eyebrow">ORDER TRACKING</p>
                <h2 id="customer-tracking-title">{customerTrackingOrder.id}</h2>
                <p>
                  {customerTrackingOrder.status} · {customerTrackingOrder.total}
                </p>
              </header>
              <section className="customer-tracking-destination">
                <p className="eyebrow">DELIVERY ADDRESS</p>
                <strong>{customerTrackingOrder.customerName}</strong>
                <span>
                  {customerTrackingOrder.address ||
                    "Delivery address not available."}
                </span>
              </section>
              {customerTrackingOrder.delhiveryAwb ? (
                (() => {
                  const liveStatus =
                    customerTrackingOrder.delhiveryLiveStatus ||
                    (customerTrackingOrder.delhiveryShipmentStatus === "created"
                      ? "Ready to ship"
                      : "Order received");
                  const currentStage = customerTrackingStageIndex(liveStatus);
                  const scans = customerTrackingOrder.delhiveryScans || [];
                  return (
                    <>
                      <section className="customer-tracking-summary">
                        <div>
                          <small>DELHIVERY AWB</small>
                          <strong>{customerTrackingOrder.delhiveryAwb}</strong>
                        </div>
                        <div>
                          <small>LIVE STATUS</small>
                          <strong>{liveStatus}</strong>
                          {customerTrackingOrder.delhiveryLiveLocation && (
                            <span>
                              {customerTrackingOrder.delhiveryLiveLocation}
                            </span>
                          )}
                        </div>
                      </section>
                      <a
                        className="customer-tracking-link"
                        href={
                          customerTrackingOrder.delhiveryTrackingUrl ||
                          `https://www.delhivery.com/tracking?uniqueIdentifier=${encodeURIComponent(customerTrackingOrder.delhiveryAwb)}`
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open Delhivery tracking ↗
                      </a>
                      <section className="customer-tracking-timeline">
                        <p className="eyebrow">LIVE DELIVERY TIMELINE</p>
                        <ol
                          className="tracking-stage-list"
                          aria-label="Delhivery delivery progress"
                        >
                          {customerTrackingStages.map((stage, index) => {
                            const current = index === currentStage;
                            const completed = index < currentStage;
                            const scan = scans.find((candidate) =>
                              stage.match.test(
                                `${candidate.status} ${candidate.instructions || ""}`,
                              ),
                            );
                            const date =
                              scan?.date ||
                              (current
                                ? customerTrackingOrder.delhiveryLiveStatusDate
                                : index === 0
                                  ? customerTrackingOrder.delhiveryShipmentCreatedAt ||
                                    customerTrackingOrder.createdAt
                                  : index === 1
                                    ? customerTrackingOrder.delhiveryPickupRequestDate
                                    : "");
                            const detail = current
                              ? index === 2 &&
                                customerTrackingOrder.delhiveryLiveLocation
                                ? `Moving through ${customerTrackingOrder.delhiveryLiveLocation}.`
                                : index === 3
                                  ? "Your parcel is out for delivery today."
                                  : index === 4
                                    ? "Your order has been delivered."
                                    : index === 1
                                      ? "Pickup has been scheduled with Delhivery."
                                      : "Your parcel is being prepared."
                              : completed
                                ? "Completed"
                                : "Waiting for update";
                            return (
                              <li
                                className={`${completed ? "completed " : ""}${current ? "current" : "upcoming"}`}
                                aria-current={current ? "step" : undefined}
                                key={stage.key}
                              >
                                <span className="tracking-stage-dot" />
                                <div>
                                  <strong>{stage.label}</strong>
                                  <small>{detail}</small>
                                  {date && (
                                    <time>{formatTrackingDate(date)}</time>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                        {scans.length > 0 && (
                          <div className="tracking-scan-summary">
                            <strong>Latest courier scan</strong>
                            <span>
                              {scans[0].status}
                              {scans[0].location
                                ? ` · ${scans[0].location}`
                                : ""}
                            </span>
                            {scans[0].date && (
                              <time>{formatTrackingDate(scans[0].date)}</time>
                            )}
                          </div>
                        )}
                      </section>
                    </>
                  );
                })()
              ) : (
                <div className="customer-tracking-notice">
                  <strong>Delhivery tracking is not available yet</strong>
                  <span>
                    {customerTrackingOrder.delhiveryShipmentStatus === "failed"
                      ? customerTrackingOrder.delhiveryShipmentError ||
                        "Shipment creation needs attention before tracking can begin."
                      : "The tracking timeline will appear after your shipment and AWB are created."}
                  </span>
                </div>
              )}
            </section>
          </div>
        )}

      {cartOpen && (
        <div
          className="drawer-backdrop cart-backdrop"
          onClick={() => setCartOpen(false)}
        >
          <aside
            className="cart-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">YOUR CART</p>
                <h2>
                  {cartCount
                    ? `${cartCount} piece${cartCount > 1 ? "s" : ""}`
                    : "A little empty"}
                </h2>
              </div>
              <button onClick={() => setCartOpen(false)}>×</button>
            </div>
            {cartItems.length ? (
              <>
                <div className="drawer-items">
                  {cartItems.map((product) => (
                    <div
                      className={`drawer-item${getVariantStock(product, product.variant) <= 0 ? " drawer-item-sold-out" : ""}`}
                      key={product.cartKey}
                    >
                      <img
                        src={localPreviewImageSource(product.variant?.image || product.image)}
                        alt=""
                        style={imageAdjustmentStyle(
                          product.variant?.adjustments ||
                            product.imageAdjustments,
                        )}
                      />
                      <div>
                        <strong>{product.name}</strong>
                        {product.variant?.name && (
                          <small className="cart-variant-name">
                            {product.variant.name}
                          </small>
                        )}
                        {product.size && (
                          <small className="cart-variant-name">
                            Size {product.size}
                          </small>
                        )}
                        {product.promotion && (
                          <small
                            className={`cart-promotion-label ${product.promotion.role === "free" ? "is-free" : ""}`}
                          >
                            {product.promotion.role === "free"
                              ? `FREE · ${product.promotion.label}`
                              : product.promotion.role === "bundle"
                                ? `${product.promotion.label} · allocated price`
                                : product.promotion.label}
                          </small>
                        )}
                        {getVariantStock(product, product.variant) <= 0 && (
                          <small className="cart-stock-label">Sold out</small>
                        )}
                        <small>
                          {formatINR(getCartLinePrice(product))}
                          {product.promotion &&
                          product.promotion.role === "bundle" &&
                          product.promotion.linePrice !==
                            product.promotion.regularPrice ? (
                            <del className="cart-regular-price">
                              {formatINR(product.promotion.regularPrice)}
                            </del>
                          ) : null}
                        </small>
                        <div className="quantity">
                          <button
                            onClick={() => updateQuantity(product.cartKey, -1)}
                            aria-label={`Decrease ${product.name} quantity`}
                          >
                            −
                          </button>
                          <span>{product.quantity}</span>
                          <button
                            onClick={() => updateQuantity(product.cartKey, 1)}
                            aria-label={`Increase ${product.name} quantity`}
                          >
                            +
                          </button>
                        </div>
                      </div>
                      <div className="cart-item-actions">
                        <b>
                          {formatINR(
                            getCartLinePrice(product) * product.quantity,
                          )}
                        </b>
                        <button
                          className="cart-remove"
                          onClick={() => removeFromCart(product.cartKey)}
                          aria-label={`Remove ${product.name} from cart`}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="cart-fulfillment">
                  <p className="field-label">Receive your order</p>
                  <div className="cart-fulfillment-options">
                    <button
                      type="button"
                      className={
                        fulfillmentMethod === "delivery" ? "active" : ""
                      }
                      onClick={() => setFulfillmentMethod("delivery")}
                    >
                      Home delivery<small>Delivery in 4–6 working days</small>
                    </button>
                    <button
                      type="button"
                      className={fulfillmentMethod === "pickup" ? "active" : ""}
                      onClick={() => {
                        setFulfillmentMethod("pickup");
                        if (!selectedPickupHubId && pickupHubs[0])
                          setSelectedPickupHubId(pickupHubs[0].id);
                      }}
                      disabled={!pickupHubs.length}
                    >
                      Hub pickup
                      <small>
                        {pickupHubs.length
                          ? "Collect from a hub"
                          : "No hubs available"}
                      </small>
                    </button>
                  </div>
                  {fulfillmentMethod === "pickup" && pickupHubs.length > 0 && (
                    <select
                      aria-label="Pickup hub"
                      value={selectedPickupHubId}
                      onChange={(event) =>
                        setSelectedPickupHubId(event.target.value)
                      }
                    >
                      <option value="">Select pickup hub</option>
                      {pickupHubs.map((hub) => (
                        <option key={hub.id} value={hub.id}>
                          {hub.name} · {hub.place}
                        </option>
                      ))}
                    </select>
                  )}
                  {fulfillmentMethod === "pickup" && !pickupHubs.length && (
                    <small className="cart-fulfillment-help">
                      Add a pickup hub in Admin before choosing hub pickup.
                    </small>
                  )}
                </div>
                <div className="drawer-footer">
                  {cartStockIssues.length > 0 && (
                    <div className="cart-stock-warning" role="alert">
                      <strong>Remove sold out items before checkout</strong>
                      <span>
                        {cartHasSoldOutItems
                          ? "This cart contains an unavailable item."
                          : "One or more quantities are above the available stock."}
                      </span>
                      <button
                        type="button"
                        className="cart-remove-unavailable"
                        onClick={() => {
                          cartStockIssues.forEach((item) =>
                            removeFromCart(item.cartKey),
                          );
                          announce("Unavailable items removed from cart");
                        }}
                      >
                        Remove unavailable items
                      </button>
                    </div>
                  )}
                  <div>
                    <span>Subtotal</span>
                    <strong>{formatINR(subtotal)}</strong>
                  </div>
                  {cartItems.some(
                    (item) => item.promotion?.role === "bundle",
                  ) && (
                    <div className="offer-total">
                      <span>Bundle regular total</span>
                      <strong>
                        {formatINR(
                          cartItems.reduce(
                            (sum, item) =>
                              sum +
                              (item.promotion?.regularPrice || 0) *
                                item.quantity,
                            0,
                          ),
                        )}
                      </strong>
                    </div>
                  )}
                  {cartItems.some(
                    (item) => item.promotion?.role === "free",
                  ) && (
                    <div className="offer-total">
                      <span>Free-item discount</span>
                      <strong>Applied</strong>
                    </div>
                  )}
                  {bogoDiscount > 0 && (
                    <div className="offer-total">
                      <span>{onlineOffer.offerName || bogoOfferLabel} discount</span>
                      <strong>−{formatINR(bogoDiscount)}</strong>
                    </div>
                  )}
                  {couponDiscount > 0 && (
                    <div className="offer-total">
                      <span>Coupon discount</span>
                      <strong>−{formatINR(couponDiscount)}</strong>
                    </div>
                  )}
                  <div>
                      <span>{onlineOffer.offerId && bogoDiscount === 0 && couponDiscount === 0 ? `${onlineOffer.offerName} · Delivery` : "Delivery"}</span>
                    <strong>
                      {deliveryTotal > 0 ? formatINR(deliveryTotal) : "Free"}
                    </strong>
                  </div>
                  <div className="drawer-total">
                    <span>Total</span>
                    <strong>{formatINR(orderTotal)}</strong>
                  </div>
                  <p>
                    {cartItems.some((item) => item.promotion)
                      ? "Promotion items are linked by offer group ID for inventory, returns, and refunds."
                      : deliveryTotal > 0
                        ? "Delivery charge applied to this order."
                        : deliveryCharge.freeAboveEnabled
                          ? `Free delivery on orders above ${formatINR(deliveryCharge.freeAbove)}.`
                          : "Complimentary shipping."}
                  </p>
                  <button
                    className="button button-dark full-width"
                    onClick={openCheckout}
                    disabled={cartStockIssues.length > 0}
                    title={
                      cartStockIssues.length > 0
                        ? "Remove unavailable items before checkout"
                        : undefined
                    }
                  >
                    Proceed to buy <span>↗</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="empty-bag">
                <div>✦</div>
                <p>
                  Your future favourites
                  <br />
                  belong here.
                </p>
                <button
                  className="text-link"
                  onClick={() => setCartOpen(false)}
                >
                  Continue shopping <span>↗</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {authOpen && (
        <div className="drawer-backdrop auth-backdrop" onClick={closeAuth}>
          <section
            className="auth-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close sign in"
              onClick={closeAuth}
            >
              ×
            </button>
            <p className="eyebrow">SECURE MOBILE LOGIN</p>
            <h2 id="auth-title">Continue with your mobile number.</h2>
            <p className="auth-intro">
              Enter your mobile number and receive a one-time code by SMS. No
              password is required.
            </p>
            <div className="otp-auth-form">
              <div className="otp-phone-row">
                <label>
                  Country code
                  <select
                    name="country-code"
                    autoComplete="tel-country-code"
                    value={authCountry}
                    onChange={(event) => {
                      setAuthCountry(event.target.value as typeof authCountry);
                      setAuthOtp("");
                      setOtpSent(false);
                      setOtpCooldown(0);
                      setOtpCaptcha(null);
                      setOtpCaptchaAnswer("");
                      setOtpCaptchaError("");
                      setAuthMessage("");
                    }}
                    disabled={authLoading}
                  >
                    {CUSTOMER_SMS_COUNTRIES.map(({ country, callingCode }) => (
                      <option key={country} value={country}>
                        {new Intl.DisplayNames(["en"], { type: "region" }).of(country) || country} ({callingCode})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Mobile number
                  <input
                    type="tel"
                    value={authPhone}
                    onChange={(event) => {
                      setAuthPhone(event.target.value);
                      setAuthOtp("");
                      setOtpSent(false);
                      setOtpCooldown(0);
                      setOtpCaptcha(null);
                      setOtpCaptchaAnswer("");
                      setOtpCaptchaError("");
                      setAuthMessage("");
                    }}
                    placeholder="98765 43210"
                    inputMode="tel"
                    autoComplete="tel-national"
                    disabled={authLoading}
                  />
                </label>
              </div>
              {otpSent && (
                <label>
                  6-digit verification code
                  <input
                    value={authOtp}
                    onChange={(event) =>
                      setAuthOtp(
                        event.target.value.replace(/\D/g, "").slice(0, 6),
                      )
                    }
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="Enter 6-digit SMS code"
                    disabled={authLoading}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void verifyOtp();
                    }}
                  />
                </label>
              )}
              {otpCaptcha && !otpCaptcha.verified && (
                <div className="otp-captcha-field">
                  <label htmlFor="otp-captcha-answer">Security check</label>
                  <img className="otp-captcha-image" src={localPreviewImageSource(otpCaptcha.image)} alt="CAPTCHA: type the characters shown in this image" width={255} height={80} />
                  <button className="otp-captcha-change" type="button" onClick={() => void changeOtpCaptcha()} disabled={authLoading}>
                    ↻ Change CAPTCHA
                  </button>
                  <label htmlFor="otp-captcha-answer">
                    Type the characters above exactly as shown (case-sensitive)
                    <input
                      id="otp-captcha-answer"
                      value={otpCaptchaAnswer}
                      onChange={(event) => {
                        setOtpCaptchaAnswer(
                          event.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 5),
                        );
                        setOtpCaptchaError("");
                      }}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={5}
                      placeholder="Enter code shown"
                      disabled={authLoading || otpCaptcha.verified}
                      aria-invalid={Boolean(otpCaptchaError)}
                      aria-describedby={otpCaptchaError ? "otp-captcha-error" : undefined}
                    />
                  </label>
                  {otpCaptchaError && <p id="otp-captcha-error" className="otp-captcha-error" role="alert">{otpCaptchaError}</p>}
                  {!otpCaptcha.verified && <p className="otp-captcha-instruction">Please enter and verify the CAPTCHA to resend the OTP.</p>}
                  <button className="otp-captcha-verify" type="button" onClick={() => void verifyOtpCaptcha()} disabled={authLoading || otpCaptcha.verified || !otpCaptchaAnswer.trim()}>
                    {otpCaptcha.verified ? "CAPTCHA verified ✓" : "Verify CAPTCHA"}
                  </button>
                </div>
              )}
              {otpSent ? (
                <>
                  <button
                    className="google-sign-in"
                    type="button"
                    onClick={() => void verifyOtp()}
                    disabled={authLoading}
                  >
                    <span className="email-otp-mark" aria-hidden="true">
                      ✦
                    </span>
                    {authLoading ? "Please wait…" : "Verify SMS code"}
                    <span aria-hidden="true">↗</span>
                  </button>
                  <div className="otp-fallback-actions">
                    <button
                      className="auth-resend"
                      type="button"
                      onClick={() => void sendOtp()}
                      disabled={authLoading || otpCooldown > 0 || Boolean(otpCaptcha && !otpCaptcha.verified)}
                    >
                      {otpCooldown > 0
                        ? `Resend SMS in ${otpCooldown}s`
                        : "Resend SMS OTP"}
                    </button>
                  </div>
                </>
              ) : (
                <div className="otp-channel-actions">
                  <button
                    className="google-sign-in"
                    type="button"
                    onClick={() => void sendOtp()}
                    disabled={authLoading || Boolean(otpCaptcha && !otpCaptcha.verified)}
                  >
                    <span className="email-otp-mark" aria-hidden="true">
                      ✦
                    </span>
                    {authLoading ? "Please wait…" : "Send SMS code"}
                    <span aria-hidden="true">↗</span>
                  </button>
                </div>
              )}
            </div>
            {authMessage && (
              <p className="auth-message" role="alert">
                {authMessage}
              </p>
            )}
            <p className="auth-note">
              Your orders and cart are saved to this verified mobile number.
            </p>
          </section>
        </div>
      )}

      {checkoutOpen && (
        <div
          className="drawer-backdrop checkout-backdrop"
          onClick={() => setCheckoutOpen(false)}
        >
          <section
            className="checkout-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkout-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <div>
                <p className="eyebrow">CHECKOUT</p>
                <h2 id="checkout-title">Complete your order</h2>
              </div>
              <button
                type="button"
                aria-label="Close checkout"
                onClick={() => setCheckoutOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="checkout-scroll-content" role="region" aria-label="Checkout form" tabIndex={0}>
            <p className="checkout-intro">
              We’ll use your WhatsApp number to confirm your order and delivery
              updates.
            </p>
            {Object.keys(checkoutErrors).length > 0 && (
              <div className="checkout-validation-summary" role="alert">
                <strong>Complete the required details</strong>
                <span>
                  {checkoutErrors.name ||
                    checkoutErrors.email ||
                    checkoutErrors.phone ||
                    checkoutErrors.pickupHub ||
                    checkoutErrors.address ||
                    checkoutErrors.pincode}
                </span>
              </div>
            )}
            <div className="checkout-grid">
              <label>
                Customer name <span className="required-mark">Required</span>
                <input
                  ref={checkoutNameRef}
                  value={checkoutForm.name}
                  onChange={(event) => {
                    setCheckoutForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }));
                    clearCheckoutError("name");
                  }}
                  placeholder="Your full name"
                  aria-invalid={Boolean(checkoutErrors.name)}
                  aria-describedby={
                    checkoutErrors.name ? "checkout-name-error" : undefined
                  }
                  required
                />
                {checkoutErrors.name && (
                  <small
                    className="checkout-field-error"
                    id="checkout-name-error"
                  >
                    {checkoutErrors.name}
                  </small>
                )}
              </label>
              <label>
                WhatsApp number <span className="required-mark">Required</span>
                <input
                  ref={checkoutPhoneRef}
                  type="tel"
                  value={checkoutForm.phone}
                  onChange={(event) => {
                    setCheckoutForm((current) => ({
                      ...current,
                      phone: event.target.value,
                    }));
                    clearCheckoutError("phone");
                  }}
                  placeholder="+91 98765 43210"
                  aria-invalid={Boolean(checkoutErrors.phone)}
                  aria-describedby={
                    checkoutErrors.phone ? "checkout-phone-error" : undefined
                  }
                  required
                />
                {checkoutErrors.phone && (
                  <small
                    className="checkout-field-error"
                    id="checkout-phone-error"
                  >
                    {checkoutErrors.phone}
                  </small>
                )}
              </label>
              <label>
                Email address <span className="required-mark">Required</span>
                <input
                  ref={checkoutEmailRef}
                  type="email"
                  value={checkoutForm.email}
                  onChange={(event) => {
                    setCheckoutForm((current) => ({
                      ...current,
                      email: event.target.value,
                    }));
                    clearCheckoutError("email");
                  }}
                  placeholder="you@example.com"
                  autoComplete="email"
                  aria-invalid={Boolean(checkoutErrors.email)}
                  aria-describedby={
                    checkoutErrors.email ? "checkout-email-error" : undefined
                  }
                  required
                />
                {checkoutErrors.email && (
                  <small
                    className="checkout-field-error"
                    id="checkout-email-error"
                  >
                    {checkoutErrors.email}
                  </small>
                )}
              </label>
              <div className="checkout-fulfillment checkout-wide">
                <p className="field-label">
                  How would you like to receive your order?
                </p>
                <div className="fulfillment-options">
                  <label>
                    <input
                      type="radio"
                      name="fulfillment-method"
                      checked={fulfillmentMethod === "delivery"}
                      onChange={() => {
                        setFulfillmentMethod("delivery");
                        clearCheckoutError("pickupHub");
                      }}
                    />{" "}
                    <span>
                      Home delivery<small>Delivery in 4–6 working days</small>
                    </span>
                  </label>
                  <label className={!pickupHubs.length ? "disabled" : ""}>
                    <input
                      type="radio"
                      name="fulfillment-method"
                      checked={fulfillmentMethod === "pickup"}
                      onChange={() => {
                        setFulfillmentMethod("pickup");
                        clearCheckoutError("address");
                        if (!selectedPickupHubId && pickupHubs[0])
                          setSelectedPickupHubId(pickupHubs[0].id);
                      }}
                      disabled={!pickupHubs.length}
                    />{" "}
                    <span>
                      Pick up from a hub
                      <small>
                        {pickupHubs.length
                          ? "No delivery charges."
                          : "Add a hub in Admin → Hub to enable pickup."}
                      </small>
                    </span>
                  </label>
                </div>
              </div>
              {fulfillmentMethod === "pickup" && pickupHubs.length > 0 && (
                <label className="checkout-wide pickup-hub-select">
                  Pickup hub <span className="required-mark">Required</span>
                  <select
                    ref={checkoutPickupHubRef}
                    value={selectedPickupHubId}
                    onChange={(event) => {
                      setSelectedPickupHubId(event.target.value);
                      clearCheckoutError("pickupHub");
                    }}
                    aria-invalid={Boolean(checkoutErrors.pickupHub)}
                    aria-describedby={
                      checkoutErrors.pickupHub
                        ? "checkout-hub-error"
                        : undefined
                    }
                  >
                    <option value="">Select a pickup hub</option>
                    {pickupHubs.map((hub) => (
                      <option key={hub.id} value={hub.id}>
                        {hub.name} · {hub.place}
                      </option>
                    ))}
                  </select>
                  {checkoutErrors.pickupHub && (
                    <small
                      className="checkout-field-error"
                      id="checkout-hub-error"
                    >
                      {checkoutErrors.pickupHub}
                    </small>
                  )}
                  <small className="pickup-hub-details">
                    {selectedPickupHub
                      ? `${selectedPickupHub.name} · ${selectedPickupHub.place}`
                      : "Choose where you will collect your order."}
                  </small>
                </label>
              )}
              {fulfillmentMethod === "delivery" && (
                <>
                  <label className="checkout-wide">
                    Delivery address{" "}
                    <span className="required-mark">Required</span>
                    <input
                      ref={checkoutAddressRef}
                      value={checkoutForm.address}
                      onChange={(event) => {
                        setCheckoutForm((current) => ({
                          ...current,
                          address: event.target.value,
                        }));
                        clearCheckoutError("address");
                      }}
                      placeholder="House number, street, area, city"
                      autoComplete="street-address"
                      aria-invalid={Boolean(checkoutErrors.address)}
                      aria-describedby={
                        checkoutErrors.address
                          ? "checkout-address-error"
                          : undefined
                      }
                      required
                    />
                    {checkoutErrors.address && (
                      <small
                        className="checkout-field-error"
                        id="checkout-address-error"
                      >
                        {checkoutErrors.address}
                      </small>
                    )}
                  </label>
                  <label>
                    Nearby landmark{" "}
                    <span className="required-mark">Required</span>
                    <input
                      value={checkoutForm.landmark}
                      maxLength={100}
                      required
                      onChange={(event) => {
                        setCheckoutForm((current) => ({
                          ...current,
                          landmark: event.target.value,
                        }));
                        clearCheckoutError("landmark");
                      }}
                      placeholder="Nearby shop, school or building"
                      aria-invalid={Boolean(checkoutErrors.landmark)}
                      aria-describedby={
                        checkoutErrors.landmark
                          ? "checkout-landmark-error"
                          : undefined
                      }
                    />
                    {checkoutErrors.landmark && (
                      <small
                        className="checkout-field-error"
                        id="checkout-landmark-error"
                      >
                        {checkoutErrors.landmark}
                      </small>
                    )}
                  </label>
                  <label>
                    Delivery pincode{" "}
                    <span className="required-mark">Required</span>
                    <input
                      ref={checkoutPincodeRef}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      value={checkoutForm.pincode}
                      onChange={(event) => {
                        setCheckoutForm((current) => ({
                          ...current,
                          pincode: event.target.value
                            .replace(/\D/g, "")
                            .slice(0, 6),
                        }));
                        clearCheckoutError("pincode");
                      }}
                      placeholder="673602"
                      autoComplete="postal-code"
                      aria-invalid={Boolean(checkoutErrors.pincode)}
                      aria-describedby={
                        checkoutErrors.pincode
                          ? "checkout-pincode-error"
                          : undefined
                      }
                      required
                    />
                    {checkoutErrors.pincode && (
                      <small
                        className="checkout-field-error"
                        id="checkout-pincode-error"
                      >
                        {checkoutErrors.pincode}
                      </small>
                    )}
                  </label>
                </>
              )}
              <div className="checkout-payment checkout-wide">
                <p className="field-label">Payment method</p>
                <div className="fulfillment-options">
                  {paymentSettings.online && (
                    <label>
                      <input
                        type="radio"
                        name="payment-method"
                        checked={paymentMethod === "online"}
                        onChange={() => setPaymentMethod("online")}
                      />{" "}
                      <span>
                        Pay online
                        <small>
                          {process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_LOCAL_RAZORPAY_TEST === "1" ? "Razorpay Test Mode · No real money" : <>Secure payment through {paymentSettings.provider}</>}
                        </small>
                      </span>
                    </label>
                  )}
                  {paymentSettings.cod && (
                    <label>
                      <input
                        type="radio"
                        name="payment-method"
                        checked={paymentMethod === "cod"}
                        onChange={() => setPaymentMethod("cod")}
                      />{" "}
                      <span>
                        Cash on delivery
                        <small>
                          {codTotal > 0
                            ? `Pay on arrival · ${formatINR(codTotal)} COD charge`
                            : "Pay when your order arrives"}
                        </small>
                      </span>
                    </label>
                  )}
                </div>
                {!paymentSettings.online && !paymentSettings.cod && (
                  <small className="checkout-field-error">
                    No payment methods are available right now.
                  </small>
                )}
              </div>
              <div className="checkout-coupon checkout-wide">
                <label htmlFor="checkout-coupon-code">
                  Coupon code <span className="optional-mark">Optional</span>
                </label>
                <div className="coupon-entry">
                  <input
                    id="checkout-coupon-code"
                    value={couponInput}
                    onChange={(event) => {
                      setCouponInput(event.target.value.toUpperCase());
                      setSalesCouponCode("");
                      setValidatedCheckoutCouponCode("");
                      setAppliedCoupon(null);
                    }}
                    placeholder="Enter coupon code"
                    autoCapitalize="characters"
                  />
                  <button
                    className="button button-light"
                    type="button"
                    onClick={applyCoupon}
                  >
                    Apply
                  </button>
                </div>
                {appliedCheckoutCouponCode && (
                  <p className="coupon-success">
                    {appliedCheckoutCouponCode} applied{couponDiscount > 0 ? ` · ${formatINR(couponDiscount)} off` : " · the best eligible offer will apply"}
                  </p>
                )}
                {!onlineOffersReady && <p className="coupon-success" role="status">Checking current offers before checkout…</p>}
              </div>
            </div>
            {bogoDiscount > 0 && (
              <div className="checkout-total coupon-total">
                <span>{onlineOffer.offerName || bogoOfferLabel} discount</span>
                <strong>−{formatINR(bogoDiscount)}</strong>
              </div>
            )}
            {couponDiscount > 0 && (
              <div className="checkout-total coupon-total">
                <span>Coupon discount</span>
                <strong>−{formatINR(couponDiscount)}</strong>
              </div>
            )}
            <div className="checkout-total">
              <span>
                {fulfillmentMethod === "pickup" ? "Pickup" : onlineOffer.offerId && bogoDiscount === 0 && couponDiscount === 0 ? `${onlineOffer.offerName} · Delivery` : "Delivery"}
              </span>
              <strong>
                {fulfillmentMethod === "pickup"
                  ? "Free"
                  : deliveryTotal > 0
                    ? formatINR(deliveryTotal)
                    : "Free"}
              </strong>
            </div>
            {codTotal > 0 && (
              <div className="checkout-total">
                <span>COD charge</span>
                <strong>{formatINR(codTotal)}</strong>
              </div>
            )}
            <div className="checkout-total">
              <span>Order total</span>
              <strong>{formatINR(orderTotal)}</strong>
            </div>
            <div className="checkout-actions">
              <button
                className="button button-dark"
                type="button"
                onClick={submitCheckout}
                disabled={isPaying || !onlineOffersReady}
              >
                {isPaying
                  ? paymentMethod === "cod"
                    ? "Confirming COD…"
                    : "Opening payment…"
                  : paymentMethod === "cod"
                    ? "Place COD order"
                    : "Pay securely"}{" "}
                <span>↗</span>
              </button>
              <button
                className="save-text"
                type="button"
                onClick={() => { setCheckoutOpen(false); openCart(); }}
                disabled={isPaying || !onlineOffersReady}
              >
                Back to cart
              </button>
            </div>
            {isPaying && (
              <p className="checkout-payment-status" role="status">
                {paymentMethod === "cod"
                  ? "Saving your COD order and preparing the shipment…"
                  : "Saving your order and opening secure payment…"}
              </p>
            )}
            </div>
          </section>
        </div>
      )}

      {quickProduct && (
        <div className="drawer-backdrop" onClick={closeQuickProduct}>
          <div
            className="quick-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close quick view"
              onClick={closeQuickProduct}
            >
              ×
            </button>
            <div
              className="quick-image"
              onClick={() =>
                setZoomedImage({
                  src:
                    quickProductImageOverride ||
                    selectedVariant?.image ||
                    quickProduct.image,
                  alt: selectedVariant?.name
                    ? `${quickProduct.name} - ${selectedVariant.name}`
                    : quickProduct.name,
                  adjustments: quickProductImageOverride
                    ? undefined
                    : selectedVariant?.adjustments ||
                      quickProduct.imageAdjustments,
                })
              }
              title="Click to zoom"
            >
              <img
                src={
                  localPreviewImageSource(quickProductImageOverride ||
                  selectedVariant?.image ||
                  quickProduct.image || undefined)
                }
                alt={
                  selectedVariant?.name
                    ? `${quickProduct.name} - ${selectedVariant.name}`
                    : quickProduct.name
                }
                style={imageAdjustmentStyle(
                  quickProductImageOverride
                    ? undefined
                    : selectedVariant?.adjustments ||
                        quickProduct.imageAdjustments,
                )}
              />
            </div>
            <div className="quick-copy">
              <p className="eyebrow">{quickProduct.category}</p>
              <h2>{quickProduct.name}</h2>
              <div className="price-row">
                {quickProductPriceAvailable ? <>
                  <span>{formatINR(websiteProductOffer(onlineSalesPromotions, { productId: quickProduct.sku || quickProduct.id, category: quickProduct.category, price: quickProduct.price }, onlineOfferTime).price)}</span>
                  {(websiteProductOffer(onlineSalesPromotions, { productId: quickProduct.sku || quickProduct.id, category: quickProduct.category, price: quickProduct.price }, onlineOfferTime).name ? quickProduct.price : getComparePrice(quickProduct)) > websiteProductOffer(onlineSalesPromotions, { productId: quickProduct.sku || quickProduct.id, category: quickProduct.category, price: quickProduct.price }, onlineOfferTime).price &&
                    <del>{formatINR(websiteProductOffer(onlineSalesPromotions, { productId: quickProduct.sku || quickProduct.id, category: quickProduct.category, price: quickProduct.price }, onlineOfferTime).name ? quickProduct.price : getComparePrice(quickProduct))}</del>}
                </> : <span>Price unavailable</span>}
              </div>
              {getProductVariantType(quickProduct) === "normal" &&
              quickProduct.variants?.length ? (
                <div className="variant-picker">
                  <span>Choose colour / series / model</span>
                  <div>
                    {quickProduct.variants.map((variant, index) => {
                      const variantStock = getVariantStock(
                        quickProduct,
                        variant,
                      );
                      return (
                        <button
                          key={`${quickProduct.id}-${variant.name || index}`}
                          disabled={variantStock <= 0}
                          className={`${selectedVariant?.name === variant.name && selectedVariant?.image === variant.image ? "active" : ""} ${variantStock <= 0 ? "sold-out" : ""}`}
                          onClick={() => {
                            setQuickProductImageOverride(null);
                            setSelectedVariant(variant);
                          }}
                        >
                          <img
                            src={localPreviewImageSource(variant.image || quickProduct.image)}
                            alt=""
                            style={imageAdjustmentStyle(variant.adjustments)}
                          />
                          <span>
                            {variant.name || `Option ${index + 1}`} ·{" "}
                            {variantStock > 0
                              ? `${variantStock} available`
                              : "Sold out"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {getProductVariantType(quickProduct) === "size" &&
              getProductSizes(quickProduct).length ? (
                <div className="size-picker">
                  <span>Choose size</span>
                  <div>
                    {getProductSizes(quickProduct).map((size) => {
                      const sizeVariant = getSizeVariant(quickProduct, size);
                      const stock = getSelectionStock(
                        quickProduct,
                        selectedVariant,
                        size,
                      );
                      return (
                        <button
                          type="button"
                          key={size}
                          disabled={stock <= 0}
                          className={`${selectedSize === size ? "active" : ""} ${stock <= 0 ? "sold-out" : ""}`}
                          onClick={() => {
                            setQuickProductImageOverride(null);
                            setSelectedSize(size);
                          }}
                        >
                          {sizeVariant?.image ? (
                            <img src={localPreviewImageSource(sizeVariant.image)} alt="" />
                          ) : null}
                          Size {size} ·{" "}
                          {stock > 0 ? `${stock} available` : "Sold out"}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {quickProductPriceAvailable && quickOffers.length > 0 && (
                <div className="storefront-promotion-picker">
                  <span className="promotion-picker-label">
                    Special offer available
                  </span>
                  <div className="storefront-promotion-tabs">
                    {quickOffers.map((offer) => (
                      <button
                        key={offer.id}
                        className={
                          activeQuickOffer?.id === offer.id ? "active" : ""
                        }
                        onClick={() => {
                          setSelectedPromotion(offer);
                          setSelectedFreeSelections([]);
                          setSelectedBundleSelections([]);
                        }}
                      >
                        {offerTypeLabel(offer)}
                      </button>
                    ))}
                  </div>
                  {activeQuickOffer?.type === "bundle" ? (
                    <div className="promotion-selection-panel">
                      <strong>
                        Select Any {activeQuickOffer.bundleQuantity} Items for ₹
                        {activeQuickOffer.fixedBundlePrice.toLocaleString(
                          "en-IN",
                        )}
                      </strong>
                      <small>
                        {selectedBundleSelections.length} of{" "}
                        {activeQuickOffer.bundleQuantity} selected · regular
                        prices are allocated proportionally
                      </small>
                      <div className="promotion-choice-grid">
                        {quickBundleChoices
                          .filter((selection) =>
                            isSelectionEligible(
                              activeQuickOffer,
                              selection,
                              "paid",
                            ),
                          )
                          .map((selection, index) => {
                            const product = products.find(
                              (item) => item.id === selection.productId,
                            );
                            const active = selectedBundleSelections.some(
                              (item) =>
                                selectionKey(item) === selectionKey(selection),
                            );
                            const stock = selection.stock || 0;
                            return (
                              <button
                                key={`${selectionKey(selection)}-${index}`}
                                disabled={
                                  stock <= 0 ||
                                  (!active &&
                                    selectedBundleSelections.length >=
                                      activeQuickOffer.bundleQuantity)
                                }
                                className={active ? "active" : ""}
                                onClick={() =>
                                  setSelectedBundleSelections((current) =>
                                    active
                                      ? current.filter(
                                          (item) =>
                                            selectionKey(item) !==
                                            selectionKey(selection),
                                        )
                                      : [...current, selection],
                                  )
                                }
                              >
                                <img
                                  src={
                                    localPreviewImageSource(product?.variants?.find(
                                      (variant) =>
                                        variant.name === selection.variantName,
                                    )?.image ||
                                    product?.image ||
                                    quickProduct.image)
                                  }
                                  alt=""
                                />
                                <span>
                                  {product?.name || quickProduct.name}
                                  {selection.variantName
                                    ? ` · ${selection.variantName}`
                                    : ""}
                                  <small>
                                    {stock > 0
                                      ? `${stock} available · ₹${(selection.price || 0).toLocaleString("en-IN")}`
                                      : "Out of stock"}
                                  </small>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                      <button
                        className="button button-dark full-width"
                        disabled={
                          selectedBundleSelections.length !==
                          activeQuickOffer.bundleQuantity
                        }
                        onClick={() => addPromotionToCart(activeQuickOffer)}
                      >
                        Add Bundle to Cart
                      </button>
                    </div>
                  ) : (
                    <div className="promotion-selection-panel">
                      <strong>
                        Select Your {activeQuickOffer?.freeQuantity || 1} Free
                        Variant
                        {(activeQuickOffer?.freeQuantity || 1) > 1 ? "s" : ""}
                      </strong>
                      <small>
                        {selectedFreeSelections.length} of{" "}
                        {activeQuickOffer?.freeQuantity || 1} selected · paid
                        item: {selectedVariant?.name || quickProduct.name}
                      </small>
                      <div className="promotion-choice-grid">
                        {quickFreeChoices
                          .filter((selection) =>
                            activeQuickOffer
                              ? isSelectionEligible(
                                  activeQuickOffer,
                                  selection,
                                  "free",
                                )
                              : true,
                          )
                          .map((selection, index) => {
                            const active = selectedFreeSelections.some(
                              (item) =>
                                selectionKey(item) === selectionKey(selection),
                            );
                            const stock = selection.stock || 0;
                            return (
                              <button
                                key={`${selectionKey(selection)}-${index}`}
                                disabled={
                                  stock <= 0 ||
                                  (!active &&
                                    selectedFreeSelections.length >=
                                      (activeQuickOffer?.freeQuantity || 1))
                                }
                                className={active ? "active" : ""}
                                onClick={() =>
                                  setSelectedFreeSelections((current) =>
                                    current.length >=
                                    (activeQuickOffer?.freeQuantity || 1)
                                      ? current.filter(
                                          (item, itemIndex) =>
                                            itemIndex !==
                                            current.findLastIndex(
                                              (item) =>
                                                selectionKey(item) ===
                                                selectionKey(selection),
                                            ),
                                        )
                                      : [...current, selection],
                                  )
                                }
                              >
                                <img
                                  src={
                                    localPreviewImageSource(quickProduct.variants?.find(
                                      (variant) =>
                                        variant.name === selection.variantName,
                                    )?.image || quickProduct.image)
                                  }
                                  alt=""
                                />
                                <span>
                                  {selection.variantName ||
                                    (selection.size
                                      ? `Size ${selection.size}`
                                      : quickProduct.name)}
                                  <small>
                                    {stock > 0
                                      ? `${stock} available`
                                      : "Out of stock"}{" "}
                                    · FREE
                                  </small>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                      <button
                        className="button button-dark full-width"
                        disabled={
                          selectedFreeSelections.length !==
                            (activeQuickOffer?.freeQuantity || 1) ||
                          selectedVariantStock <= 0
                        }
                        onClick={() =>
                          activeQuickOffer &&
                          addPromotionToCart(activeQuickOffer)
                        }
                      >
                        Add {offerTypeLabel(activeQuickOffer || quickOffers[0])}{" "}
                        to Cart
                      </button>
                    </div>
                  )}{" "}
                </div>
              )}
              {
                <div className="quick-actions">
                  <button
                    className="button button-dark full-width"
                    type="button"
                    disabled={selectedVariantStock <= 0 || !quickProductPriceAvailable}
                    onClick={() => {
                      addToCart(
                        quickProduct,
                        getProductVariantType(quickProduct) === "normal"
                          ? selectedVariant
                          : null,
                        getProductVariantType(quickProduct) === "size"
                          ? selectedSize
                          : null,
                      );
                    }}
                  >
                    {quickProductPriceAvailable
                      ? selectedVariantStock > 0 ? "Buy now" : "Sold out"
                      : "Price unavailable"}{" "}
                    <span>↗</span>
                  </button>
                </div>
              }
              <p>
                Designed to become part of your everyday ritual. Hand-finished
                in small batches with a soft, lasting glow.
              </p>
            </div>
          </div>
        </div>
      )}
      {zoomedImage && (
        <div
          className="drawer-backdrop image-zoom-backdrop"
          onClick={() => setZoomedImage(null)}
        >
          <section
            className="image-zoom-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Zoomed view of ${zoomedImage.alt}`}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="modal-close"
              onClick={() => setZoomedImage(null)}
              aria-label="Close image zoom"
            >
              ×
            </button>
            <img
              src={localPreviewImageSource(zoomedImage.src)}
              alt={zoomedImage.alt}
              style={imageAdjustmentStyle(zoomedImage.adjustments)}
            />
          </section>
        </div>
      )}

      {toast && (
        <div className="toast">
          {toast}
          <span>✦</span>
        </div>
      )}
    </main>
  );
}
