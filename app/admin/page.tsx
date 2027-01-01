"use client";
import { localPreviewImageSource } from "../../lib/local-preview-image";
import { resolveLocalOrderView } from "../../lib/local-order-view";
/* eslint-disable @next/next/no-img-element -- This static Vinext admin uses native catalog, barcode and printable images without a Next image-optimization server. */
import { revenueTrend, orderDistribution } from "./dashboard-presentation";
import { activeReportSales } from "../../lib/report-sales";
import { matchesAdminOrderSearch } from "../../lib/admin-order-search";
import { authoritativeRecords, dataCacheKey } from "../../lib/catalog/data-cache-key";
import { createDamageSaveTask, validateDamageFields, type DamageField } from "../../lib/product-damage";
import { legacyMumbaiVendor, selectDefaultPurchaseVendor } from "../../lib/purchase-vendors";
import { fetchPurchaseVendorProfiles } from "../../lib/purchase-vendors-client";
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/refs */

import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ErrorInfo, type FocusEvent } from "react";
import Link from "next/link";
import {
  ArrowUpRight, Banknote, Boxes, CalendarDays, ChartNoAxesColumn, CreditCard, Eye,
  House, LayoutDashboard, Megaphone, Menu, Package, Pencil, Printer, QrCode,
  ReceiptText, RotateCcw, Search, Settings, ShoppingBag, SlidersHorizontal,
  Tag, Trash2, Truck, UserRoundPlus, UsersRound, Wallet, X,
} from "lucide-react";
import { commitAtomicPosSale, readPendingPosSale, type PosSaleResult } from "../../lib/pos-sale-client";
import { isValidIndianMobileNumber, isValidPhoneNumber, normalizeIndianMobileNumber, sanitizePhoneInput } from "../../lib/indian-mobile-number";
import DelhiveryPickupSelect from "./DelhiveryPickupSelect";
import PosSaleCompleteDialog from "./PosSaleCompleteDialog";
import OffersDashboard from "./OffersManager";
import { evaluateSalesPromotions, type SalesPromotion } from "../../lib/sales-promotions";
import { loadSalesPromotions } from "../../lib/sales-promotions-store";
import { websitePromotionClock } from "../../lib/website-sales-promotions";
import { isPosOrder, orderNeedsDelivery } from "../../lib/order-fulfillment";
import { createReportWorkbook } from "../../lib/report-workbook";
import { createProductCategoryResolver, isCategoryNameAvailable, mergeCatalogCategories } from "../../lib/catalog-categories";
import {
  matchesProductSupplierFilter,
  productHasVariantsForFilter,
  supplierAssignmentsFromPurchases,
  supplierFilterKey,
  supplierOptionsForProducts,
} from "../../lib/product-supplier-filter";
import {
  fetchCatalogCategories,
  fetchCatalogProducts,
  fetchStoreOrders,
  fetchStoreSetting,
  fetchStoreSettings,
  inferLegacyCategorySections,
  isSupabaseReady,
  removeCatalogCategory,
  removeCatalogProduct,
  renameCatalogCategory,
  saveCatalogCategory,
  saveCatalogProduct,
  saveStoreOrders,
  saveStoreSetting,
  subscribeToCatalogProducts,
  subscribeToStoreSetting,
  updateCatalogProductVisibility,
  updateCatalogProductBarcode,
  type CatalogAgent,
  type CatalogProduct,
  type ProductVariantType,
  uploadStoreImage,
} from "../../lib/supabase/catalog";
import { defaultBillDesignSettings, printOrderBill, type BillDesignSettings } from "../../lib/order-bill";
import { printProductBarcode, printProductBarcodes } from "../../lib/barcode-printer";
import { supabase } from "../../lib/supabase/client";
import { adminApiFetch, usesExternalSiteApi } from "../../lib/site-api-client";
import { browserLocalStorage, flushBrowserStorage, prepareBrowserStorage } from "../../lib/browser-storage";
import type { CustomerCancellationRecord } from "../../lib/customer-cancellation";
import {
  defaultPromotionForm,
  isPromotionLive,
  offerTypeLabel,
  normalizePromotionOffer,
  promotionStorageKey,
  type PromotionOffer,
  type PromotionOfferStatus,
  type PromotionSelection,
} from "../../lib/promotional-offers";
import { parseMoneyValue, refundAmountForLineQuantity, returnReasons, summarizeReturnableOrder, type ReturnOrderSummary, type WalkInReturnRecord } from "../../lib/walk-in-returns";
import { onlineRefundChoices, selectOnlineRefundItems, type OnlineRefundSelection } from "../../lib/online-refund-selection";
import { getOnlineReturnEligibility } from "../../lib/return-policy";
import { approveReturn, inspectReturn, receiveReturn, returnReadyForResolution, verifyReturnShipment, type ReturnJourney } from "../../lib/return-journey";
import type { ProductPriceMode, ProductPricingRule } from "../../lib/product-pricing";
import "../globals.css";
import "../brand-polish.css";
import "./admin.css";
import "./admin-polish.css";
import "./admin-workspace.css";
import AdminVendorsWorkspace from "./vendors-workspace";
import { AdminInstallButton } from "./admin-install";
import PurchaseEntryWorkspace from "./PurchaseEntryWorkspace";
import AccountsWorkspace from "./AccountsWorkspace";
import PurchaseOrdersWorkspace from "./PurchaseOrdersWorkspace.client";
import InventoryWorkspace from "./InventoryWorkspace";
import ManualStockEntry, { type SavedStock } from "./ManualStockEntry";
import { buildInventoryRows, inventoryProductBuckets } from "../../lib/inventory-ledger";

const isLocalTestPreview = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test";
const isLocalManualCodPayout = isLocalTestPreview && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "production-snapshot";
const codPayoutModeLabel = isLocalManualCodPayout ? "Test Mode" : "Live Mode";

function CopyablePayoutDetail({ label, value }: { label: string; value: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState<"" | "copied" | "selected">("");
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setCopyStatus("copied");
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setCopyStatus("selected");
    }
  };
  return <div className="manual-cod-copy-row">
    <label>{label}<input ref={inputRef} type="text" readOnly value={value} onFocus={(event) => event.currentTarget.select()} /></label>
    <button className="module-secondary" type="button" onClick={() => void copy()}>Copy {label}</button>
    <output role="status">{copyStatus === "copied" ? "Copied to clipboard" : copyStatus === "selected" ? "Selected — press Ctrl+C" : ""}</output>
  </div>;
}

let walkInReturnRequestSequence = 0;

const createWalkInReturnRequestId = (orderId: string, orderItemId: string, index: number) => {
  walkInReturnRequestSequence += 1;
  const token = globalThis.crypto?.randomUUID?.() || `fallback-${walkInReturnRequestSequence}`;
  return `walk-in-${orderId}-${orderItemId}-${token}-${index}`;
};

type AdminProduct = {
  name: string;
  sku: string;
  createdAt?: string;
  category: string;
  stock: number;
  price: string;
  cost: string;
  status: "Published" | "Draft" | "Low stock";
  customerVisible?: boolean;
  image: string;
  hoverImage?: string;
  compareAt?: number;
  barcode?: string;
  hsnCode?: string;
  billName?: string;
  supplierName?: string;
  description?: string;
  unit?: string;
  returnEligible?: boolean;
  weightedAverageCost?: number;
  weightedAverageQuantity?: number;
  gstRate?: number;
  markup?: number;
  priceMode?: ProductPriceMode;
  costWithGst?: string;
  sizes?: string[];
  sizeStock?: Record<string, number>;
  variants?: ProductVariant[];
  variantType?: ProductVariantType;
  imageAdjustments?: ImageAdjustments;
  hoverImageAdjustments?: ImageAdjustments;
};
type ProductFormErrorField = "new-name" | "new-hsn" | "new-barcode" | "edit-name" | "edit-hsn" | "edit-barcode";
type ImageAdjustments = { zoom: number; x: number; y: number; rotate: number };
type ProductDetails = Pick<AdminProduct, "description" | "unit" | "returnEligible">;
type ProductVariant = { name: string; size?: string; image: string; stock?: number; price?: number; adjustments?: ImageAdjustments };
type ProductImageAdjustments = {
  image?: ImageAdjustments;
  hoverImage?: ImageAdjustments;
  variants?: ImageAdjustments[];
};
type ProductDamageRecord = {
  id: string;
  sku: string;
  productName: string;
  quantity: number;
  reason: string;
  stockScope: string;
  createdAt: string;
};
type ProductDamageMap = Record<string, ProductDamageRecord[]>;
type MarketingKind = "Campaign" | "Coupon" | "Newsletter";
type MarketingStatus = "Active" | "Scheduled" | "Draft";
type MarketingRecord = {
  id: string;
  kind: MarketingKind;
  name: string;
  detail: string;
  status: MarketingStatus;
  code?: string;
  discount?: string;
  offerType?: "bogo";
  buyQuantity?: number;
  getQuantity?: number;
  eligibleProductIds?: string[];
};
type DateRange = "today" | "this-month" | "last-month" | "all-time" | "custom";
type ProductFilter = "all" | "low-stock" | "drafts";
type OrderDateFilter =
  | "today"
  | "this-week"
  | "this-month"
  | "all-time"
  | "custom";
type ReportView = "overview" | "sales" | "category" | "item" | "top-selling" | "inventory" | "orders" | "damaged";
type AdminPermission =
  | "Overview"
  | "Products"
  | "Purchase Entry"
  | "Accounts"
  | "Purchase Orders"
  | "Inventory"
  | "Product Image Scanner"
  | "POS"
  | "Categories"
  | "Collections"
   | "Orders"
   | "Cancelled orders"
   | "Refund requests"
   | "Customers"
  | "Agents"
  | "Offers"
  | "Homepage"
  | "Delivery charge"
  | "Hub"
  | "Reports"
  | "Announcement"
  | "Damaged Products"
  | "Settings"
  | "Vendors"
  | "Suppliers"
  | "Supplier Bills";
type SupplierStatus = "Active" | "Inactive";
type SupplierRecord = {
  id: string;
  name: string;
  createdAt?: string;
  isDefault?: boolean;
  contactPerson?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  billingAddress?: string;
  location?: string;
  state?: string;
  status?: SupplierStatus;
};
type SupplierFormValues = {
  name: string;
  contactPerson: string;
  countryCode: string;
  phone: string;
  email: string;
  gstin: string;
  billingAddress: string;
  location: string;
  status: SupplierStatus;
};
type WeightedAverageCost = { cost: number; quantity: number; updatedAt: string };
type PurchaseEntry = {
  id: string;
  supplierName: string;
  productSku: string;
  productName: string;
  category: string;
  entryAt: string;
  quantity: number;
  costPerUnit: number;
  total: number;
  notes: string;
  status: "Pending confirmation" | "Confirmed";
  confirmedAt?: string;
  weightedAverageCost?: number;
};
type ProductInitialQuantity = { createdAt: string; quantity: number };
type AdminRole = {
  id: string;
  name: string;
  title: string;
  permissions: AdminPermission[];
};
const allAdminPermissions: AdminPermission[] = [
  "Overview",
  "Products",
  "Purchase Entry",
  "Accounts",
  "Purchase Orders",
  "Inventory",
  "Product Image Scanner",
  "POS",
  "Categories",
  "Collections",
  "Orders",
  "Cancelled orders",
  "Refund requests",
  "Customers",
  "Agents",
  "Offers",
  "Homepage",
  "Delivery charge",
  "Hub",
  "Reports",
  "Announcement",
  "Damaged Products",
  "Settings",
  "Vendors",
  "Suppliers",
  "Supplier Bills",
];
const defaultAdminRoles: AdminRole[] = [
  { id: "vestano", name: "Vestano", title: "Super admin", permissions: allAdminPermissions },
];

const adminProducts: AdminProduct[] = [];
const adminPlaceholderImage = "";
const demoProductNames = new Set([
  "aurora drop earrings",
  "solstice tennis necklace",
  "muse sculpted cuff",
  "orbital pearl ring",
]);
const isDemoProduct = (product: { name?: string; sku?: string }) =>
  demoProductNames.has(String(product.name ?? "").trim().toLowerCase()) ||
  /^LST-(AUR|SOL|MUS|ORB)-\d+$/i.test(String(product.sku ?? ""));
const defaultHeroImage = "";
const defaultCategoryImages: Record<string, string> = {};
const defaultHeroSlides: string[] = [];
const defaultHeroSlideDuration = 5.2;
const defaultDeliveryCharge = { enabled: false, amount: 99, freeAboveEnabled: false, freeAbove: 999 };
type PaymentSettings = { online: boolean; cod: boolean; provider: string; codCharge: number };
const defaultPaymentSettings: PaymentSettings = { online: true, cod: true, provider: "Razorpay", codCharge: 0 };
type RefundRequestStatus = "Requested" | "Approved" | "Rejected" | "Refunded" | "Delivered";
type ReturnRequestKind = "Return" | "Exchange";
type ExchangeDeliveryDetails = {
  recipientName: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
};
type ExchangeRequestDetails = {
  reason: string;
  reasonNote?: string;
  replacement?: {
    key: string;
    productId: string;
    productName: string;
    variantName: string;
    size: string;
    image: string;
    stock: number;
  };
  evidenceImages?: string[];
};
type ExchangeShipment = {
  status: "pending" | "created" | "failed";
  awb?: string;
  trackingUrl?: string;
  weightGrams?: number;
  pickupLocation?: string;
  pickupRequestStatus?: "pending" | "created" | "covered" | "failed";
  pickupRequestId?: string;
  pickupRequestDate?: string;
  pickupRequestTime?: string;
  pickupRequestError?: string;
  liveStatus?: string;
  liveStatusType?: string;
  liveStatusDate?: string;
  liveLocation?: string;
  lastTrackedAt?: string;
  error?: string;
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
  selection?: OnlineRefundSelection;
  selections?: OnlineRefundSelection[];
  requestedItemIds?: string[];
  requestedItems?: Array<{ orderItemId: string; quantity: number }>;
  refundReference?: string;
  refundProviderStatus?: string;
  exchangeDelivery?: ExchangeDeliveryDetails;
  exchangeDetails?: ExchangeRequestDetails;
  exchangeShipment?: ExchangeShipment;
  returnJourney?: ReturnJourney;
  codPayout?: { id: string; amountPaise: number; status: string; method: "UPI" | "Bank"; reference: string };
};
const parseExchangeDeliveryDetails = (value: unknown): ExchangeDeliveryDetails | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const details = value as Partial<ExchangeDeliveryDetails>;
  return {
    recipientName: typeof details.recipientName === "string" ? details.recipientName : "",
    phone: typeof details.phone === "string" ? details.phone : "",
    email: typeof details.email === "string" ? details.email : "",
    address: typeof details.address === "string" ? details.address : "",
    notes: typeof details.notes === "string" ? details.notes : "",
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
    weightGrams: Number.isFinite(Number(shipment.weightGrams)) ? Math.max(0, Math.round(Number(shipment.weightGrams))) : undefined,
    pickupLocation: typeof shipment.pickupLocation === "string" && shipment.pickupLocation.trim() ? shipment.pickupLocation.trim() : undefined,
    pickupRequestStatus: shipment.pickupRequestStatus === "pending" || shipment.pickupRequestStatus === "created" || shipment.pickupRequestStatus === "covered" || shipment.pickupRequestStatus === "failed" ? shipment.pickupRequestStatus : undefined,
    pickupRequestId: typeof shipment.pickupRequestId === "string" && shipment.pickupRequestId.trim() ? shipment.pickupRequestId.trim() : undefined,
    pickupRequestDate: typeof shipment.pickupRequestDate === "string" && shipment.pickupRequestDate.trim() ? shipment.pickupRequestDate.trim() : undefined,
    pickupRequestTime: typeof shipment.pickupRequestTime === "string" && shipment.pickupRequestTime.trim() ? shipment.pickupRequestTime.trim() : undefined,
    pickupRequestError: typeof shipment.pickupRequestError === "string" && shipment.pickupRequestError.trim() ? shipment.pickupRequestError.trim() : undefined,
    liveStatus: typeof shipment.liveStatus === "string" && shipment.liveStatus.trim() ? shipment.liveStatus.trim() : undefined,
    liveStatusType: typeof shipment.liveStatusType === "string" && shipment.liveStatusType.trim() ? shipment.liveStatusType.trim() : undefined,
    liveStatusDate: typeof shipment.liveStatusDate === "string" && shipment.liveStatusDate.trim() ? shipment.liveStatusDate.trim() : undefined,
    liveLocation: typeof shipment.liveLocation === "string" && shipment.liveLocation.trim() ? shipment.liveLocation.trim() : undefined,
    lastTrackedAt: typeof shipment.lastTrackedAt === "string" && shipment.lastTrackedAt.trim() ? shipment.lastTrackedAt.trim() : undefined,
    error: typeof shipment.error === "string" && shipment.error.trim() ? shipment.error.trim() : undefined,
  };
};
const parseExchangeRequestDetails = (value: unknown): ExchangeRequestDetails | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const details = value as Partial<ExchangeRequestDetails>;
  if (typeof details.reason !== "string" || !details.reason.trim()) return undefined;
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
    reason: details.reason,
    reasonNote: typeof details.reasonNote === "string" ? details.reasonNote : undefined,
    replacement,
    evidenceImages: Array.isArray(details.evidenceImages)
      ? details.evidenceImages.filter((image): image is string => typeof image === "string" && image.trim().length > 0).slice(0, 3)
      : undefined,
  };
};
const parseRefundRequests = (value: string | null | undefined): RefundRequest[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((request): request is Partial<RefundRequest> => Boolean(request && typeof request === "object"))
      .map((request, index) => ({
        id: typeof request.id === "string" && request.id ? request.id : `refund-${index + 1}`,
        orderId: typeof request.orderId === "string" ? request.orderId : "",
        userId: typeof request.userId === "string" ? request.userId : "",
        customerName: typeof request.customerName === "string" ? request.customerName : "Customer",
        phone: typeof request.phone === "string" ? request.phone : "",
        amount: typeof request.amount === "string" ? request.amount : "₹0",
        status: (request.status === "Approved" || request.status === "Rejected" || request.status === "Refunded" || request.status === "Delivered" ? request.status : "Requested") as RefundRequestStatus,
        requestType: (request.requestType === "Exchange" ? "Exchange" : "Return") as ReturnRequestKind,
        reason: typeof request.reason === "string" ? request.reason : "Customer requested a refund",
        createdAt: typeof request.createdAt === "string" ? request.createdAt : new Date().toISOString(),
        updatedAt: typeof request.updatedAt === "string" ? request.updatedAt : undefined,
        selection: request.selection && typeof request.selection.orderItemId === "string" && Number.isFinite(request.selection.quantity)
          ? request.selection
          : undefined,
        selections: Array.isArray(request.selections)
          ? request.selections.filter((selection): selection is OnlineRefundSelection => Boolean(selection && typeof selection.orderItemId === "string" && Number.isFinite(selection.quantity)))
          : undefined,
        requestedItemIds: Array.isArray(request.requestedItemIds)
          ? request.requestedItemIds.filter(
              (itemId): itemId is string =>
                typeof itemId === "string" && itemId.trim().length > 0,
            )
          : undefined,
        requestedItems: Array.isArray(request.requestedItems)
          ? request.requestedItems.filter(
              (item): item is { orderItemId: string; quantity: number } =>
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
        refundReference: typeof request.refundReference === "string" ? request.refundReference : undefined,
        refundProviderStatus: typeof request.refundProviderStatus === "string" ? request.refundProviderStatus : undefined,
        exchangeDelivery: parseExchangeDeliveryDetails(request.exchangeDelivery),
        exchangeDetails: parseExchangeRequestDetails(request.exchangeDetails),
        exchangeShipment: parseExchangeShipment(request.exchangeShipment),
        returnJourney: request.returnJourney && typeof request.returnJourney === "object" &&
          typeof request.returnJourney.returnId === "string" &&
          typeof request.returnJourney.approvedAt === "string" &&
          typeof request.returnJourney.dispatchDeadline === "string"
          ? request.returnJourney : undefined,
        codPayout: request.codPayout && /^pout_[A-Za-z0-9]+$/.test(request.codPayout.id)
          ? request.codPayout : undefined,
      }))
      .filter((request) => request.orderId && request.userId);
  } catch {
    return [];
  }
};
const parsePaymentSettings = (value: unknown): PaymentSettings => {
  if (!value || typeof value !== "object") return defaultPaymentSettings;
  const parsed = value as Partial<PaymentSettings>;
  return {
    online: typeof parsed.online === "boolean" ? parsed.online : defaultPaymentSettings.online,
    cod: typeof parsed.cod === "boolean" ? parsed.cod : defaultPaymentSettings.cod,
    provider: typeof parsed.provider === "string" && parsed.provider.trim() ? parsed.provider.trim() : defaultPaymentSettings.provider,
    codCharge: Math.max(0, Number.isFinite(parsed.codCharge) ? Number(parsed.codCharge) : defaultPaymentSettings.codCharge),
  };
};
type PickupHub = { id: string; name: string; place: string };
const defaultPickupHubs: PickupHub[] = [];
const localSuppliersKey = "fanzzy-suppliers";
const localPurchaseEntriesKey = "fanzzy-purchase-entries";
const localWeightedAverageCostsKey = "fanzzy-weighted-average-costs-v1";
const weightedAverageCostsSettingKey = "weightedAverageCostsV1";
const localProductInitialQuantitiesKey = "fanzzy-product-initial-quantities-v5";
const preferredDefaultSupplierName = "Thrissur bill";
const thrissurMarginPercentage = 50;
const vendorCountryCodes = [
  { code: "+91", label: "India (+91)" },
  { code: "+1", label: "United States / Canada (+1)" },
  { code: "+44", label: "United Kingdom (+44)" },
  { code: "+61", label: "Australia (+61)" },
  { code: "+65", label: "Singapore (+65)" },
  { code: "+971", label: "United Arab Emirates (+971)" },
];
const isValidVendorPhone = (value: string) => /^\d{10}$/.test(value);
const splitVendorPhone = (value: string) => {
  const digits = String(value || "").replace(/\D/g, "");
  const country = vendorCountryCodes
    .slice()
    .sort((a, b) => b.code.length - a.code.length)
    .find((option) => digits.startsWith(option.code.slice(1)) && digits.length > 10);
  return {
    countryCode: country?.code || "+91",
    phone: country ? digits.slice(country.code.length - 1) : digits.slice(-10),
  };
};
const emptySupplierForm = (): SupplierFormValues => ({
  name: "",
  contactPerson: "",
  countryCode: "+91",
  phone: "",
  email: "",
  gstin: "",
  billingAddress: "",
  location: "",
  status: "Active",
});
const parseSupplierRecords = (value: string | null | undefined): SupplierRecord[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((supplier): supplier is Partial<SupplierRecord> => Boolean(supplier && typeof supplier === "object"))
      .map((supplier, index) => ({
        id: typeof supplier.id === "string" && supplier.id ? supplier.id : `supplier-${index + 1}`,
        name: typeof supplier.name === "string" ? supplier.name.trim() : "",
        createdAt: typeof supplier.createdAt === "string" ? supplier.createdAt : undefined,
        isDefault: supplier.isDefault === true,
        contactPerson: typeof supplier.contactPerson === "string" ? supplier.contactPerson.trim() : "",
        phone: typeof supplier.phone === "string" ? supplier.phone.trim() : "",
        email: typeof supplier.email === "string" ? supplier.email.trim() : "",
        gstin: typeof supplier.gstin === "string" ? supplier.gstin.trim() : "",
        billingAddress: typeof supplier.billingAddress === "string" ? supplier.billingAddress.trim() : "",
        location: typeof supplier.location === "string" ? supplier.location.trim() : typeof supplier.state === "string" ? supplier.state.trim() : "",
        status: supplier.status === "Inactive" ? "Inactive" as const : "Active" as const,
      }))
      .filter((supplier) => supplier.name);
  } catch {
    return [];
  }
};
const persistSuppliers = (suppliers: SupplierRecord[]) => {
  if (typeof window === "undefined") return;
  browserLocalStorage.setItem(localSuppliersKey, JSON.stringify(suppliers));
  window.dispatchEvent(new Event("fanzzy-suppliers-updated"));
};
const parsePurchaseEntries = (value: string | null | undefined): PurchaseEntry[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const entry = item as Partial<PurchaseEntry>;
      const quantity = Number(entry.quantity);
      const costPerUnit = Number(entry.costPerUnit);
      if (!entry.id || !entry.supplierName || !entry.productSku || !entry.productName || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(costPerUnit)) return [];
      return [{
        id: String(entry.id),
        supplierName: String(entry.supplierName),
        productSku: String(entry.productSku),
        productName: String(entry.productName),
        category: String(entry.category || "Uncategorised"),
        entryAt: String(entry.entryAt || new Date().toISOString()),
        quantity: Math.floor(quantity),
        costPerUnit,
        total: Number.isFinite(Number(entry.total)) ? Number(entry.total) : Math.floor(quantity) * costPerUnit,
        notes: String(entry.notes || ""),
        status: entry.status === "Pending confirmation" ? "Pending confirmation" : "Confirmed",
        confirmedAt: typeof entry.confirmedAt === "string" ? entry.confirmedAt : undefined,
        weightedAverageCost: Number.isFinite(Number(entry.weightedAverageCost)) ? Number(entry.weightedAverageCost) : undefined,
      }];
    });
  } catch {
    return [];
  }
};
const persistPurchaseEntries = (entries: PurchaseEntry[]) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(localPurchaseEntriesKey, JSON.stringify(entries));
  } catch {
    // Keep shared storage available when the local cache is full.
  }
  window.dispatchEvent(new Event("fanzzy-purchase-entries-updated"));
};
const parseWeightedAverageCosts = (value: string | null | undefined): Record<string, WeightedAverageCost> => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, Partial<WeightedAverageCost>>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([sku, record]) => {
      const cost = Number(record?.cost);
      const quantity = Math.floor(Number(record?.quantity));
      if (!sku || !Number.isFinite(cost) || cost < 0 || !Number.isFinite(quantity) || quantity < 1) return [];
      return [[sku, { cost, quantity, updatedAt: typeof record?.updatedAt === "string" ? record.updatedAt : new Date().toISOString() }]];
    }));
  } catch {
    return {};
  }
};
const persistWeightedAverageCosts = (costs: Record<string, WeightedAverageCost>) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(localWeightedAverageCostsKey, JSON.stringify(costs));
  } catch {
    // The local test database remains the source of truth when the browser cache is full.
  }
  window.dispatchEvent(new Event("fanzzy-weighted-costs-updated"));
};
const parseProductInitialQuantities = (value: string | null | undefined): Record<string, ProductInitialQuantity> => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, Partial<ProductInitialQuantity>>;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([sku, item]) => {
      const quantity = Number(item?.quantity);
      if (!sku || !item?.createdAt || !Number.isFinite(quantity) || quantity < 0) return [];
      return [[sku, { createdAt: String(item.createdAt), quantity: Math.floor(quantity) }]];
    }));
  } catch {
    return {};
  }
};
const persistProductInitialQuantities = (quantities: Record<string, ProductInitialQuantity>) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(localProductInitialQuantitiesKey, JSON.stringify(quantities));
  } catch {
    // Keep the shared setting available when the local cache is full.
  }
};
const rememberProductInitialQuantity = async (sku: string, createdAt: string, quantity: number) => {
  const remote = await fetchStoreSetting("productInitialQuantitiesV5");
  const stored = remote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localProductInitialQuantitiesKey) : null);
  const quantities = parseProductInitialQuantities(stored);
  if (quantities[sku]) return;
  const next = { ...quantities, [sku]: { createdAt, quantity: Math.max(0, Math.floor(quantity)) } };
  persistProductInitialQuantities(next);
  await saveStoreSetting("productInitialQuantitiesV5", JSON.stringify(next));
};
const ensurePreferredSupplier = (suppliers: SupplierRecord[]) => {
  const preferredSupplier = suppliers.find(
    (supplier) => supplier.name.toLowerCase() === preferredDefaultSupplierName.toLowerCase(),
  );
  if (preferredSupplier) {
    if (suppliers.some((supplier) => supplier.isDefault)) return { suppliers, changed: false };
    return {
      suppliers: suppliers.map((supplier) => ({
        ...supplier,
        isDefault: supplier.id === preferredSupplier.id,
      })),
      changed: true,
    };
  }
  return { suppliers, changed: false };
};
const parseAdminPickupHubs = (value: string | null | undefined): PickupHub[] => {
  if (!value) return defaultPickupHubs;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return defaultPickupHubs;
    return parsed
      .filter((hub): hub is Partial<PickupHub> => Boolean(hub && typeof hub === "object"))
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
const formatAdminCurrency = (value: number) => `₹${Math.max(0, Math.round(value)).toLocaleString("en-IN")}`;
const formatPosPaymentCurrency = (value: number) => {
  const amount = Math.max(0, Math.round(value * 100) / 100);
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const formatPosOrderDate = (value?: string) => {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};
const razorpayPaymentDashboardUrl = (paymentId: string) =>
  `https://dashboard.razorpay.com/app/payments/${encodeURIComponent(paymentId)}?init_page=Payments`;
const defaultMarketingRecords: MarketingRecord[] = [];
const defaultImageAdjustments: ImageAdjustments = { zoom: 1, x: 0, y: 0, rotate: 0 };
const normalizeImageAdjustments = (value: unknown): ImageAdjustments => {
  const source = value && typeof value === "object" ? value as Partial<ImageAdjustments> : {};
  const numberOr = (candidate: unknown, fallback: number) =>
    typeof candidate === "number" && Number.isFinite(candidate) ? candidate : fallback;
  return {
    zoom: Math.min(2, Math.max(1, numberOr(source.zoom, 1))),
    x: Math.min(50, Math.max(-50, numberOr(source.x, 0))),
    y: Math.min(50, Math.max(-50, numberOr(source.y, 0))),
    rotate: Math.min(180, Math.max(-180, numberOr(source.rotate, 0))),
  };
};
const imageTransformStyle = (adjustments: ImageAdjustments) => {
  const safe = normalizeImageAdjustments(adjustments);
  const translation = safe.zoom - 1;
  return {
    objectFit: "cover" as const,
    objectPosition: "50% 50%",
    transform: `translate(${safe.x * translation}%, ${safe.y * translation}%) scale(${safe.zoom}) rotate(${safe.rotate}deg)`,
    transformOrigin: "center center",
  };
};
const hasImageAdjustments = (value?: ImageAdjustments) => {
  const adjustments = normalizeImageAdjustments(value);
  return adjustments.zoom !== 1 || adjustments.x !== 0 || adjustments.y !== 0 || adjustments.rotate !== 0;
};
function ImageAdjustmentPreview({
  src,
  alt,
  adjustments,
  onChange,
  onClick,
  enabled = true,
  className = "",
}: {
  src: string;
  alt: string;
  adjustments: ImageAdjustments;
  onChange: (next: ImageAdjustments) => void;
  onClick?: () => void;
  enabled?: boolean;
  className?: string;
}) {
  const drag = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const dragged = useRef(false);
  return (
    <div
      className={`adjustment-preview ${enabled ? "" : "adjustment-preview-disabled"} ${className}`}
      onPointerDown={(event) => {
        dragged.current = false;
        if (!enabled) return;
        drag.current = { pointerId: event.pointerId, x: adjustments.x, y: adjustments.y, startX: event.clientX, startY: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        if (event.clientX !== start.startX || event.clientY !== start.startY) dragged.current = true;
        onChange({
          ...adjustments,
          x: Math.min(50, Math.max(-50, start.x + (event.clientX - start.startX))),
          y: Math.min(50, Math.max(-50, start.y + (event.clientY - start.startY))),
        });
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onClick={() => { if (!dragged.current) onClick?.(); dragged.current = false; }}
      title={enabled ? "Drag to position the image" : "Photo adjustment is disabled"}
    >
      {src ? <img src={localPreviewImageSource(src)} alt={alt} draggable={false} style={imageTransformStyle(adjustments)} /> : <strong className="adjustment-preview-empty">Upload image</strong>}
      {src && <span>{enabled ? "Drag" : "Adjustment off"}</span>}
    </div>
  );
}
function ImageAdjustmentControls({
  adjustments,
  onChange,
}: {
  adjustments: ImageAdjustments;
  onChange: (next: ImageAdjustments) => void;
}) {
  const update = (field: keyof ImageAdjustments, value: string) =>
    onChange({ ...adjustments, [field]: Number(value) });
  return (
    <div className="image-adjustment-controls">
      <label>Zoom <input type="range" min="1" max="2" step="0.05" value={adjustments.zoom} onChange={(event) => update("zoom", event.target.value)} /></label>
      <label>Horizontal <input type="range" min="-50" max="50" value={adjustments.x} onChange={(event) => update("x", event.target.value)} /></label>
      <label>Vertical <input type="range" min="-50" max="50" value={adjustments.y} onChange={(event) => update("y", event.target.value)} /></label>
      <label>Rotate <input type="range" min="-180" max="180" value={adjustments.rotate} onChange={(event) => update("rotate", event.target.value)} /></label>
      <button type="button" onClick={() => onChange(defaultImageAdjustments)}>Reset</button>
    </div>
  );
}
function PhotoAdjustmentToggle({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <label className="photo-adjustment-toggle">
      <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <strong>Enable photo adjustment</strong>
        <small>Turn on only when this image needs repositioning, zoom or rotation.</small>
      </span>
    </label>
  );
}
function VariantAdjustmentToggle({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <label className="variant-adjustment-toggle">
      <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.target.checked)} />
      <span>Variant photo adjustments</span>
      <strong>{enabled ? "ON" : "OFF"}</strong>
    </label>
  );
}
type OrderStatus =
  | "Processing"
  | "Packed"
  | "Shipped"
  | "Delivered"
  | "Cancelled";
type OrderReturnStatus = "Refunded";
type OrderStatusFilter = "all" | OrderStatus | OrderReturnStatus;
type PromotionCartLine = { groupId: string; offerId: string; role: "paid" | "free" | "bundle"; label: string; regularPrice: number; linePrice: number };
type OrderItem = { name: string; productName?: string; quantity: number; price: string; productId?: string; hsnCode?: string; gstRate?: number; image?: string; variantName?: string; variantImage?: string; size?: string; cancelled?: boolean; promotion?: PromotionCartLine };
type DelhiveryScan = { status: string; date?: string; location?: string; instructions?: string };
type PosPaymentMethod = "Cash" | "UPI" | "Card" | "Split";
type PosSplitPayment = { cash: number; upi: number };
type PosExchangeReceiptItem = {
  name: string;
  quantity: number;
  price: string;
  productId?: string;
  hsnCode?: string;
  gstRate?: number;
  variantName?: string;
  size?: string;
};
type PosExchangeReceipt = {
  originalOrderId: string;
  returnedItems: PosExchangeReceiptItem[];
  returnedValue: number;
  exchangeCreditApplied: number;
  reason: string;
};
type OrderRecord = {
  id: string;
  invoiceNumber?: string;
  date: string;
  createdAt?: string;
  deliveredAt?: string;
  status: OrderStatus;
  returnStatus?: OrderReturnStatus;
  refundStatus?: string;
  total: string;
  customerName: string;
  userId?: string;
  userPhone?: string;
  userEmail?: string;
  phone: string;
  email?: string;
  address?: string;
  fulfillmentMethod?: "delivery" | "pickup";
  pickupHubId?: string;
  pickupHubName?: string;
  pickupHubPlace?: string;
  coupon?: string;
  couponDiscount?: number;
  paymentStatus?: "pending" | "paid" | "cod_pending" | "cod_collected";
  paymentMethod?: "online" | "cod";
  posPaymentMethod?: PosPaymentMethod;
  posSplitPayment?: PosSplitPayment;
  posSale?: boolean;
  posExchange?: PosExchangeReceipt;
  codCharge?: number;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpayQrCodeId?: string;
  /** Present only on an isolated localhost fixture, never a provider payment. */
  localTestOrder?: boolean;
  inventoryAdjusted?: boolean;
  cancelledAt?: string;
  cancelledBy?: "customer" | "admin";
  cancellationReason?: string;
  cancellationDescription?: string;
  cancellationRecords?: CustomerCancellationRecord[];
  refundReference?: string;
  delhiveryAwb?: string;
  delhiveryTrackingUrl?: string;
  delhiveryShipmentStatus?: "awaiting_weight" | "pending" | "created" | "failed" | "skipped";
  delhiveryWeightGrams?: number;
  delhiveryPickupLocation?: string;
  delhiveryShipmentError?: string;
  delhiveryShipmentCreatedAt?: string;
  delhiveryPickupRequestStatus?: "pending" | "created" | "covered" | "failed" | "skipped";
  delhiveryPickupRequestId?: string;
  delhiveryPickupRequestDate?: string;
  delhiveryPickupRequestTime?: string;
  delhiveryPickupExpectedPackageCount?: number;
  delhiveryPickupRequestError?: string;
  delhiveryLiveStatus?: string;
  delhiveryLiveStatusType?: string;
  delhiveryLiveStatusDate?: string;
  delhiveryLiveLocation?: string;
  delhiveryLastTrackedAt?: string;
  delhiveryScans?: DelhiveryScan[];
  items?: OrderItem[];
};
const adminOrders: OrderRecord[] = [];
const isDemoOrder = (order: { id?: string }) => /^#FZ-104[4-8]$/.test(String(order.id ?? ""));
// Only verified payments belong in the operational Orders and Reports views.
// Pending checkout records remain stored for payment recovery but stay hidden.
const hasConfirmedPayment = (order: Pick<OrderRecord, "paymentStatus" | "razorpayPaymentId">) => order.paymentStatus === "paid" || order.paymentStatus === "cod_pending" || order.paymentStatus === "cod_collected" || Boolean(order.razorpayPaymentId);
// A `pay_local_` value belongs to an old local placeholder, never to a
// Razorpay Test/Live payment. It must not appear in an actionable refund queue.
const isLocalRazorpayPlaceholder = (paymentId?: string) => /^pay_local_/i.test(String(paymentId || "").trim());
const needsCancellationRefund = (order: Pick<OrderRecord, "status" | "paymentMethod" | "paymentStatus" | "razorpayPaymentId" | "refundStatus" | "cancellationRecords">) =>
  !isLocalRazorpayPlaceholder(order.razorpayPaymentId) &&
  (Boolean(order.cancellationRecords?.some((record) => record.refundStatus !== "Not applicable")) ||
    (order.status === "Cancelled" &&
      order.paymentMethod !== "cod" &&
      (order.paymentStatus === "paid" || Boolean(order.razorpayPaymentId)) &&
      order.refundStatus !== "Not applicable"));
const hasRecordedCancellation = (order: Pick<OrderRecord, "status" | "cancelledAt" | "cancellationRecords">) =>
  order.status === "Cancelled" || Boolean(order.cancelledAt) || Boolean(order.cancellationRecords?.length);
const hasCompletedCancellationRefund = (order: Pick<OrderRecord, "refundStatus">) =>
  order.refundStatus === "Completed" || order.refundStatus === "Refunded";
const isRecordedPosSale = (order: Pick<OrderRecord, "posSale" | "posPaymentMethod">) =>
  order.posSale === true || Boolean(order.posPaymentMethod);
const orderPaymentLabel = (order: Pick<OrderRecord, "paymentMethod" | "posPaymentMethod">) => order.posPaymentMethod ? `POS · ${order.posPaymentMethod}` : order.paymentMethod === "cod" ? "COD" : "Online payment";
const orderPaymentMethodDetail = (order: Pick<OrderRecord, "paymentMethod" | "posPaymentMethod">) => order.posPaymentMethod ? `POS · ${order.posPaymentMethod}` : order.paymentMethod === "cod" ? "COD · Cash on delivery" : "Online payment";
const orderPaymentStatusDetail = (order: Pick<OrderRecord, "paymentMethod" | "paymentStatus">) => order.paymentMethod === "cod"
  ? order.paymentStatus === "cod_collected" ? "Collected" : "Pay on delivery"
  : order.paymentStatus === "paid" ? "Paid" : "Awaiting payment";
const orderFulfillmentLabel = (order: Pick<OrderRecord, "fulfillmentMethod" | "pickupHubName" | "pickupHubPlace">) => order.fulfillmentMethod === "pickup"
  ? `Pickup from ${order.pickupHubName || order.pickupHubPlace || "hub"}`
  : "Delivery";
const delhiveryTimelineStages = [
  { key: "ready", label: "Ready to ship", match: /manifest|ready|shipment created|confirmed/i },
  { key: "pickup", label: "Scheduled for pickup", match: /pickup|schedule|booked/i },
  { key: "transit", label: "In-transit", match: /transit|dispatched|picked|shipped|reached destination/i },
  { key: "out-for-delivery", label: "Out for delivery", match: /out for delivery|out-for-delivery/i },
  { key: "delivered", label: "Delivered", match: /delivered|successfully delivered/i },
] as const;
const delhiveryTimelineStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (/delivered|successfully delivered/.test(normalized)) return 4;
  if (/out for delivery|out-for-delivery/.test(normalized)) return 3;
  if (/transit|dispatched|picked|shipped|reached destination/.test(normalized)) return 2;
  if (/pickup|schedule|booked/.test(normalized)) return 1;
  return 0;
};
const delhiveryTimelineDate = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};
const safeOrderStatus = (value: unknown): OrderStatus => value === "Packed" || value === "Shipped" || value === "Delivered" || value === "Cancelled" ? value : "Processing";
const orderListStatus = (order: OrderRecord): OrderStatus | OrderReturnStatus =>
  order.returnStatus ||
  (order.status === "Cancelled" && (order.refundStatus === "Completed" || order.refundStatus === "Refunded")
    ? "Refunded"
    : safeOrderStatus(order.status));
const orderListsEqual = (left: OrderRecord[], right: OrderRecord[]) => left.length === right.length && left.every((order, index) => order.id === right[index]?.id && JSON.stringify(order) === JSON.stringify(right[index]));
const safeOrderString = (value: unknown, fallback = "") => typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : fallback;
const safeOrderNumber = (value: unknown, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const normalizePosExchangeReceipt = (value: unknown): PosExchangeReceipt | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const originalOrderId = safeOrderString(source.originalOrderId).trim();
  const returnedItems = Array.isArray(source.returnedItems)
    ? source.returnedItems.map((item): PosExchangeReceiptItem | null => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const line = item as Record<string, unknown>;
      const name = safeOrderString(line.name).trim();
      const quantity = Math.floor(safeOrderNumber(line.quantity));
      const price = safeOrderString(line.price).trim();
      if (!name || quantity < 1 || !price) return null;
      return {
        name,
        quantity,
        price,
        productId: safeOrderString(line.productId).trim() || undefined,
        hsnCode: safeOrderString(line.hsnCode).trim() || undefined,
        gstRate: Math.max(0, safeOrderNumber(line.gstRate)) || undefined,
        variantName: safeOrderString(line.variantName).trim() || undefined,
        size: safeOrderString(line.size).trim() || undefined,
      };
    }).filter((item): item is PosExchangeReceiptItem => Boolean(item))
    : [];
  const returnedValue = Math.max(0, safeOrderNumber(source.returnedValue));
  const exchangeCreditApplied = Math.min(returnedValue, Math.max(0, safeOrderNumber(source.exchangeCreditApplied)));
  if (!originalOrderId || !returnedItems.length || returnedValue <= 0 || exchangeCreditApplied <= 0) return undefined;
  return {
    originalOrderId,
    returnedItems,
    returnedValue,
    exchangeCreditApplied,
    reason: safeOrderString(source.reason).trim(),
  };
};
const normalizePromotionForDisplay = (value: unknown): PromotionCartLine | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const role = source.role === "free" || source.role === "bundle" ? source.role : "paid";
  const groupId = safeOrderString(source.groupId);
  const offerId = safeOrderString(source.offerId);
  return {
    groupId,
    offerId,
    role,
    label: safeOrderString(source.label, "Promotion"),
    regularPrice: safeOrderNumber(source.regularPrice),
    linePrice: safeOrderNumber(source.linePrice),
  };
};
const normalizeOrderItemForDisplay = (value: unknown, index: number): OrderItem => {
  const source = value && typeof value === "object" ? value as Partial<OrderItem> & { price?: unknown; quantity?: unknown } : {};
  const quantity = Number(source.quantity);
  const numericPrice = Number(source.price);
  return {
    name: typeof source.name === "string" && source.name.trim() ? source.name : `Unnamed product ${index + 1}`,
    productName: typeof source.productName === "string" ? source.productName : undefined,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    price: typeof source.price === "string" ? source.price : formatAdminCurrency(Number.isFinite(numericPrice) ? numericPrice : 0),
    productId: typeof source.productId === "string" ? source.productId : undefined,
    image: typeof source.image === "string" ? source.image : undefined,
    variantName: typeof source.variantName === "string" ? source.variantName : undefined,
    variantImage: typeof source.variantImage === "string" ? source.variantImage : undefined,
    size: typeof source.size === "string" ? source.size : undefined,
    promotion: normalizePromotionForDisplay(source.promotion),
  };
};
const normalizeOrderRecordForDisplay = (value: unknown): OrderRecord | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const id = safeOrderString(source.id);
  if (!id) return null;
  const rawPaymentStatus = safeOrderString(source.paymentStatus ?? source.payment_status).toLowerCase();
  const paymentStatus = rawPaymentStatus === "paid" || rawPaymentStatus === "cod_pending" || rawPaymentStatus === "cod_collected" || rawPaymentStatus === "pending"
    ? rawPaymentStatus as OrderRecord["paymentStatus"]
    : undefined;
  const rawPaymentMethod = safeOrderString(source.paymentMethod ?? source.payment_method ?? source.paymentMode ?? source.payment_mode ?? source.payment).toLowerCase();
  const paymentMethod = /cod|cash[ -]?on[ -]?delivery|pay[ -]?on[ -]?delivery/.test(rawPaymentMethod)
    ? "cod"
    : /online|razorpay|prepaid|paid[ -]?online/.test(rawPaymentMethod) || source.razorpayPaymentId != null || source.razorpayOrderId != null
      ? "online"
      : rawPaymentStatus === "cod_pending" || rawPaymentStatus === "cod_collected" || source.codCharge != null
        ? "cod"
        : "online";
  const fulfillmentMethod = source.fulfillmentMethod === "pickup" || Boolean(source.pickupHubId || source.pickupHubName || source.pickupHubPlace) ? "pickup" : "delivery";
  const shipmentStatus = source.delhiveryShipmentStatus === "created" || source.delhiveryShipmentStatus === "failed" || source.delhiveryShipmentStatus === "skipped" || source.delhiveryShipmentStatus === "awaiting_weight" ? source.delhiveryShipmentStatus : source.delhiveryShipmentStatus === "pending" ? "pending" : undefined;
  const pickupRequestError = safeOrderString(source.delhiveryPickupRequestError) || undefined;
  const pickupStatus = source.delhiveryPickupRequestStatus === "created" || source.delhiveryPickupRequestStatus === "covered" || source.delhiveryPickupRequestStatus === "failed" || source.delhiveryPickupRequestStatus === "skipped" ? source.delhiveryPickupRequestStatus : source.delhiveryPickupRequestStatus === "pending" ? (pickupRequestError ? "failed" : "pending") : undefined;
  const delhiveryScans = Array.isArray(source.delhiveryScans)
    ? source.delhiveryScans.map((scan) => {
      const record = scan && typeof scan === "object" ? scan as Record<string, unknown> : {};
      return {
        status: safeOrderString(record.status, "Update"),
        date: safeOrderString(record.date) || undefined,
        location: safeOrderString(record.location) || undefined,
        instructions: safeOrderString(record.instructions) || undefined,
      };
    }).filter((scan) => scan.status)
    : [];
  const cancellationRecords = Array.isArray(source.cancellationRecords)
    ? source.cancellationRecords
        .map((raw): CustomerCancellationRecord | null => {
          const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
          const id = safeOrderString(record?.id);
          const createdAt = safeOrderString(record?.createdAt);
          const reason = safeOrderString(record?.reason);
          const refundStatus = safeOrderString(record?.refundStatus);
          const description = safeOrderString(record?.description);
          const refundReference = safeOrderString(record?.refundReference);
          const itemIndexes = Array.isArray(record?.itemIndexes)
            ? record.itemIndexes.filter((index): index is number => Number.isInteger(index) && index >= 0)
            : [];
          if (!id || !createdAt || !reason || !itemIndexes.length || !["Not applicable", "Pending", "Completed"].includes(refundStatus)) return null;
          return {
            id,
            itemIndexes,
            refundAmount: Math.max(0, safeOrderNumber(record?.refundAmount)),
            refundStatus: refundStatus as CustomerCancellationRecord["refundStatus"],
            reason: reason as CustomerCancellationRecord["reason"],
            createdAt,
            fullOrder: record?.fullOrder === true,
            ...(description ? { description } : {}),
            ...(refundReference ? { refundReference } : {}),
          };
        })
        .filter((record): record is CustomerCancellationRecord => Boolean(record))
    : undefined;
  return {
    id,
    invoiceNumber: safeOrderString(source.invoiceNumber) || undefined,
    date: safeOrderString(source.date, new Date().toISOString().slice(0, 10)),
    createdAt: safeOrderString(source.createdAt) || undefined,
    deliveredAt: safeOrderString(source.deliveredAt) || undefined,
    status: safeOrderStatus(source.status),
    returnStatus: source.returnStatus === "Refunded" || source.returnStatus === "Returned" || source.returnStatus === "Partially refunded" || source.returnStatus === "Partially returned" ? "Refunded" : undefined,
    refundStatus: safeOrderString(source.refundStatus) || undefined,
    refundReference: safeOrderString(source.refundReference) || undefined,
    cancelledAt: safeOrderString(source.cancelledAt) || undefined,
    cancelledBy: source.cancelledBy === "customer" || source.cancelledBy === "admin" ? source.cancelledBy : undefined,
    cancellationReason: safeOrderString(source.cancellationReason) || undefined,
    cancellationDescription: safeOrderString(source.cancellationDescription) || undefined,
    cancellationRecords,
    total: typeof source.total === "string" ? source.total : formatAdminCurrency(safeOrderNumber(source.total)),
    customerName: safeOrderString(source.customerName, "Customer"),
    userId: safeOrderString(source.userId) || undefined,
    userPhone: safeOrderString(source.userPhone) || undefined,
    userEmail: safeOrderString(source.userEmail) || undefined,
    phone: safeOrderString(source.phone),
    email: safeOrderString(source.email) || undefined,
    address: safeOrderString(source.address) || undefined,
    fulfillmentMethod,
    pickupHubId: safeOrderString(source.pickupHubId) || undefined,
    pickupHubName: safeOrderString(source.pickupHubName) || undefined,
    pickupHubPlace: safeOrderString(source.pickupHubPlace) || undefined,
    coupon: safeOrderString(source.coupon) || undefined,
    couponDiscount: safeOrderNumber(source.couponDiscount) || undefined,
    paymentStatus,
    paymentMethod,
    posPaymentMethod: source.posPaymentMethod === "Cash" || source.posPaymentMethod === "UPI" || source.posPaymentMethod === "Card" || source.posPaymentMethod === "Split" ? source.posPaymentMethod : undefined,
    posSplitPayment: source.posPaymentMethod === "Split" && source.posSplitPayment && typeof source.posSplitPayment === "object"
      && Number.isFinite(Number((source.posSplitPayment as PosSplitPayment).cash))
      && Number.isFinite(Number((source.posSplitPayment as PosSplitPayment).upi))
      ? { cash: Number((source.posSplitPayment as PosSplitPayment).cash), upi: Number((source.posSplitPayment as PosSplitPayment).upi) }
      : undefined,
    posSale: source.posSale === true,
    posExchange: normalizePosExchangeReceipt(source.posExchange),
    codCharge: safeOrderNumber(source.codCharge) || undefined,
    razorpayOrderId: safeOrderString(source.razorpayOrderId) || undefined,
    razorpayPaymentId: safeOrderString(source.razorpayPaymentId) || undefined,
    razorpayQrCodeId: safeOrderString(source.razorpayQrCodeId) || undefined,
    inventoryAdjusted: source.inventoryAdjusted === true,
    delhiveryAwb: safeOrderString(source.delhiveryAwb) || undefined,
    delhiveryTrackingUrl: safeOrderString(source.delhiveryTrackingUrl) || undefined,
    delhiveryShipmentStatus: shipmentStatus,
    delhiveryWeightGrams: safeOrderNumber(source.delhiveryWeightGrams) || undefined,
    delhiveryPickupLocation: safeOrderString(source.delhiveryPickupLocation) || undefined,
    delhiveryShipmentError: safeOrderString(source.delhiveryShipmentError) || undefined,
    delhiveryShipmentCreatedAt: safeOrderString(source.delhiveryShipmentCreatedAt) || undefined,
    delhiveryPickupRequestStatus: pickupStatus,
    delhiveryPickupRequestId: safeOrderString(source.delhiveryPickupRequestId) || undefined,
    delhiveryPickupRequestDate: safeOrderString(source.delhiveryPickupRequestDate) || undefined,
    delhiveryPickupRequestTime: safeOrderString(source.delhiveryPickupRequestTime) || undefined,
    delhiveryPickupExpectedPackageCount: safeOrderNumber(source.delhiveryPickupExpectedPackageCount) || undefined,
    delhiveryPickupRequestError: pickupRequestError,
    delhiveryLiveStatus: safeOrderString(source.delhiveryLiveStatus) || undefined,
    delhiveryLiveStatusType: safeOrderString(source.delhiveryLiveStatusType) || undefined,
    delhiveryLiveStatusDate: safeOrderString(source.delhiveryLiveStatusDate) || undefined,
    delhiveryLiveLocation: safeOrderString(source.delhiveryLiveLocation) || undefined,
    delhiveryLastTrackedAt: safeOrderString(source.delhiveryLastTrackedAt) || undefined,
    delhiveryScans,
    items: Array.isArray(source.items) ? source.items.map(normalizeOrderItemForDisplay) : [],
  };
};
const siteBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const siteAsset = (name: string) => `${siteBasePath}/${name}`;
const createSku = (
  name: string,
  category: string,
  existing: AdminProduct[],
) => {
  const prefix = (
    name.replace(/[^a-zA-Z0-9]/g, "") ||
    category.replace(/[^a-zA-Z0-9]/g, "") ||
    "ITEM"
  )
    .toUpperCase()
    .slice(0, 4);
  let number = existing.length + 1;
  let sku = `FZ-${prefix}-${String(number).padStart(3, "0")}`;
  while (existing.some((product) => product.sku === sku)) {
    number += 1;
    sku = `FZ-${prefix}-${String(number).padStart(3, "0")}`;
  }
  return sku;
};
const parseMoney = (value: string) => Number(value.replace(/[^0-9.]/g, "")) || 0;
const normalizeCouponMatch = (value: unknown) => String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
const couponDiscountForSubtotal = (discount: unknown, subtotal: number) => {
  const value = String(discount || "").trim();
  const percent = value.match(/(\d+(?:\.\d+)?)\s*%/);
  const amount = value.replace(/,/g, "").match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)|\b(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr)\b/i)
    || value.match(/^\s*(?:flat\s+)?(\d+(?:\.\d+)?)(?:\s*(?:off|discount))?\s*$/i);
  const calculated = percent
    ? subtotal * Math.min(100, Number(percent[1])) / 100
    : Number(amount?.[1] || amount?.[2] || 0);
  return Math.min(subtotal, Math.max(0, Math.round(calculated * 100) / 100));
};
const formatMoney = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return `₹${rounded.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
};
const calculatePricing = (costValue: string, gstValue: string, markupValue: string, roundUpSellingPrice = false) => {
  const cost = parseMoney(costValue);
  const gst = Number(gstValue) || 0;
  const markup = Number(markupValue) || 0;
  const costWithGst = cost > 0 ? cost * (1 + gst / 100) : 0;
  const sellingPrice = costWithGst * (1 + markup / 100);
  return {
    costWithGst: costWithGst > 0 ? formatMoney(costWithGst) : "₹",
    price: costWithGst > 0
      ? formatMoney(roundUpSellingPrice ? Math.ceil(sellingPrice) : sellingPrice)
      : "₹",
  };
};
const calculateMarkupFromSellingPrice = (costValue: string, gstValue: string, priceValue: string) => {
  const cost = parseMoney(costValue);
  const gst = Number(gstValue) || 0;
  const price = parseMoney(priceValue);
  const costWithGst = cost * (1 + gst / 100);
  return costWithGst > 0 && price > 0 ? String(Math.round(((price / costWithGst - 1) * 100) * 100) / 100) : "";
};
const normalizeWholeSellingPrice = (priceValue: string | number) => {
  const price = parseMoney(String(priceValue));
  return price > 0 ? formatAdminCurrency(Math.round(price)) : String(priceValue || "₹0");
};
const makeLocalImage = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read image"));
    reader.onload = () => {
      const image = new window.Image();
      image.onerror = () => reject(new Error("Could not process image"));
      image.onload = () => {
        const maxSize = 1000;
        const scale = Math.min(
          1,
          maxSize / Math.max(image.naturalWidth, image.naturalHeight),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas
          .getContext("2d")
          ?.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/webp", 0.72));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

const localImageToFile = async (source: string, name: string) => {
  const response = await fetch(source);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type || "image/webp" });
};
const localProductVariantsKey = dataCacheKey("fanzzy-product-variants");
const localProductDamagesKey = "fanzzy-product-damages";
const localProductDetailsKey = "fanzzy-product-details-v1";
const productDetailsSettingKey = "productDetailsV1";
const parseProductDetails = (value: string | null | undefined): Record<string, ProductDetails> => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([sku, raw]) => {
      if (!sku || !raw || typeof raw !== "object" || Array.isArray(raw)) return [];
      const details = raw as Record<string, unknown>;
      return [[sku, {
        description: typeof details.description === "string" ? details.description.trim() : "",
        unit: typeof details.unit === "string" ? details.unit.trim() : "",
        returnEligible: details.returnEligible !== false,
      } satisfies ProductDetails]];
    }));
  } catch {
    return {};
  }
};
const persistProductDetails = (details: Record<string, ProductDetails>) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(localProductDetailsKey, JSON.stringify(details));
  } catch {
    // Product metadata is also kept in the local test database setting.
  }
};
const parseProductSizes = (value: string) => Array.from(new Set(value.split(",").map((size) => size.trim()).filter(Boolean)));
const normalizeSizeStock = (value: Record<string, number | ""> | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(value || {}).filter(([, quantity]) => quantity !== "" && Number.isFinite(Number(quantity))).map(([size, quantity]) => [size, Math.max(0, Math.floor(Number(quantity)))]));
const hasSellableStock = (stock: string | number, variantType: ProductVariantType, sizes: string[], sizeStock: Record<string, number | ""> | undefined, variants: ProductVariant[]) => {
  if (variantType === "normal" && variants.length) return variants.some((variant) => Number(variant.stock) > 0);
  if (variantType === "size" && sizes.length) return sizes.some((size) => Number(sizeStock?.[size]) > 0);
  return Number(stock) > 0;
};
const persistCatalog = (catalog: AdminProduct[]) => {
  if (typeof window === "undefined") return;
  const tones = ["#d9c4bc", "#dad7ce", "#d0c2b0", "#e5ddd1"];
  const storefrontCatalog = catalog.map((product, index) => ({
    id: product.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: product.name,
    sku: product.sku,
    category: product.category,
    stock: product.stock,
    status: product.status,
    customerVisible: product.customerVisible !== false,
    price: Number(product.price.replace(/[^0-9]/g, "")) || 0,
    cost: Number(product.cost.replace(/[^0-9]/g, "")) || 0,
    compareAt: product.compareAt,
    image: product.image,
    hoverImage: product.hoverImage || product.image,
    barcode: product.barcode || "",
    hsnCode: product.hsnCode || "",
    billName: product.billName || "",
    supplierName: product.supplierName || "",
    gstRate: product.gstRate || 0,
    markup: product.markup || 0,
    costWithGst: product.costWithGst || product.cost,
    description: product.description || "",
    unit: product.unit || "Pieces",
    returnEligible: product.returnEligible !== false,
    weightedAverageCost: product.weightedAverageCost,
    weightedAverageQuantity: product.weightedAverageQuantity,
    sizes: product.sizes || [],
    sizeStock: product.sizeStock || {},
    variants: product.variants || [],
    variantType: product.variantType || (product.sizes?.length ? "size" : "normal"),
    imageAdjustments: product.imageAdjustments || defaultImageAdjustments,
    hoverImageAdjustments: product.hoverImageAdjustments || defaultImageAdjustments,
    tag: product.status === "Draft" ? "Draft" : undefined,
    tone: tones[index % tones.length],
  }));
  const localVariants = Object.fromEntries(
    storefrontCatalog
      .filter((product) => product.variants.length)
      .flatMap((product) => [
        [product.sku, product.variants],
        [product.id, product.variants],
      ]),
  );
  try {
    browserLocalStorage.setItem(localProductVariantsKey, JSON.stringify(localVariants));
  } catch {
    // The main catalog persistence below still has its own compact fallback.
  }
  try {
    browserLocalStorage.setItem(
      dataCacheKey("fanzzy-products"),
      JSON.stringify(storefrontCatalog),
    );
  } catch {
    // A large data URL must never crash the admin page when local storage is full.
    const compactCatalog = storefrontCatalog.map((product) => ({
      ...product,
      image: product.image.startsWith("data:") ? "" : product.image,
      hoverImage: product.hoverImage.startsWith("data:") ? "" : product.hoverImage,
      variants: product.variants.map((variant) => ({
        ...variant,
        image: variant.image.startsWith("data:") ? "" : variant.image,
      })),
    }));
    try {
      browserLocalStorage.setItem(
        dataCacheKey("fanzzy-products"),
        JSON.stringify(compactCatalog),
      );
    } catch {
      try {
        browserLocalStorage.removeItem(dataCacheKey("fanzzy-products"));
      } catch {
        /* storage is unavailable */
      }
    }
  }
  window.dispatchEvent(new Event("fanzzy-products-updated"));
};
const persistProductDamages = (damages: ProductDamageMap) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(localProductDamagesKey, JSON.stringify(damages));
  } catch {
    // Product images can fill localStorage; damage history remains in React/Supabase.
  }
  window.dispatchEvent(new Event("fanzzy-product-damages-updated"));
};
const toCatalogProduct = (product: AdminProduct) => ({
  name: product.name,
  sku: product.sku,
  category: product.category,
  stock: product.stock,
  price: Number(product.price.replace(/[^0-9.]/g, "")) || 0,
  cost: Number(product.cost.replace(/[^0-9.]/g, "")) || 0,
  status: product.status,
  customerVisible: product.customerVisible !== false,
  image: product.image,
  hoverImage: product.hoverImage || product.image,
  barcode: product.barcode || "",
  compareAt: product.compareAt,
  sizes: product.sizes || [],
  variants: product.variants || [],
  imageAdjustments: product.imageAdjustments || defaultImageAdjustments,
  hoverImageAdjustments: product.hoverImageAdjustments || defaultImageAdjustments,
});
const saveProductBarcodes = async (catalog: AdminProduct[]) => {
  const barcodes = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.barcode?.trim())
      .map((product) => [product.sku, product.barcode!.trim()]),
  );
  await Promise.all([
    saveStoreSetting("productBarcodes", JSON.stringify(barcodes)),
    // Keep the scanned identifier on the product row as the source of truth.
    // The setting remains for backwards compatibility with existing clients.
    ...catalog
      .filter((product) => product.sku && product.barcode?.trim())
      .map((product) => updateCatalogProductBarcode(product.sku, product.barcode!.trim())),
  ]);
};

const barcodeHash = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const isFiveDigitBarcode = (value: string) => /^\d{5}$/.test(value);

const createProductBarcode = (sku: string, usedBarcodes: Set<string>) => {
  const start = barcodeHash(sku) % 100000;
  for (let offset = 0; offset < 100000; offset += 1) {
    const barcode = String((start + offset) % 100000).padStart(5, "0");
    if (!usedBarcodes.has(barcode)) return barcode;
  }
  throw new Error("Could not create a unique five-digit barcode: all codes are in use.");
};

const ensureProductBarcodes = (catalog: AdminProduct[]) => {
  const preserved = new Map<number, string>();
  const used = new Set<string>();
  catalog.forEach((product, index) => {
    const supplied = product.barcode?.trim() || "";
    if (isFiveDigitBarcode(supplied) && !used.has(supplied)) {
      preserved.set(index, supplied);
      used.add(supplied);
    }
  });
  let changed = false;
  const products = catalog.map((product, index) => {
    const supplied = product.barcode?.trim() || "";
    const barcode = preserved.get(index) || createProductBarcode(product.sku || product.name, used);
    if (!preserved.has(index)) used.add(barcode);
    if (barcode !== supplied) changed = true;
    return barcode === product.barcode ? product : { ...product, barcode };
  });
  return { products, changed };
};

const eanDigitPatterns = {
  L: ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"],
  G: ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"],
  R: ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"],
} as const;
const eanParity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"] as const;

const ean13Bits = (value: string) => {
  const digits = value.replace(/\D/g, "");
  const normalized = digits.length === 12 ? `0${digits}` : digits;
  if (normalized.length !== 13) return "";
  const first = Number(normalized[0]);
  const left = normalized.slice(1, 7).split("").map((digit, index) => eanDigitPatterns[eanParity[first][index] as "L" | "G"][Number(digit)]).join("");
  const right = normalized.slice(7).split("").map((digit) => eanDigitPatterns.R[Number(digit)]).join("");
  return `101${left}01010${right}101`;
};

const ProductBarcode = memo(function ProductBarcode({ value }: { value: string }) {
  const bits = ean13Bits(value);
  return (
    <span className="product-barcode" title={`Barcode ${value}`} aria-label={`Barcode ${value}`}>
      {bits ? <svg viewBox="0 0 115 34" role="img" aria-hidden="true" preserveAspectRatio="none" shapeRendering="crispEdges">
        {bits.split("").map((bit, index) => bit === "1" ? <rect key={index} x={index + 10} y="0" width="1" height="28" /> : null)}
      </svg> : <span className="product-barcode-fallback" aria-hidden="true" />}
      <small>{value}</small>
    </span>
  );
});
type ProductLibraryRowAction = "select" | "copies" | "open" | "edit" | "visibility" | "delete" | "print";
type ProductLibraryRowActionHandler = (action: ProductLibraryRowAction, product: AdminProduct, value?: boolean | string) => void;
type ProductLibraryRowProps = {
  product: AdminProduct;
  index: number;
  isSelected: boolean;
  multiBarcodeMode: boolean;
  selectedCopies?: number;
  printingMultipleBarcodes: boolean;
  printingBarcode: boolean;
  barcodePrintDisabled: boolean;
  onAction: ProductLibraryRowActionHandler;
};
const isSizeTrackedProduct = (product: AdminProduct) => product.variantType === "size"
  || (!product.variantType && Boolean(product.sizes?.length || product.variants?.some((variant) => variant.size) || Object.keys(product.sizeStock || {}).length));
const stockOptionKey = (value: string) => value.trim().replace(/^size\s+/i, "").toLowerCase();
const stockRowsForProduct = (product: AdminProduct) => buildInventoryRows([
  inventoryProductBuckets(product, { [product.sku]: product.variants || [] }, { [product.sku]: product.sizeStock || {} }, { [product.sku]: isSizeTrackedProduct(product) ? "size" : "normal" }),
], {});
const ProductLibraryRow = memo(function ProductLibraryRow({
  product,
  index,
  isSelected,
  multiBarcodeMode,
  selectedCopies,
  printingMultipleBarcodes,
  printingBarcode,
  barcodePrintDisabled,
  onAction,
}: ProductLibraryRowProps) {
  const barcode = product.barcode || createProductBarcode(product.sku, new Set());
  const stockRows = stockRowsForProduct(product);
  const stockCount = stockRows.reduce((sum, row) => sum + row.quantity, 0);
  const variantCount = stockRows.filter((row) => Boolean(row.variantName)).length;
  return (
    <div className={`product-list-row${isSelected ? " selected" : ""}${multiBarcodeMode ? " barcode-multi-select" : ""}`}>
      {multiBarcodeMode && <div className="barcode-row-selector">
        <label>
          <input
            type="checkbox"
            checked={Boolean(selectedCopies)}
            onChange={(event) => onAction("select", product, event.target.checked)}
            disabled={printingMultipleBarcodes}
            aria-label={`Select ${product.name} barcode`}
          />
          <span>Select</span>
        </label>
        {selectedCopies && <label className="barcode-copy-count">
          <span>Labels</span>
          <input
            type="number"
            min="1"
            max="100"
            step="1"
            value={selectedCopies}
            onChange={(event) => onAction("copies", product, event.target.value)}
            onWheel={(event) => event.currentTarget.blur()}
            disabled={printingMultipleBarcodes}
            aria-label={`Label quantity for ${product.name}`}
          />
        </label>}
      </div>}
      <button className="product-list-main" onClick={() => onAction("open", product)}>
        <span className="module-row-number">{String(index + 1).padStart(2, "0")}</span>
        <span className="product-row-thumb">{product.image ? <img src={localPreviewImageSource(product.image)} alt="" /> : <i aria-hidden="true">✦</i>}</span>
        <span className="product-row-copy">
          <strong>{product.name}</strong>
          <small>{product.category} · SKU {product.sku}</small>
          <small>{stockCount} in stock · {variantCount} variant{variantCount === 1 ? "" : "s"}</small>
        </span>
        {multiBarcodeMode ? <span className="barcode-row-value">{barcode}</span> : <ProductBarcode value={barcode} />}
      </button>
      <div className="product-row-actions">
        <button className="product-stock-view" onClick={() => onAction("open", product)} aria-label={`View stock for ${product.name}`} title="View stock and product details">View</button>
        <button onClick={() => onAction("edit", product)} aria-label={`Edit ${product.name}`} title="Edit product">
          <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <button
          className={`product-visibility-toggle${product.customerVisible !== false ? " is-enabled" : ""}`}
          onClick={() => onAction("visibility", product)}
          aria-label={`${product.customerVisible !== false ? "Disable" : "Enable"} customer visibility for ${product.name}`}
          aria-pressed={product.customerVisible !== false}
          title={product.customerVisible !== false ? "Visible to customers — click to disable" : "Hidden from customers — click to enable"}
        >
          {product.customerVisible !== false ? "Enabled" : "Disabled"}
        </button>
        <button className="delete-action" onClick={() => onAction("delete", product)} aria-label={`Delete ${product.name}`} title="Delete product">
          <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <button
          className="barcode-print-action"
          onClick={() => onAction("print", product)}
          aria-label={`Print barcode for ${product.name}`}
          title={printingBarcode ? "Opening print options" : "Print barcode"}
          disabled={barcodePrintDisabled}
        >
          <Printer size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
const saveProductHsnCodes = async (catalog: AdminProduct[]) => {
  const hsnCodes = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.hsnCode?.trim())
      .map((product) => [product.sku, product.hsnCode!.trim()]),
  );
  await saveStoreSetting("productHsnCodes", JSON.stringify(hsnCodes));
};
const saveProductBillNames = async (catalog: AdminProduct[]) => {
  const billNames = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.billName?.trim())
      .map((product) => [product.sku, product.billName!.trim()]),
  );
  await saveStoreSetting("productBillNames", JSON.stringify(billNames));
};
const saveProductSupplierNames = async (catalog: AdminProduct[]) => {
  const supplierNames = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.supplierName?.trim())
      .map((product) => [product.sku, product.supplierName!.trim()]),
  );
  await saveStoreSetting("productSupplierNames", JSON.stringify(supplierNames));
};
const saveProductPricing = async (catalog: AdminProduct[]) => {
  const pricing = Object.fromEntries(
    catalog
      .filter((product) => product.sku)
      .map((product) => [product.sku, {
        gstRate: product.gstRate || 0,
        markup: product.markup || 0,
        priceMode: product.priceMode || "manual",
      } satisfies ProductPricingRule]),
  );
  await saveStoreSetting("productPricing", JSON.stringify(pricing));
};
const saveProductDetails = async (catalog: AdminProduct[]) => {
  const details = Object.fromEntries(
    catalog
      .filter((product) => product.sku)
      .flatMap((product) => {
        const entry: ProductDetails = {
          description: product.description?.trim() || "",
          unit: product.unit?.trim() || "",
          returnEligible: product.returnEligible !== false,
        };
        const hasCustomDetails = Boolean(
          entry.description || entry.unit || entry.returnEligible === false,
        );
        return hasCustomDetails ? [[product.sku, entry]] : [];
      }),
  );
  persistProductDetails(details);
  await saveStoreSetting(productDetailsSettingKey, JSON.stringify(details));
};
const saveProductVariants = async (catalog: AdminProduct[]) => {
  const variants = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.variants?.length)
      .map((product) => [product.sku, product.variants]),
  );
  return saveStoreSetting("productVariants", JSON.stringify(variants));
};
const saveProductVariantTypes = async (catalog: AdminProduct[]) => {
  const variantTypes = Object.fromEntries(
    catalog
      .filter((product) => product.sku)
      .map((product) => [product.sku, product.variantType || (product.sizes?.length ? "size" : "normal")]),
  );
  return saveStoreSetting("productVariantType", JSON.stringify(variantTypes));
};
const saveProductSizes = async (catalog: AdminProduct[]) => {
  const sizes = Object.fromEntries(
    catalog
      .filter((product) => product.sku && product.sizes?.length)
      .map((product) => [product.sku, product.sizes]),
  );
  return saveStoreSetting("productSizes", JSON.stringify(sizes));
};
const saveProductSizeStock = async (catalog: AdminProduct[]) => {
  const stock = Object.fromEntries(
    catalog.filter((product) => product.sku && product.sizes?.length).map((product) => [product.sku, product.sizeStock || {}]),
  );
  return saveStoreSetting("productSizeStock", JSON.stringify(stock));
};
const saveProductImageAdjustments = async (catalog: AdminProduct[]) => {
  const adjustments = Object.fromEntries(
    catalog
      .filter((product) => product.sku)
      .map((product) => [product.sku, {
        image: normalizeImageAdjustments(product.imageAdjustments),
        hoverImage: normalizeImageAdjustments(product.hoverImageAdjustments),
        variants: (product.variants || []).map((variant) => normalizeImageAdjustments(variant.adjustments)),
      }]),
  );
  await saveStoreSetting("productImageAdjustments", JSON.stringify(adjustments));
};
const persistCategories = (
  categories: Array<{ name: string; pieces: number; image?: string; section?: CategorySection }>,
  saveShared = true,
) => {
  if (typeof window === "undefined") return;
  const snapshot = JSON.stringify(mergeCatalogCategories(categories));
  try {
    browserLocalStorage.setItem("fanzzy-categories", snapshot);
  } catch {
    // A full device cache must not prevent loading the shared category list.
  }
  if (saveShared) void saveStoreSetting("categoryCatalog", snapshot);
  window.dispatchEvent(new Event("fanzzy-categories-updated"));
};
const menu = [
  { label: "Overview", icon: LayoutDashboard, section: "Workspace" },
  { label: "Orders", icon: ShoppingBag, section: "Sales" },
  { label: "Cancelled orders", icon: X, section: "Sales" },
  { label: "Refund requests", icon: RotateCcw, section: "Sales" },
  { label: "POS", icon: CreditCard, section: "Sales" },
  { label: "Customers", icon: UsersRound, section: "Sales" },
  { label: "Agents", icon: UserRoundPlus, section: "Sales" },
  { label: "Products", icon: Package, section: "Catalog" },
  { label: "Categories", icon: Tag, section: "Catalog" },
  { label: "Collections", icon: Boxes, section: "Catalog" },
  { label: "Inventory", icon: Boxes, section: "Inventory & purchasing" },
  { label: "Purchase Entry", icon: ReceiptText, section: "Inventory & purchasing" },
  { label: "Purchase Orders", icon: ShoppingBag, section: "Inventory & purchasing" },
  { label: "Supplier Bills", displayLabel: "Vendor Details", icon: ReceiptText, section: "Inventory & purchasing" },
  { label: "Vendors", displayLabel: "Suppliers", icon: UsersRound, section: "Inventory & purchasing" },
  { label: "Damaged Products", icon: Package, section: "Inventory & purchasing" },
  { label: "Accounts", icon: Wallet, section: "Finance & reports" },
  { label: "Reports", icon: ChartNoAxesColumn, section: "Finance & reports" },
  { label: "Offers", icon: Tag, section: "Store setup" },
  { label: "Homepage", icon: House, section: "Store setup" },
  { label: "Delivery charge", icon: Truck, section: "Store setup" },
  { label: "Hub", icon: House, section: "Store setup" },
  { label: "Announcement", icon: Megaphone, section: "Store setup" },
];

const workspaceSections = Array.from(new Set(menu.map((item) => item.section)));

type AdminAuthResponse = { authenticated?: boolean; error?: string; message?: string; resetReady?: boolean };
const staticPagesMode = usesExternalSiteApi;
const adminRecoveryEmail = "fanzzy@vestanoretail.com";
const readAdminAuthResponse = async (response: Response): Promise<AdminAuthResponse> => {
  const raw = await response.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as AdminAuthResponse;
  } catch {
    return {};
  }
};
const adminApiUnavailableMessage = (status: number) =>
  status === 404 || status === 405
    ? "Admin login API is unavailable. Run the app locally with pnpm dev."
    : "Could not connect to admin login. Check that the local server is running.";

function AdminLoginGate() {
  const [checked, setChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authView, setAuthView] = useState<"login" | "forgot" | "reset">(() => {
    if (typeof window === "undefined") return "login";
    const params = new URLSearchParams(window.location.search);
    // Supabase sends these parameters when a recovery link is stale, already
    // used, or was consumed by a mail scanner. Do not show a verified reset
    // form for an invalid recovery attempt.
    if (params.get("error") === "access_denied" || params.has("error_code")) return "forgot";
    return params.has("admin-reset") ? "reset" : "login";
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetEmail, setResetEmail] = useState(adminRecoveryEmail);
  const [resetToken, setResetToken] = useState(() =>
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("admin-reset") || "" : "",
  );
  const [resetOtp, setResetOtp] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const [resetCooldown, setResetCooldown] = useState(0);
  const [error, setError] = useState(() => {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams(window.location.search);
    return params.get("error") === "access_denied" || params.has("error_code")
      ? "This reset link has expired or was already used. Request a new reset email."
      : "";
  });
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setInterval(() => setResetCooldown((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldown]);
  useEffect(() => {
    if (staticPagesMode) {
      if (!supabase) {
        setError("Secure admin login is not configured.");
        setChecked(true);
        return;
      }
      void supabase.auth.getSession()
        .then(({ data }) => setAuthenticated(Boolean(data.session)))
        .catch(() => setError("Could not verify the secure admin login."))
        .finally(() => setChecked(true));
      return;
    }
    void fetch("/api/admin-auth", { cache: "no-store" })
      .then(async (response) => {
        const result = await readAdminAuthResponse(response);
        if (!response.ok) {
          setError(adminApiUnavailableMessage(response.status));
          return;
        }
        setAuthenticated(Boolean(result.authenticated));
      })
      .catch(() => setError("Could not connect to admin login. Check that the local server is running."))
      .finally(() => setChecked(true));
  }, [staticPagesMode]);

  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    if (staticPagesMode) {
      if (supabase) {
        const { error: supabaseError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (!supabaseError) {
          setAuthenticated(true);
          setPassword("");
          setLoading(false);
          return;
        }
      }
      setError(supabase ? "Invalid admin email or password." : "Secure admin login is not configured.");
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/admin-auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      const result = await readAdminAuthResponse(response);
      if (!response.ok) { setError(result.error || adminApiUnavailableMessage(response.status)); return; }
      setAuthenticated(Boolean(result.authenticated));
      setPassword("");
    } catch { setError("Could not connect to admin login. Check that the local server is running."); }
    finally { setLoading(false); }
  };

  const openAuthView = (view: "login" | "forgot" | "reset") => {
    setAuthView(view);
    setError("");
    setResetMessage("");
  };

  const requestPasswordReset = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resetCooldown > 0) {
      setError("Please wait before requesting another reset email. Use the latest email already in your inbox.");
      return;
    }
    setLoading(true);
    setError("");
    setResetMessage("");
    if (resetEmail.trim().toLowerCase() !== adminRecoveryEmail) {
      setError(`Password reset is only available for ${adminRecoveryEmail}.`);
      setLoading(false);
      return;
    }
    try {
      if (!supabase) {
        setError("Supabase email recovery is not configured.");
        return;
      }
      const redirectTo = `${window.location.origin}/admin?admin-reset=1`;
      const { error: supabaseError } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), { redirectTo });
      if (supabaseError) {
        if (/rate limit|too many|email rate/i.test(supabaseError.message)) {
          setError("Supabase has temporarily limited reset emails. Use the latest email already in your inbox and try again later.");
          setResetCooldown(60);
        } else {
          setError(supabaseError.message || "Supabase could not send the reset email.");
        }
        return;
      }
      setResetMessage("Password reset email sent. Check fanzzy@vestanoretail.com inbox and spam folder.");
      setResetCooldown(60);
    } catch {
      setError("Could not connect to Supabase email recovery.");
    } finally {
      setLoading(false);
    }
  };

  const submitPasswordReset = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    setResetMessage("");
    try {
      if (supabase) {
        let { data: sessionData } = await supabase.auth.getSession();
        if (!sessionData.session) {
          const recoveryCode = new URLSearchParams(window.location.search).get("code");
          if (recoveryCode) {
            const exchanged = await supabase.auth.exchangeCodeForSession(recoveryCode);
            sessionData = exchanged.data.session ? { session: exchanged.data.session } : { session: null };
          }
        }
        if (sessionData.session) {
          const { error: supabaseError } = await supabase.auth.updateUser({ password: resetPassword });
          if (supabaseError) {
            setError(supabaseError.message || "Supabase could not update the password.");
            return;
          }
          await supabase.auth.signOut();
          setResetPassword("");
          setPassword("");
          setResetMessage("Password updated. You can sign in now.");
          setAuthView("login");
          window.history.replaceState({}, "", "/admin");
          return;
        }

        // A Supabase recovery URL must have an active recovery session. Never
        // fall through to the legacy local reset endpoint for a stale link.
        setAuthView("forgot");
        setError("This reset link has expired or was already used. Request a new reset email.");
        return;
      }
      const response = await fetch("/api/admin-auth/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: resetToken, otp: resetOtp, password: resetPassword }),
      });
      const result = await readAdminAuthResponse(response);
      if (!response.ok) {
        setError(result.error || "Could not reset the password.");
        return;
      }
      setResetPassword("");
      setPassword("");
      setResetMessage(result.message || "Password updated. You can sign in now.");
      setAuthView("login");
      window.history.replaceState({}, "", "/admin");
    } catch {
      setError("Could not connect to the password reset service. Check that the local server is running.");
    } finally {
      setLoading(false);
    }
  };

  if (!checked) return <div className="admin-auth-loading">Loading admin workspace…</div>;
  if (authenticated) return <AdminDashboard />;
  return <main className="admin-auth-page"><section className="admin-auth-card">
    <p className="eyebrow">FANZZY CONTROL ROOM</p>
    {authView === "login" && <>
      <h1>Admin sign in</h1>
      <p>Sign in to manage products, orders, stock, and store settings.</p>
      <form onSubmit={signIn}>
        <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
        <button className="admin-forgot-link" type="button" onClick={() => openAuthView("forgot")}>Forgot password?</button>
        {error && <p className="admin-auth-error" role="alert">{error}</p>}
        {resetMessage && <p className="admin-auth-success" role="status">{resetMessage}</p>}
        <button className="module-primary" type="submit" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="admin-install-login"><AdminInstallButton /></div>
    </>}
    {authView === "forgot" && <>
      <h1>Reset password</h1>
      <p>Enter your admin email and we’ll send a one-time password reset link.</p>
      <form onSubmit={requestPasswordReset}>
        <label>Admin email address<input type="email" value={resetEmail} readOnly autoComplete="email" required /></label>
        {error && <p className="admin-auth-error" role="alert">{error}</p>}
        {resetMessage && <p className="admin-auth-success" role="status">{resetMessage}</p>}
        <button className="module-primary" type="submit" disabled={loading || resetCooldown > 0}>{loading ? "Sending email…" : resetCooldown > 0 ? `Try again in ${resetCooldown}s` : "Send reset email"}</button>
        <button className="admin-auth-secondary" type="button" onClick={() => openAuthView("login")}>Back to sign in</button>
      </form>
    </>}
    {authView === "reset" && <>
      <h1>Choose a new password</h1>
      <p>Your email link has securely verified this password reset. Choose a new password below.</p>
      <form onSubmit={submitPasswordReset}>
        <label>New password<input type="password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} autoComplete="new-password" minLength={6} required /></label>
        {error && <p className="admin-auth-error" role="alert">{error}</p>}
        {resetMessage && <p className="admin-auth-success" role="status">{resetMessage}</p>}
        <button className="module-primary" type="submit" disabled={loading}>{loading ? "Updating password…" : "Update password"}</button>
        <button className="admin-auth-secondary" type="button" onClick={() => openAuthView("login")}>Back to sign in</button>
      </form>
    </>}
  </section></main>;
}

function useAdminUnreadItems(storageKey: string, itemIds: string[], ready: boolean) {
  const [seenIds, setSeenIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!ready || seenIds !== null) return;
    let saved: string[] | null = null;
    try {
      const value = browserLocalStorage.getItem(storageKey);
      const parsed: unknown = value ? JSON.parse(value) : null;
      if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) saved = parsed;
    } catch { /* Treat a damaged marker as a first visit. */ }
    const initial = new Set(saved ?? itemIds);
    setSeenIds(initial);
    if (!saved) browserLocalStorage.setItem(storageKey, JSON.stringify([...initial]));
  }, [itemIds, ready, seenIds, storageKey]);
  const unreadCount = seenIds === null ? 0 : itemIds.filter((id) => !seenIds.has(id)).length;
  const markRead = () => {
    if (seenIds === null) return;
    const next = new Set([...seenIds, ...itemIds]);
    setSeenIds(next);
    browserLocalStorage.setItem(storageKey, JSON.stringify([...next]));
  };
  return { unreadCount, markRead };
}

function AdminDashboard() {
  const [active, setActive] = useState("Overview");
  const defaultAdminLogo = `${siteAsset("fanzzy-mark.png")}?v=5c30513b67c2`;
  const [adminStoreLogo, setAdminStoreLogo] = useState(defaultAdminLogo);
  useLayoutEffect(() => {
    const cachedLogo = browserLocalStorage.getItem("fanzzy-store-logo")?.trim();
    if (cachedLogo) setAdminStoreLogo(cachedLogo);
  }, []);
  const workspaceRef = useRef<HTMLElement>(null);
  const productPulseRef = useRef<HTMLElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMobileMenu = () => setMobileMenuOpen(false);
  const scrollWorkspaceToTop = useCallback(() => {
    // Desktop scrolls the workspace panel. On mobile the document scrolls.
    workspaceRef.current?.scrollTo({ top: 0, behavior: "instant" });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  useLayoutEffect(() => {
    scrollWorkspaceToTop();
  }, [active, scrollWorkspaceToTop]);

  useEffect(() => {
    const syncAdminLogo = async () => {
      const remote = await fetchStoreSetting("storeLogo");
      const saved = remote.error
        ? browserLocalStorage.getItem("fanzzy-store-logo")
        : remote.value;
      setAdminStoreLogo(saved?.trim() || defaultAdminLogo);
    };
    const runSyncAdminLogo = () => { void syncAdminLogo().catch(() => undefined); };
    runSyncAdminLogo();
    window.addEventListener("storage", runSyncAdminLogo);
    window.addEventListener("fanzzy-store-logo-updated", runSyncAdminLogo);
    return () => {
      window.removeEventListener("storage", runSyncAdminLogo);
      window.removeEventListener("fanzzy-store-logo-updated", runSyncAdminLogo);
    };
  }, [defaultAdminLogo]);

  const [liveDate, setLiveDate] = useState(() => new Date());
  const indiaHour = Number(new Intl.DateTimeFormat("en-IN", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(liveDate));
  const greeting = indiaHour < 12 ? "Good morning" : indiaHour < 17 ? "Good afternoon" : indiaHour < 21 ? "Good evening" : "Good night";
  const [adminRoles, setAdminRoles] = useState<AdminRole[]>(defaultAdminRoles);
  const [activeRoleId, setActiveRoleId] = useState("vestano");
  const [reportsOpen, setReportsOpen] = useState(false);
  const [productScannerRequest, setProductScannerRequest] = useState(0);
  const [overviewProductDialogOpen, setOverviewProductDialogOpen] = useState(false);
  const [damageProductSku, setDamageProductSku] = useState("");
  const [posWorkspaceRequest, setPosWorkspaceRequest] = useState(0);
  const [reportView, setReportView] = useState<ReportView>("overview");
  const [workspaceQueries, setWorkspaceQueries] = useState<Record<string, string>>({});
  const query = workspaceQueries[active] || "";
  const setQuery = (value: string) => setWorkspaceQueries((current) => ({ ...current, [active]: value }));
  const [toast, setToast] = useState("");
  // The Overview has no visible period selector, so default it to the complete
  // confirmed-order history instead of silently hiding orders from prior months.
  const [dateRange, setDateRange] = useState<DateRange>("all-time");
  const [dashboardFromDate, setDashboardFromDate] = useState(() => `${new Date().toISOString().slice(0, 8)}01`);
  const [dashboardToDate, setDashboardToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dashboardOrders, setDashboardOrders] = useState<OrderRecord[]>(adminOrders);
  const [dashboardProducts, setDashboardProducts] = useState<AdminProduct[]>(adminProducts);
  const [productFilter, setProductFilter] = useState<ProductFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState("All categories");
  const [dashboardOrdersLoaded, setDashboardOrdersLoaded] = useState(false);
  const [sidebarRefundRequestIds, setSidebarRefundRequestIds] = useState<string[]>([]);
  const [sidebarRefundRequestsLoaded, setSidebarRefundRequestsLoaded] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setLiveDate(new Date()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const categories = useMemo(
    () => [
      "All categories",
      ...Array.from(new Set(dashboardProducts.map((product) => product.category))),
    ],
    [dashboardProducts],
  );
  useEffect(() => {
    if (categoryFilter !== "All categories" && !categories.includes(categoryFilter)) {
      setCategoryFilter("All categories");
    }
  }, [categories, categoryFilter]);
  const shownProducts = useMemo(
    () =>
      dashboardProducts.filter((product) => {
        const matchesQuery =
          `${product.name} ${product.sku} ${product.category}`
            .toLowerCase()
            .includes(query.toLowerCase());
        const matchesFilter =
          productFilter === "all" ||
          (productFilter === "low-stock" &&
            (product.stock < 10 || product.status === "Low stock")) ||
          (productFilter === "drafts" && product.status === "Draft");
        const matchesCategory =
          categoryFilter === "All categories" ||
          product.category === categoryFilter;
        return matchesQuery && matchesFilter && matchesCategory;
      }),
    [categoryFilter, dashboardProducts, productFilter, query],
  );
  const activeRole = adminRoles.find((role) => role.id === activeRoleId) ?? defaultAdminRoles[0];
  const canAccess = (section: string) => activeRole.permissions.includes(section as AdminPermission);
  const searchesCurrentWorkspace = ["Overview", "Orders", "Products"].includes(active);
  const searchLabel = active === "Orders"
    ? "Search orders by ID, customer, phone or product"
    : active === "Overview" ? "Search product overview"
    : active === "Products" ? "Search products, SKU, barcode or variant"
    : "Search products (press Enter)";
  const showProductPulse = useCallback(() => {
    if (active === "Overview") productPulseRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [active]);
  const updateTopbarSearch = (value: string) => {
    setQuery(value);
    showProductPulse();
  };
  const visibleMenu = menu.filter((item) => canAccess(item.label));
  const cancelledOrderCount = dashboardOrders.filter(hasRecordedCancellation).length;
  const cancellationNoticeIds = dashboardOrders.filter(hasRecordedCancellation).flatMap((order) =>
    order.cancellationRecords?.length
      ? order.cancellationRecords.map((record) => `${order.id}:${record.id}`)
      : [order.id],
  );
  const { unreadCount: unreadCancellationCount, markRead: markCancellationsRead } = useAdminUnreadItems(
    "fanzzy-admin-seen-cancellations", cancellationNoticeIds, dashboardOrdersLoaded,
  );
  const { unreadCount: unreadRefundCount, markRead: markRefundsRead } = useAdminUnreadItems(
    "fanzzy-admin-seen-refund-requests", sidebarRefundRequestIds, sidebarRefundRequestsLoaded,
  );
  const workspaceLabel = visibleMenu.find((item) => item.label === active)?.displayLabel ?? active;
  const roleInitials = activeRole.name.slice(0, 2).toUpperCase();
  const menuCounts: Record<string, number> = {
    Orders: dashboardOrders.length,
    "Cancelled orders": cancelledOrderCount,
    "Refund requests": sidebarRefundRequestIds.length,
    Products: dashboardProducts.length,
  };
  const menuUnreadCounts: Record<string, number> = {
    "Cancelled orders": unreadCancellationCount,
    "Refund requests": unreadRefundCount,
  };

  useEffect(() => {
    let active = true;
    const syncDashboardProducts = async () => {
      const remote = await fetchCatalogProducts();
      if (!active) return;
      if (!remote.error && remote.data !== null) {
        setDashboardProducts(remote.data.filter((product) => !isDemoProduct(product)).map((product) => ({
          name: product.name,
          sku: product.sku,
          category: product.category,
          stock: product.stock,
          price: formatAdminCurrency(product.price),
          cost: formatAdminCurrency(product.cost ?? 0),
          status: product.status,
          image: product.image || adminPlaceholderImage,
          hoverImage: product.hoverImage || product.image || adminPlaceholderImage,
           compareAt: product.compareAt,
         })));
        return;
      }
      try {
        const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
        const parsed = stored ? JSON.parse(stored) as Array<Partial<AdminProduct> & { price?: number | string; cost?: number | string }> : [];
        if (!Array.isArray(parsed)) return;
        setDashboardProducts(parsed.filter((product) => product.name && product.sku && !isDemoProduct(product)).map((product) => ({
          name: String(product.name),
          sku: String(product.sku),
          category: String(product.category || "Uncategorised"),
          stock: Number(product.stock) || 0,
          price: typeof product.price === "number" ? formatAdminCurrency(product.price) : String(product.price || "₹0"),
          cost: typeof product.cost === "number" ? formatAdminCurrency(product.cost) : String(product.cost || "₹0"),
          status: product.status || "Draft",
          image: String(product.image || adminPlaceholderImage),
          hoverImage: String(product.hoverImage || product.image || adminPlaceholderImage),
        })));
      } catch {
        setDashboardProducts([]);
      }
    };
    void syncDashboardProducts();
    const refreshDashboardProducts = () => { void syncDashboardProducts(); };
    const unsubscribeFromCatalogProducts = subscribeToCatalogProducts(() => {
      window.dispatchEvent(new Event("fanzzy-products-updated"));
    });
    window.addEventListener("focus", refreshDashboardProducts);
    window.addEventListener("storage", refreshDashboardProducts);
    window.addEventListener("fanzzy-products-updated", refreshDashboardProducts);
    return () => {
      active = false;
      unsubscribeFromCatalogProducts();
      window.removeEventListener("focus", refreshDashboardProducts);
      window.removeEventListener("storage", refreshDashboardProducts);
      window.removeEventListener("fanzzy-products-updated", refreshDashboardProducts);
    };
  }, []);

  useEffect(() => {
    const syncDashboardOrders = async () => {
      const remote = await fetchStoreOrders<OrderRecord>();
      const merged = new Map<string, OrderRecord>();
      remote.data?.forEach((order) => { if (order?.id && !isDemoOrder(order)) merged.set(order.id, order); });
      if (!isLocalTestPreview && (remote.error || remote.data === null)) {
        try {
          const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-orders"));
          const parsed = stored ? JSON.parse(stored) as OrderRecord[] : [];
          if (Array.isArray(parsed)) parsed.forEach((order) => {
            if (order?.id && !isDemoOrder(order) && !merged.has(order.id)) merged.set(order.id, order);
          });
        } catch {
          browserLocalStorage.removeItem(dataCacheKey("fanzzy-orders"));
        }
      }
      setDashboardOrders(Array.from(merged.values()).filter((order) => order?.date && order?.total && !isDemoOrder(order) && hasConfirmedPayment(order)));
      setDashboardOrdersLoaded(true);
    };
    void syncDashboardOrders();
    // Customer cancellations happen in a separate browser session, so the
    // admin sidebar also needs a short server refresh when no local event is
    // available to it.
    const dashboardOrderTimer = window.setInterval(() => { void syncDashboardOrders(); }, 2_000);
    const unsubscribeFromDashboardOrders = subscribeToStoreSetting("orders", syncDashboardOrders);
    window.addEventListener("storage", syncDashboardOrders);
    window.addEventListener("fanzzy-orders-updated", syncDashboardOrders);
    return () => {
      window.clearInterval(dashboardOrderTimer);
      unsubscribeFromDashboardOrders();
      window.removeEventListener("storage", syncDashboardOrders);
      window.removeEventListener("fanzzy-orders-updated", syncDashboardOrders);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const setRequestCount = (requests: RefundRequest[]) => {
      if (!active) return;
      const nextIds = requests.filter((request) => request.requestType === "Return")
        .map((request) => request.id).sort();
      setSidebarRefundRequestIds((current) => current.length === nextIds.length && current.every((id, index) => id === nextIds[index]) ? current : nextIds);
      setSidebarRefundRequestsLoaded(true);
    };
    const syncRefundRequestCount = async () => {
      const remote = await fetchStoreSetting("refundRequests");
      if (!active) return;
      const localRequests = parseRefundRequests(browserLocalStorage.getItem("fanzzy-refund-requests"));
      setRequestCount(remote.error ? localRequests : parseRefundRequests(remote.value));
    };
    // Do not briefly apply browser-cache data before every server poll. A
    // stale cache made the sidebar count (and the refund list below) flicker.
    const refresh = () => { void syncRefundRequestCount().catch(() => undefined); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "fanzzy-refund-requests") refresh();
    };
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("fanzzy-refund-requests")
      : null;
    channel?.addEventListener("message", (event) => {
      const incoming = event.data && typeof event.data === "object" && Array.isArray(event.data.requests)
        ? parseRefundRequests(JSON.stringify(event.data.requests))
        : [];
      if (incoming.length) setRequestCount(incoming);
      refresh();
    });
    refresh();
    const timer = window.setInterval(refresh, 1000);
    const unsubscribe = subscribeToStoreSetting("refundRequests", refresh);
    window.addEventListener("storage", onStorage);
    window.addEventListener("fanzzy-refund-requests-updated", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
      channel?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("fanzzy-refund-requests-updated", refresh);
    };
  }, []);

  const dashboardDelhiveryOrderKey = useMemo(
    () => dashboardOrders.filter((order) => order.delhiveryAwb && order.status !== "Delivered" && order.status !== "Cancelled").map((order) => `${order.id}::${order.delhiveryAwb}`).sort().join("|"),
    [dashboardOrders],
  );

  useEffect(() => {
    if (!dashboardDelhiveryOrderKey) return;
    const orderWaybills = dashboardDelhiveryOrderKey.split("|").map((value) => {
      const [id, waybill] = value.split("::");
      return { id, waybill };
    });
    const refreshDashboardTracking = async () => {
      await Promise.all(orderWaybills.map(({ id, waybill }) => adminApiFetch("/delhivery/track", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: id, waybill }),
        cache: "no-store",
      }).catch(() => undefined)));
    };
    void refreshDashboardTracking();
    const trackingTimer = window.setInterval(() => { void refreshDashboardTracking(); }, 60_000);
    return () => window.clearInterval(trackingTimer);
  }, [dashboardDelhiveryOrderKey]);

  useEffect(() => {
    const syncRoles = () => {
      setAdminRoles(defaultAdminRoles);
      setActiveRoleId("vestano");
      browserLocalStorage.setItem("fanzzy-admin-roles", JSON.stringify(defaultAdminRoles));
      browserLocalStorage.setItem("fanzzy-active-admin-role", "vestano");
    };
    syncRoles();
    window.addEventListener("fanzzy-store-settings-updated", syncRoles);
    return () => window.removeEventListener("fanzzy-store-settings-updated", syncRoles);
  }, []);

  useEffect(() => {
    if (!canAccess(active)) setActive(canAccess("Overview") ? "Overview" : (visibleMenu[0]?.label ?? "Overview"));
    // The role controls the visible workspace; this keeps a previously selected page from leaking across roles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoleId, adminRoles]);

  const customDashboardOrders = dashboardOrders.filter((order) => {
    if (!dashboardFromDate && !dashboardToDate) return true;
    if (dashboardFromDate && order.date < dashboardFromDate) return false;
    if (dashboardToDate && order.date > dashboardToDate) return false;
    return true;
  });
  const currentDate = new Date().toISOString().slice(0, 10);
  const monthStart = `${currentDate.slice(0, 8)}01`;
  const previousMonth = new Date(`${monthStart}T00:00:00`);
  previousMonth.setMonth(previousMonth.getMonth() - 1);
  const previousMonthStart = previousMonth.toISOString().slice(0, 8) + "01";
  const previousMonthEnd = `${monthStart}`;
  const dashboardPeriodOrders = dateRange === "custom"
    ? customDashboardOrders
    : dashboardOrders.filter((order) => dateRange === "all-time"
      || (dateRange === "today" && order.date === currentDate)
      || (dateRange === "this-month" && order.date >= monthStart && order.date <= currentDate)
      || (dateRange === "last-month" && order.date >= previousMonthStart && order.date < previousMonthEnd));
  const isDeliveredOrder = (order: OrderRecord) => order.status === "Delivered" || order.paymentStatus === "cod_collected" || /delivered/i.test(`${order.delhiveryLiveStatus || ""} ${order.delhiveryLiveStatusType || ""}`);
  const revenueOrders = activeReportSales(dashboardPeriodOrders).filter((order) => order.paymentMethod !== "cod" || isDeliveredOrder(order));
  const pendingCodOrders = dashboardPeriodOrders.filter((order) => order.paymentMethod === "cod" && order.status !== "Cancelled" && !isDeliveredOrder(order));
  const periodRevenue = revenueOrders.reduce((total, order) => total + (Number(order.total.replace(/[^0-9.]/g, "")) || 0), 0);
  const pendingCodAmount = pendingCodOrders.reduce((total, order) => total + (Number(order.total.replace(/[^0-9.]/g, "")) || 0), 0);
  const periodCustomers = new Set(dashboardPeriodOrders.map((order) => order.phone || order.customerName || order.id)).size;
  const liveMetrics = {
    revenue: formatAdminCurrency(periodRevenue),
    codPending: formatAdminCurrency(pendingCodAmount),
    orders: String(dashboardPeriodOrders.length),
    average: formatAdminCurrency(revenueOrders.length ? periodRevenue / revenueOrders.length : 0),
    customers: String(periodCustomers),
    growth: ["—", "—", "—", "—"],
  };
  const displayedMetrics = liveMetrics;
  const trend = revenueTrend(revenueOrders);
  const distribution = orderDistribution(dashboardPeriodOrders);
  const recentDashboardOrders = [...dashboardPeriodOrders].sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date)).slice(0, 4);
  const metricNote = dateRange === "this-month"
    ? "vs. last month"
    : dateRange === "all-time"
      ? "All confirmed orders"
      : dateRange === "today"
        ? "Today's confirmed orders"
      : dateRange === "custom"
        ? "Selected dates"
        : "Selected period";
  const dateLabels: Record<DateRange, string> = {
    today: "Today",
    "this-month": "This month",
    "last-month": "Last month",
    "all-time": "All time",
    custom: dashboardFromDate || dashboardToDate ? `${dashboardFromDate || "Start"} → ${dashboardToDate || "End"}` : "Custom range",
  };
  const notify = (message: string, durationMs = 2_200) => {
    if (message === "Preview opened") {
      window.location.assign(`${siteBasePath}/`);
      return;
    }
    if (message === "New product form opened")
      setActive("Products");
    setToast(message);
    window.setTimeout(() => setToast(""), durationMs);
  };
  const logOut = async () => {
    try {
      if (staticPagesMode) {
        await supabase?.auth.signOut();
      } else {
        await fetch("/api/admin-auth", { method: "DELETE", cache: "no-store" });
      }
    } finally {
      window.location.assign(`${siteBasePath}/admin`);
    }
  };
  const selectDefaultNumericValue = (event: FocusEvent<HTMLElement>) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number" || (input.value !== "0" && input.value !== "1")) return;
    window.requestAnimationFrame(() => {
      if (document.activeElement === input && (input.value === "0" || input.value === "1")) input.select();
    });
  };
  return (
    <main className="admin-shell" onFocusCapture={selectDefaultNumericValue}>
      <aside className="admin-sidebar" onKeyDown={(event) => {
        if (event.key === "Escape" && mobileMenuOpen) {
          closeMobileMenu();
          menuToggleRef.current?.focus();
        }
      }}>
        <div className="admin-brand">
          <a href={`${siteBasePath}/`} className="admin-brand-link" aria-label="Fanzzy control room, view storefront">
            <span className="admin-brand-mark" data-custom={adminStoreLogo !== defaultAdminLogo} aria-hidden="true"><img src={adminStoreLogo} alt="" onError={() => setAdminStoreLogo(defaultAdminLogo)} /></span>
            <span><strong>Fanzzy</strong><small>Admin Portal</small></span>
          </a>
          <button
            ref={menuToggleRef}
            type="button"
            className="admin-mobile-menu-toggle"
            aria-controls="admin-workspace-navigation"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((open) => !open)}
          >
            {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            {mobileMenuOpen ? "Close" : "Menu"}
          </button>
        </div>
        <div className="admin-sidebar-body" id="admin-workspace-navigation" data-open={mobileMenuOpen}>
          <div className="admin-profile">
            <div className="avatar" aria-hidden="true">{roleInitials}</div>
            <div>
              <strong>{activeRole.name}</strong>
              <small>{activeRole.title}</small>
            </div>
          </div>
          <nav className="admin-nav" aria-label="Admin workspaces">
            {workspaceSections.map((section) => {
              const entries = visibleMenu.filter((item) => item.section === section);
              if (!entries.length) return null;
              return <div className="admin-nav-section" key={section}>
                <p className="admin-label">{section}</p>
                {entries.map((item) => item.label === "Reports" ? (
                  <div className="admin-nav-group" key={item.label}>
                    <button
                      className={active === item.label ? "active" : ""}
                      onClick={() => { setActive("Reports"); setReportsOpen((current) => !current); }}
                      aria-expanded={reportsOpen}
                      aria-current={active === item.label ? "page" : undefined}
                    >
                      <item.icon className="nav-icon" aria-hidden="true" />
                      {item.label}
                      <span className="nav-chevron">{reportsOpen ? "−" : "+"}</span>
                    </button>
                    {reportsOpen && <div className="admin-subnav">
                      {([
                        ["overview", "All reports"],
                        ["sales", "Sales report"],
                        ["category", "Category report"],
                        ["item", "Item report"],
                        ["top-selling", "Top-selling item report"],
                        ["inventory", "Inventory / aged report"],
                        ["orders", "Order status report"],
                        ["damaged", "Damaged items report"],
                      ] as Array<[ReportView, string]>).map(([view, label]) => <button key={view} className={active === "Reports" && reportView === view ? "active" : ""} onClick={() => { setActive("Reports"); setReportView(view); setReportsOpen(true); closeMobileMenu(); }}>{label}</button>)}
                    </div>}
                  </div>
                ) : item.label === "POS" ? (
                  <Link
                    key={item.label}
                    className="admin-pos-launch"
                    href={`${siteBasePath}/pos`}
                    prefetch
                  >
                    <item.icon className="nav-icon" aria-hidden="true" />
                    {item.displayLabel || item.label}
                    <span className="admin-pos-launch-mark" aria-hidden="true">↗</span>
                  </Link>
                ) : (
                  <button
                    key={item.label}
                    className={active === item.label ? "active" : ""}
                    aria-current={active === item.label ? "page" : undefined}
                    onClick={() => {
                      closeMobileMenu();
                      if (item.label === "Product Image Scanner") {
                        setActive(item.label);
                        setProductScannerRequest((current) => current + 1);
                        return;
                      }
                      if (item.label === "POS") {
                        setActive(item.label);
                        setPosWorkspaceRequest((current) => current + 1);
                        return;
                      }
                      if (item.label === "Products" && active === "Products") scrollWorkspaceToTop();
                      if (item.label === "Cancelled orders") markCancellationsRead();
                      if (item.label === "Refund requests") markRefundsRead();
                      setActive(item.label);
                    }}
                  >
                    <item.icon className="nav-icon" aria-hidden="true" />
                    {item.displayLabel || item.label}
                    {menuUnreadCounts[item.label] > 0 && <span className="admin-nav-unread" role="status" aria-label={`${menuUnreadCounts[item.label]} new ${item.label.toLowerCase()}`} />}
                    {menuCounts[item.label] !== undefined && <b>{menuCounts[item.label]}</b>}
                  </button>
                ))}
              </div>;
            })}
          </nav>
          <div className="admin-install-sidebar"><AdminInstallButton /></div>
          <div className="sidebar-actions">
            <button className={active === "Settings" ? "active" : ""} onClick={() => {
              if (canAccess("Settings")) { setActive("Settings"); closeMobileMenu(); }
              else notify(`${activeRole.title} cannot access Settings`);
            }}>
              <Settings className="nav-icon" aria-hidden="true" />Settings
            </button>
            <button onClick={() => void logOut()}>
              <span className="nav-icon">↪</span>Log out
            </button>
            <a href={`${siteBasePath}/`}>
              <span className="nav-icon">↩</span>Storefront
            </a>
          </div>
        </div>
      </aside>
      <section
        ref={workspaceRef}
        className={`admin-content ${active !== "Overview" ? "module-active" : ""}`}
      >
        <header className="admin-topbar">
          <div className="admin-topbar-location"><span>Workspace</span><strong>{workspaceLabel}</strong></div>
          <form className="admin-search" role="search" aria-label={searchLabel} onSubmit={(event) => {
            event.preventDefault();
            if (!searchesCurrentWorkspace && query.trim() && canAccess("Products")) {
              setWorkspaceQueries((current) => ({ ...current, Products: query }));
              setActive("Products");
            }
          }}>
            <button className="admin-search-submit" type="submit" aria-label="Run search" disabled={!searchesCurrentWorkspace && !canAccess("Products")}>
              <Search size={17} aria-hidden="true" />
            </button>
            <input
              type="search"
              value={query}
              onChange={(event) => updateTopbarSearch(event.target.value)}
              onFocus={showProductPulse}
              placeholder={searchLabel}
              aria-label={searchLabel}
              disabled={!searchesCurrentWorkspace && !canAccess("Products")}
            />
          </form>
          <div className="admin-top-actions">
            <button className="admin-preview-button" type="button" onClick={() => window.open(`${siteBasePath}/`, "_blank", "noopener,noreferrer")}>
              Preview store <ArrowUpRight size={14} aria-hidden="true" />
            </button>
            <button className="admin-logout-button" onClick={() => void logOut()}>
              Log out
            </button>
            <div className="mini-avatar" title={activeRole.name} aria-hidden="true">{roleInitials}</div>
          </div>
        </header>
        {active === "Overview" ? <div className="admin-page-heading admin-overview-heading">
          <div>
            <p className="eyebrow">{liveDate.toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
            <h1>
              {greeting}, <span className="admin-greeting-name">{activeRole.name}</span>
            </h1>
            <p className="subcopy">
              Here&apos;s what&apos;s happening across Fanzzy today.
            </p>
            <a className="admin-hero-cta" href={`${siteBasePath}/`} target="_blank" rel="noopener noreferrer">View Store <ArrowUpRight size={17} aria-hidden="true" /></a>
          </div>
            <img className="admin-overview-art" src={localPreviewImageSource(siteAsset("admin-jewelry-hero.webp"))} alt="" width={1536} height={512} />
            <div className="dashboard-date-picker">
              <label className="date-control">
                <CalendarDays size={16} aria-hidden="true" />
                <span className="admin-visually-hidden">Date filter</span>
                <select value={dateRange} onChange={(event) => setDateRange(event.target.value as DateRange)}>
                  <option value="all-time">All time</option>
                  <option value="today">Today</option>
                  <option value="this-month">This month</option>
                  <option value="last-month">Last month</option>
                  <option value="custom">Custom dates</option>
                </select>
              </label>
              {dateRange === "custom" && (
                <div className="dashboard-date-fields">
                  <label>
                    From
                    <input type="date" value={dashboardFromDate} onChange={(event) => setDashboardFromDate(event.target.value)} />
                  </label>
                  <label>
                    To
                    <input type="date" value={dashboardToDate} onChange={(event) => setDashboardToDate(event.target.value)} />
                  </label>
                </div>
              )}
            </div>
        </div> : <h1 className="admin-visually-hidden">{workspaceLabel}</h1>}
        {active !== "Overview" && (
          <ModuleWorkspace module={active} onNotify={notify} reportView={reportView} productScannerRequest={productScannerRequest} posWorkspaceRequest={posWorkspaceRequest} searchQuery={query} onSearchChange={setQuery} damageProductSku={damageProductSku} onDamageRequestHandled={() => setDamageProductSku("")} onRecordDamage={(sku) => {
            if (!canAccess("Products")) return notify("Products access is needed to record damaged stock");
            setDamageProductSku(sku);
          }} />
        )}
        {active === "Overview" && overviewProductDialogOpen && <ProductLibraryWorkspace onNotify={notify} productDialogOnly onProductDialogClose={() => setOverviewProductDialogOpen(false)} />}
        <div className="stats-grid">
          <Stat
            icon={Banknote}
            label="Revenue"
            value={displayedMetrics.revenue}
            change={displayedMetrics.growth[0]}
            note={metricNote}
          />
          <Stat
            icon={Wallet}
            label="COD Amount Pending"
            value={displayedMetrics.codPending}
            change="—"
            note={`${pendingCodOrders.length} awaiting delivery`}
          />
          <Stat
            icon={ShoppingBag}
            label="Orders"
            value={displayedMetrics.orders}
            change={displayedMetrics.growth[1]}
            note={metricNote}
          />
          <Stat
            icon={ReceiptText}
            label="Average order"
            value={displayedMetrics.average}
            change={displayedMetrics.growth[2]}
            note={metricNote}
          />
          <Stat
            icon={UsersRound}
            label="New customers"
            value={displayedMetrics.customers}
            change={displayedMetrics.growth[3]}
            note={metricNote}
          />
        </div>
        <div className="dashboard-grid">
          <section className="panel sales-panel">
            <div className="panel-heading">
              <div className="overview-panel-title">
                <ChartNoAxesColumn className="overview-panel-icon" size={19} aria-hidden="true" />
                <div>
                  <p className="eyebrow">REVENUE OVERVIEW</p>
                  <h2>Sales performance</h2>
                </div>
              </div>
              <div className="chart-legend">
                <span>
                  <i className="dot wine-dot" />
                  {dateLabels[dateRange]}
                </span>
              </div>
            </div>
            <div className="chart-value">
              {displayedMetrics.revenue} <span>{dateRange === "custom" ? "Selected dates" : displayedMetrics.growth[0] !== "—" ? displayedMetrics.growth[0] : null}</span>
            </div>
            <div className="sales-chart">
              <div className="chart-y">
                {[1, .75, .5, .25, 0].map((fraction) => <span key={fraction}>{Math.round(trend.ceiling * fraction).toLocaleString("en-IN")}</span>)}
              </div>
              <div className="chart-area">
                <div className="grid-lines">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <svg
                  viewBox="0 0 640 190"
                  preserveAspectRatio="none"
                  aria-label="Revenue trend chart"
                >
                  <defs><linearGradient id="admin-revenue-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8a2334" stopOpacity=".35" /><stop offset="100%" stopColor="#8a2334" stopOpacity=".02" /></linearGradient></defs>
                  {trend.area && <path d={trend.area} fill="url(#admin-revenue-fill)" />}
                  {trend.line && <path d={trend.line} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
                  {trend.points.map((point) => <circle key={point.date} cx={point.x} cy={point.y} r="4" fill="#fff7f0" stroke="currentColor" strokeWidth="2"><title>{point.label}: {formatAdminCurrency(point.value)}</title></circle>)}
                </svg>
                <div className="chart-x">
                  {trend.points.length ? trend.points.filter((_, index) => index % Math.max(1, Math.ceil(trend.points.length / 6)) === 0 || index === trend.points.length - 1).map((point) => <span key={point.date}>{point.label}</span>) : <span>No sales data yet</span>}
                </div>
              </div>
            </div>
          </section>
          <section className="panel order-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">LIVE PULSE</p>
                <h2>Order status</h2>
              </div>
              <button
                className="panel-link"
                onClick={() => setActive("Orders")}
              >
                View all ↗
              </button>
            </div>
            <div className="order-ring" style={{ background: distribution.background }} role="img" aria-label={distribution.statuses.map((status) => `${status.label}: ${status.count}`).join(", ")}>
              <div>
                <strong>{displayedMetrics.orders}</strong>
                <span>Total orders</span>
              </div>
            </div>
            <div className="status-list">
              {distribution.statuses.filter((status) => status.count > 0 || status.label !== "Cancelled").map((status) => <div className="status-item" key={status.label}><span><i className="dot" style={{ background: status.color }} />{status.label}</span><strong>{status.count}</strong></div>)}
            </div>
          </section>
        </div>
        {active === "Overview" && <section className="panel admin-recent-orders">
          <div className="panel-heading"><h2>Recent Orders</h2><button className="panel-link" onClick={() => setActive("Orders")}>View all orders <ArrowUpRight size={17} aria-hidden="true" /></button></div>
          <div className="admin-recent-table-scroll"><table>
            <thead><tr><th>Order ID</th><th>Customer</th><th>Items</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
            <tbody>{recentDashboardOrders.map((order) => {
              const firstItem = order.items?.[0];
              const image = firstItem?.variantImage || firstItem?.image;
              const quantity = order.items?.reduce((sum, item) => sum + item.quantity, 0) || 0;
              return <tr key={order.id}>
                <td><strong>{order.id}</strong></td>
                <td><span className="admin-recent-customer"><span className="admin-customer-initials" aria-hidden="true">{order.customerName.split(/\s+/).map((name) => name[0]).slice(0, 2).join("")}</span>{order.customerName || "Walk-in customer"}</span></td>
                <td><span className="admin-recent-items">{image ? <img src={localPreviewImageSource(image)} alt={firstItem?.name || ""} /> : <ShoppingBag size={22} aria-hidden="true" />}{quantity} {quantity === 1 ? "item" : "items"}</span></td>
                <td className="admin-recent-amount">{order.total}</td>
                <td><span className={`admin-order-badge status-${(order.returnStatus || order.status).toLowerCase()}`}>{order.returnStatus || order.status}</span></td>
                <td>{new Date(`${order.date.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</td>
              </tr>;
            })}</tbody>
          </table>{!recentDashboardOrders.length && <p className="admin-recent-empty">No orders in this period. Choose another date range to see your orders.</p>}</div>
        </section>}
        <div className="lower-grid">
          <section className="panel products-panel" ref={productPulseRef}>
            <div className="panel-heading">
              <div className="overview-panel-title">
                <Package className="overview-panel-icon" size={19} aria-hidden="true" />
                <div>
                  <p className="eyebrow">CATALOG HEALTH</p>
                  <h2>Product pulse</h2>
                </div>
              </div>
              <button
                className="panel-link"
                onClick={() => setActive("Products")}
              >
                Manage catalog ↗
              </button>
            </div>
            <div className="table-tools">
              <div className="table-filters">
                <div className="table-tabs">
                  <button
                    className={productFilter === "all" ? "active" : ""}
                    onClick={() => setProductFilter("all")}
                  >
                    All products <b>{shownProducts.length}</b>
                  </button>
                  <button
                    className={productFilter === "low-stock" ? "active" : ""}
                    onClick={() => setProductFilter("low-stock")}
                  >
                    Low stock <b>{dashboardProducts.filter((product) => product.stock < 10 || product.status === "Low stock").length}</b>
                  </button>
                  <button
                    className={productFilter === "drafts" ? "active" : ""}
                    onClick={() => setProductFilter("drafts")}
                  >
                    Drafts <b>{dashboardProducts.filter((product) => product.status === "Draft").length}</b>
                  </button>
                </div>
                <select
                  className="category-filter"
                  aria-label="Filter products by category"
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value)}
                >
                  {categories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </div>
              <button
                className="add-product"
                onClick={() => {
                  if (!canAccess("Products")) return notify("Products access is needed to add a product");
                  setOverviewProductDialogOpen(true);
                }}
              >
                + Add product
              </button>
            </div>
            <div className="product-table">
              <div className="table-row table-header">
                <span>Product</span>
                <span>Category</span>
                <span>Inventory</span>
                <span>Weighted cost</span>
                <span>Price</span>
                <span>Status</span>
                <span />
              </div>
              {shownProducts.map((product) => (
                <div className="table-row" key={product.sku}>
                  <div className="table-product">
                    {product.image ? <img src={localPreviewImageSource(product.image)} alt="" /> : <span className="admin-order-item-placeholder" aria-hidden="true">✦</span>}
                    <span>
                      <strong>{product.name}</strong>
                      <small>{product.sku}</small>
                    </span>
                  </div>
                  <span>{product.category}</span>
                  <span className={product.stock < 10 ? "low-stock" : ""}>
                    {product.stock === 0
                      ? "Out of stock"
                      : `${product.stock} in stock`}
                  </span>
                  <span>{product.weightedAverageCost !== undefined ? formatMoney(product.weightedAverageCost) : parseMoney(product.cost) > 0 ? product.cost : "Unavailable"}</span>
                  <span>{product.price}</span>
                  <span>
                    <i
                      className={`status-pill ${product.status.toLowerCase().replace(" ", "-")}`}
                    >
                      {product.status}
                    </i>
                  </span>
                </div>
              ))}
            </div>
            {shownProducts.length === 0 && (
              <p className="empty-filter">No products match these filters.</p>
            )}
          </section>
        </div>
        <div className="admin-footer">
          <span>Fanzzy control room · v1.0</span>
          <span>
            All systems operational <i className="status-light" />
          </span>
        </div>
      </section>
      {toast && (
        <div className="admin-toast">
          {toast} <span>✦</span>
        </div>
      )}
    </main>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  change,
  note,
}: {
  icon: typeof Banknote;
  label: string;
  value: string;
  change: string;
  note: string;
}) {
  return (
    <div className="stat-card">
      <span className="stat-icon"><Icon size={18} aria-hidden="true" /></span>
      <p className="eyebrow">{label}</p>
      <strong>{value}</strong>
      <div className="stat-detail">
        {change !== "—" && <span className="stat-change">{change}</span>}
        <small>{note}</small>
      </div>
    </div>
  );
}
function Status({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <div className="status-item">
      <span>
        <i className={`dot ${color}-dot`} />
        {label}
      </span>
      <strong>{value}</strong>
    </div>
  );
}
function Task({
  label,
  tone,
  onClick,
}: {
  label: string;
  tone: string;
  onClick: () => void;
}) {
  return (
    <button className="task-row" onClick={onClick}>
      <span className={`task-check ${tone}`} />
      {label}
      <span className="task-arrow">↗</span>
    </button>
  );
}

function AnnouncementPanel({
  onNotify,
  module = false,
}: {
  onNotify: (message: string) => void;
  module?: boolean;
}) {
  const [text, setText] = useState(
    "Complimentary shipping on orders above ₹999",
  );

  useEffect(() => {
    let active = true;
    const loadAnnouncement = async () => {
      const remote = await fetchStoreSetting("announcement");
      if (active && !remote.error && remote.value !== null) {
        setText(remote.value);
        browserLocalStorage.setItem("fanzzy-announcement", remote.value);
        return;
      }
      const stored = browserLocalStorage.getItem("fanzzy-announcement");
      if (active && stored !== null) setText(stored);
    };
    void loadAnnouncement();
    return () => {
      active = false;
    };
  }, []);

  const saveAnnouncement = async () => {
    const nextText = text.trim();
    const remoteError = await saveStoreSetting("announcement", nextText);
    browserLocalStorage.setItem("fanzzy-announcement", nextText);
    window.dispatchEvent(new Event("fanzzy-announcement-updated"));
    onNotify(
      remoteError
        ? "Saved locally; Supabase needs its tables"
        : "Announcement updated on storefront",
    );
  };

  return (
    <section className={`panel announcement-panel${module ? " announcement-module" : ""}`}>
      <div>
        <p className="eyebrow">STOREFRONT CONTENT</p>
        <h2>Announcement bar</h2>
        <p className="announcement-panel-copy">
          Edit the message shown above the Fanzzy header. Changes are saved to
          the shared storefront settings.
        </p>
      </div>
      <div className="announcement-editor">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="Announcement bar text"
        />
        <button className="announcement-save" onClick={saveAnnouncement}>
          Save message
        </button>
      </div>
    </section>
  );
}

function SuppliersWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [supplierName, setSupplierName] = useState("");
  const [defaultSupplierId, setDefaultSupplierId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const remote = await fetchStoreSetting("suppliers");
      const stored = remote.value || browserLocalStorage.getItem(localSuppliersKey);
      const parsedSuppliers = parseSupplierRecords(stored);
      const ensured = ensurePreferredSupplier(parsedSuppliers);
      const next = ensured.suppliers;
      if (!active) return;
      setSuppliers(next);
      setDefaultSupplierId(next.find((supplier) => supplier.isDefault)?.id || null);
      if (remote.value || ensured.changed) {
        if (ensured.changed) await saveStoreSetting("suppliers", JSON.stringify(next));
        persistSuppliers(next);
      }
    };
    const sync = () => {
      const next = parseSupplierRecords(browserLocalStorage.getItem(localSuppliersKey));
      setSuppliers(next);
      setDefaultSupplierId(next.find((supplier) => supplier.isDefault)?.id || null);
    };
    void load();
    window.addEventListener("fanzzy-suppliers-updated", sync);
    window.addEventListener("storage", sync);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-suppliers-updated", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const resetForm = () => {
    setSupplierName("");
    setEditingId(null);
  };
  const save = async () => {
    const name = supplierName.trim();
    if (!name) return onNotify("Enter a supplier bill name");
    if (suppliers.some((supplier) => supplier.id !== editingId && supplier.name.toLowerCase() === name.toLowerCase())) {
      return onNotify("That supplier already exists");
    }
    const next = editingId
      ? suppliers.map((supplier) => supplier.id === editingId ? { ...supplier, name } : supplier)
      : [...suppliers, { id: `supplier-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, createdAt: new Date().toISOString(), isDefault: false }];
    setSaving(true);
    const remoteError = await saveStoreSetting("suppliers", JSON.stringify(next));
    persistSuppliers(next);
    setSuppliers(next);
    setDefaultSupplierId(next.find((supplier) => supplier.isDefault)?.id || null);
    resetForm();
    setSaving(false);
    onNotify(remoteError ? "Supplier saved locally; shared settings need attention" : editingId ? "Supplier updated" : "Supplier created");
  };
  const remove = async (supplier: SupplierRecord) => {
    if (!window.confirm(`Delete supplier bill “${supplier.name}”? Existing products will keep this saved name.`)) return;
    const next = suppliers.filter((item) => item.id !== supplier.id);
    const remoteError = await saveStoreSetting("suppliers", JSON.stringify(next));
    persistSuppliers(next);
    setSuppliers(next);
    setDefaultSupplierId(next.find((item) => item.isDefault)?.id || null);
    if (editingId === supplier.id) resetForm();
    onNotify(remoteError ? "Supplier removed locally; shared settings need attention" : "Supplier removed");
  };
  const setDefault = async (supplier: SupplierRecord) => {
    const nextDefaultId = defaultSupplierId === supplier.id ? null : supplier.id;
    const next = suppliers.map((item) => ({ ...item, isDefault: item.id === nextDefaultId }));
    setSaving(true);
    const remoteError = await saveStoreSetting("suppliers", JSON.stringify(next));
    persistSuppliers(next);
    setSuppliers(next);
    setDefaultSupplierId(nextDefaultId);
    setSaving(false);
    onNotify(remoteError ? "Default saved locally; shared settings need attention" : nextDefaultId ? `${supplier.name} is now the default supplier` : "Default supplier cleared");
  };
  return (
    <section className="panel module-workspace suppliers-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">PURCHASE SETUP</p>
          <h2>Vendor setup</h2>
          <p>Create vendor bill names that can be selected while entering products.</p>
        </div>
        <div className="module-summary supplier-count-summary"><span><i className="status-light" />Shared vendor list</span><span>{defaultSupplierId ? `Default: ${suppliers.find((supplier) => supplier.id === defaultSupplierId)?.name || "—"}` : "No default selected"}</span></div>
      </div>
      <div className="supplier-form-card">
        <div><p className="eyebrow">{editingId ? "EDIT VENDOR" : "NEW VENDOR"}</p><h3>{editingId ? "Update vendor bill" : "Create vendor bill"}</h3><p>Use the name exactly as it appears on the vendor invoice.</p></div>
        <div className="supplier-form-row">
          <label>Vendor bill name<input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} placeholder="e.g. ABC Jewellery Traders" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save(); } }} /></label>
          <div className="module-actions"><button className="module-primary" type="button" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Create vendor"}</button>{editingId && <button className="module-secondary" type="button" onClick={resetForm}>Cancel</button>}</div>
        </div>
      </div>
      <div className="supplier-list">
        {suppliers.map((supplier, index) => <article className="supplier-row" key={supplier.id}><span className="module-row-number">{String(index + 1).padStart(2, "0")}</span><div><strong>{supplier.name}</strong><small>Available when adding a product</small>{supplier.isDefault && <em>Default for new products</em>}</div><div className="module-actions"><button className={`supplier-default-toggle${supplier.isDefault ? " is-default" : ""}`} type="button" onClick={() => void setDefault(supplier)} disabled={saving}>{supplier.isDefault ? "Default vendor" : "Make default"}</button><button className="module-secondary" type="button" onClick={() => { setEditingId(supplier.id); setSupplierName(supplier.name); }}>Edit</button><button className="module-secondary delete-action" type="button" onClick={() => void remove(supplier)}>Delete</button></div></article>)}
        {!suppliers.length && <div className="supplier-empty"><strong>No vendor bills yet</strong><span>Create a vendor bill name here, then select it when adding a product.</span></div>}
      </div>
    </section>
  );
}

function LegacyPurchaseEntryWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [entries, setEntries] = useState<PurchaseEntry[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [products, setProducts] = useState<Array<{ name: string; sku: string; category: string; cost?: number; price: number; stock: number; createdAt?: string; firstCreatedAt?: string; initialQuantity?: number; supplierName?: string }>>([]);
  const [filterSupplier, setFilterSupplier] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [weightedCosts, setWeightedCosts] = useState<Record<string, WeightedAverageCost>>({});
  const [form, setForm] = useState({ supplierName: "", productSku: "", entryAt: new Date().toISOString().slice(0, 16), quantity: "1", costPerUnit: "", notes: "" });

  const load = async () => {
    setLoading(true);
    const [entriesRemote, suppliersRemote, supplierNamesRemote, initialQuantitiesRemote, ordersRemote, catalogRemote, variantsRemote, sizeStockRemote, variantTypeRemote, weightedCostsRemote] = await Promise.all([
      fetchStoreSetting("purchaseEntries"),
      fetchStoreSetting("suppliers"),
      fetchStoreSetting("productSupplierNames"),
      fetchStoreSetting("productInitialQuantitiesV5"),
      fetchStoreOrders<OrderRecord>(),
      fetchCatalogProducts(),
      fetchStoreSetting("productVariants"),
      fetchStoreSetting("productSizeStock"),
      fetchStoreSetting("productVariantType"),
      fetchStoreSetting(weightedAverageCostsSettingKey),
    ]);
    const storedEntries = entriesRemote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localPurchaseEntriesKey) : null);
    const nextEntries = parsePurchaseEntries(storedEntries);
    const nextWeightedCosts = parseWeightedAverageCosts(
      weightedCostsRemote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localWeightedAverageCostsKey) : null),
    );
    const storedSuppliers = suppliersRemote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localSuppliersKey) : null);
    const nextSuppliers = ensurePreferredSupplier(parseSupplierRecords(storedSuppliers)).suppliers;
    let supplierNames: Record<string, string> = {};
    try {
      const parsed = JSON.parse(supplierNamesRemote.value || "{}") as Record<string, unknown>;
      if (parsed && typeof parsed === "object") supplierNames = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    } catch {
      supplierNames = {};
    }
    let variantsBySku: Record<string, Array<{ stock?: number }>> = {};
    let sizeStockBySku: Record<string, Record<string, number>> = {};
    let variantTypeBySku: Record<string, ProductVariantType> = {};
    try {
      const parsed = JSON.parse(variantsRemote.value || "{}") as Record<string, Array<{ stock?: number }>>;
      if (parsed && typeof parsed === "object") variantsBySku = parsed;
    } catch {
      variantsBySku = {};
    }
    try {
      const parsed = JSON.parse(sizeStockRemote.value || "{}") as Record<string, Record<string, number>>;
      if (parsed && typeof parsed === "object") sizeStockBySku = parsed;
    } catch {
      sizeStockBySku = {};
    }
    try {
      const parsed = JSON.parse(variantTypeRemote.value || "{}") as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        variantTypeBySku = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"));
      }
    } catch {
      variantTypeBySku = {};
    }
    type PurchaseSourceProduct = {
      name: string;
      sku: string;
      category?: string;
      stock?: number;
      price?: number;
      cost?: number;
      createdAt?: string;
      supplierName?: string;
      variants?: Array<{ stock?: number }>;
      sizeStock?: Record<string, number>;
      variantType?: ProductVariantType;
    };
    const localCatalogProducts: PurchaseSourceProduct[] = typeof window !== "undefined" ? (() => {
      try {
        const parsed = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-products")) || "[]") as Array<Partial<PurchaseSourceProduct>>;
        return Array.isArray(parsed)
          ? parsed.filter((product): product is PurchaseSourceProduct => typeof product.sku === "string" && Boolean(product.sku) && typeof product.name === "string" && Boolean(product.name))
          : [];
      } catch {
        return [];
      }
    })() : [];
    const sourceProducts: PurchaseSourceProduct[] = !catalogRemote.error && catalogRemote.data !== null
      ? catalogRemote.data.map((product) => ({ ...product }))
      : localCatalogProducts;
    const storedInitialQuantities = initialQuantitiesRemote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localProductInitialQuantitiesKey) : null);
    const initialQuantities = parseProductInitialQuantities(storedInitialQuantities);
    const localOrders = typeof window !== "undefined" ? (() => { try { return JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]") as OrderRecord[]; } catch { return []; } })() : [];
    const storedOrders = authoritativeRecords(ordersRemote, localOrders);
    const soldOrderItems: Array<{ keys: string[]; quantity: number }> = [];
    const orderItemKeys = (item: OrderItem) => Array.from(new Set([item.productId, item.productName, item.name, item.name?.split(" · ")[0]].filter((key): key is string => Boolean(key)).map(reportNameKey)));
    storedOrders.filter((order) => order.status !== "Cancelled" && (hasConfirmedPayment(order) || !order.paymentStatus)).forEach((order) => {
      (order.items || []).forEach((item) => {
        const quantity = Math.max(0, Math.floor(Number(item.quantity) || 0));
        if (!quantity) return;
        soldOrderItems.push({ keys: orderItemKeys(item), quantity });
      });
    });
    const nextInitialQuantities = { ...initialQuantities };
    let initialQuantitiesChanged = false;
    const nextProducts = sourceProducts.map((product) => {
        const productKeys = new Set([reportNameKey(product.sku), reportNameKey(product.name)]);
        const sold = soldOrderItems.reduce((total, item) => total + (item.keys.some((key) => productKeys.has(key)) ? item.quantity : 0), 0);
        const localVariants = Array.isArray(product.variants) ? product.variants : [];
        const localSizeStock = product.sizeStock || {};
        const sizeStocks = Object.values(sizeStockBySku[product.sku] || localSizeStock).map((quantity) => Math.max(0, Math.floor(Number(quantity) || 0)));
        const variantStocks = (variantsBySku[product.sku] || localVariants).map((variant) => Number(variant.stock)).filter((quantity) => Number.isFinite(quantity)).map((quantity) => Math.max(0, Math.floor(quantity)));
        const variantType = variantTypeBySku[product.sku] || product.variantType || (sizeStocks.length ? "size" : "normal");
        const currentStock = variantType === "size" && sizeStocks.length
          ? sizeStocks.reduce((total, quantity) => total + quantity, 0)
          : variantStocks.length
            ? variantStocks.reduce((total, quantity) => total + quantity, 0)
            : Math.max(0, Math.floor(Number(product.stock) || 0));
        const calculatedQuantity = currentStock + sold;
        const storedInitial = initialQuantities[product.sku];
        const initial = storedInitial
          ? { ...storedInitial, quantity: Math.max(storedInitial.quantity, calculatedQuantity) }
          : { createdAt: product.createdAt || new Date().toISOString(), quantity: calculatedQuantity };
        if (!storedInitial || initial.quantity !== storedInitial.quantity) {
          nextInitialQuantities[product.sku] = initial;
          initialQuantitiesChanged = true;
        }
        return { name: product.name, sku: product.sku, category: product.category || "Uncategorised", cost: Number(product.cost) || 0, price: Number(product.price) || 0, stock: currentStock, createdAt: product.createdAt, firstCreatedAt: initial?.createdAt || product.createdAt, initialQuantity: initial?.quantity, supplierName: supplierNames[product.sku] || product.supplierName || "" };
      });
    if (initialQuantitiesChanged) {
      persistProductInitialQuantities(nextInitialQuantities);
      void saveStoreSetting("productInitialQuantitiesV5", JSON.stringify(nextInitialQuantities));
    }
    setEntries(nextEntries);
    setWeightedCosts(nextWeightedCosts);
    setSuppliers(nextSuppliers);
    setProducts(nextProducts);
    setForm((current) => ({
      ...current,
      supplierName: current.supplierName || nextSuppliers.find((supplier) => supplier.isDefault)?.name || nextSuppliers[0]?.name || "",
    }));
    setLoading(false);
  };

  useEffect(() => {
    let active = true;
    void load().then(() => { if (!active) return; });
    const refresh = () => void load();
    window.addEventListener("fanzzy-purchase-entries-updated", refresh);
    window.addEventListener("fanzzy-suppliers-updated", refresh);
    window.addEventListener("fanzzy-products-updated", refresh);
    window.addEventListener("fanzzy-weighted-costs-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-purchase-entries-updated", refresh);
      window.removeEventListener("fanzzy-suppliers-updated", refresh);
      window.removeEventListener("fanzzy-products-updated", refresh);
      window.removeEventListener("fanzzy-weighted-costs-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const selectedProduct = products.find((product) => product.sku === form.productSku);
  const billOptions = Array.from(new Set([...suppliers.map((supplier) => supplier.name), ...entries.map((entry) => entry.supplierName), ...products.map((product) => product.supplierName || "")].filter(Boolean)));
  const sameSupplierBill = (left: string, right: string) => reportNameKey(left) === reportNameKey(right);
  const visibleEntries = entries
    .filter((entry) => !filterSupplier || sameSupplierBill(entry.supplierName, filterSupplier))
    .sort((left, right) => new Date(right.entryAt).getTime() - new Date(left.entryAt).getTime());
  const selectedBillProducts = products.filter((product) => filterSupplier && sameSupplierBill(product.supplierName || "", filterSupplier));
  const savedEntrySkus = new Set(visibleEntries.map((entry) => entry.productSku));
  const billDetails = [
    ...visibleEntries,
    ...selectedBillProducts
      .filter((product) => !savedEntrySkus.has(product.sku))
      .map((product) => ({
        id: `catalog-${product.sku}`,
        supplierName: filterSupplier,
        productSku: product.sku,
        productName: product.name,
        category: product.category,
        entryAt: product.firstCreatedAt || product.createdAt || "",
        quantity: product.initialQuantity ?? null,
        costPerUnit: product.cost || 0,
        total: (product.initialQuantity ?? 0) * (product.cost || 0),
        notes: product.initialQuantity === undefined ? "Initial quantity not recorded" : "Initial product entry",
      })),
  ];

  const saveEntry = async () => {
    const quantity = Math.floor(Number(form.quantity));
    const costPerUnit = parseMoney(form.costPerUnit);
    if (!form.supplierName.trim()) return onNotify("Select a supplier bill");
    if (!selectedProduct) return onNotify("Select a product");
    if (!Number.isFinite(quantity) || quantity < 1) return onNotify("Enter a correct quantity");
    if (!Number.isFinite(costPerUnit) || costPerUnit <= 0) return onNotify("Enter a supplier unit price greater than zero");
    const entry: PurchaseEntry = {
      id: `purchase-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      supplierName: form.supplierName.trim(),
      productSku: selectedProduct.sku,
      productName: selectedProduct.name,
      category: selectedProduct.category,
      entryAt: form.entryAt ? new Date(form.entryAt).toISOString() : new Date().toISOString(),
      quantity,
      costPerUnit,
      total: quantity * costPerUnit,
      notes: form.notes.trim(),
      status: "Pending confirmation",
    };
    const next = [entry, ...entries];
    setSaving(true);
    const remoteError = await saveStoreSetting("purchaseEntries", JSON.stringify(next));
    persistPurchaseEntries(next);
    setEntries(next);
    setForm((current) => ({ ...current, productSku: "", entryAt: new Date().toISOString().slice(0, 16), quantity: "1", costPerUnit: "", notes: "" }));
    setSaving(false);
    onNotify(remoteError ? "Purchase entry saved locally; shared settings need attention" : "Purchase entry saved");
  };

  const confirmStock = async (entry: PurchaseEntry) => {
    if (entry.status === "Confirmed" || saving) return;
    setSaving(true);
    const [catalogRemote, pricingRemote] = await Promise.all([
      fetchCatalogProducts(),
      fetchStoreSetting("productPricing"),
    ]);
    const catalogProduct = catalogRemote.data?.find((product) => product.sku === entry.productSku);
    if (!catalogProduct) {
      setSaving(false);
      return onNotify("This product is no longer available to receive stock");
    }
    const previous = weightedCosts[entry.productSku];
    const previousValue = previous ? previous.cost * previous.quantity : 0;
    const nextQuantity = (previous?.quantity || 0) + entry.quantity;
    const nextCost = (previousValue + entry.total) / nextQuantity;
    let pricingMap: Record<string, { gstRate?: number; markup?: number }> = {};
    try {
      const parsed = JSON.parse(pricingRemote.value || "{}") as Record<string, { gstRate?: number; markup?: number }>;
      if (parsed && typeof parsed === "object") pricingMap = parsed;
    } catch {
      // Keep the current selling price if stored pricing settings are malformed.
    }
    const pricingSettings = pricingMap[entry.productSku];
    const gstRate = Math.max(0, Number(pricingSettings?.gstRate) || 0);
    const markup = Math.max(0, Number(pricingSettings?.markup) || 0);
    const calculatedPricing = calculatePricing(formatMoney(nextCost), String(gstRate), String(markup));
    const confirmedAt = new Date().toISOString();
    const nextWeightedCosts = {
      ...weightedCosts,
      [entry.productSku]: { cost: nextCost, quantity: nextQuantity, updatedAt: confirmedAt },
    };
    const updatedProduct: CatalogProduct = {
      ...catalogProduct,
      stock: Math.max(0, Number(catalogProduct.stock) || 0) + entry.quantity,
      cost: nextCost,
      price: parseMoney(calculatedPricing.price),
      status: "Published",
    };
    const remoteProductError = await saveCatalogProduct(updatedProduct);
    const nextEntries = entries.map((current) => current.id === entry.id
      ? { ...current, status: "Confirmed" as const, confirmedAt, weightedAverageCost: nextCost }
      : current);
    const [entriesError, costsError] = await Promise.all([
      saveStoreSetting("purchaseEntries", JSON.stringify(nextEntries)),
      saveStoreSetting(weightedAverageCostsSettingKey, JSON.stringify(nextWeightedCosts)),
    ]);
    persistPurchaseEntries(nextEntries);
    persistWeightedAverageCosts(nextWeightedCosts);
    setEntries(nextEntries);
    setWeightedCosts(nextWeightedCosts);
    setProducts((current) => current.map((product) => product.sku === entry.productSku
      ? { ...product, stock: product.stock + entry.quantity, cost: nextCost, price: parseMoney(calculatedPricing.price) }
      : product));
    setSaving(false);
    onNotify(
      remoteProductError || entriesError || costsError
        ? "Stock was confirmed locally; shared test storage needs attention"
        : `${entry.productName} stock confirmed · cost ${formatAdminCurrency(nextCost)} · selling price ${calculatedPricing.price}`,
    );
  };

  return (
    <section className="panel module-workspace purchase-entry-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">PURCHASE CONTROL</p>
          <h2>Purchase entry</h2>
          <p>Record the supplier’s quantity and unit price first. Confirm the stock only after it is physically received; confirmation calculates the weighted average cost.</p>
        </div>
        <div className="module-summary supplier-bills-total"><span><i className="status-light" />{entries.filter((entry) => entry.status === "Pending confirmation").length} awaiting stock confirmation</span><strong>{formatAdminCurrency(entries.filter((entry) => entry.status === "Confirmed").reduce((sum, entry) => sum + entry.total, 0))}</strong></div>
      </div>
      <div className="supplier-form-card purchase-entry-form-card">
        <div><p className="eyebrow">NEW PURCHASE RECORD</p><h3>Supplier price and quantity</h3><p>This records the supplier’s quote. Inventory stays unchanged until the stock is confirmed below.</p></div>
        <div className="product-form-grid">
          <label>Supplier<select value={form.supplierName} onChange={(event) => setForm((current) => ({ ...current, supplierName: event.target.value }))}><option value="">Select supplier</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.name}>{supplier.name}</option>)}</select></label>
          <label>Product<select value={form.productSku} onChange={(event) => setForm((current) => ({ ...current, productSku: event.target.value }))}><option value="">Select product</option>{products.map((product) => <option key={product.sku} value={product.sku}>{product.name} · {product.sku}</option>)}</select>{selectedProduct && <small className="field-help">Weighted average cost: {weightedCosts[selectedProduct.sku] ? formatAdminCurrency(weightedCosts[selectedProduct.sku].cost) : "Not available yet"}</small>}</label>
          <label>Received at<input type="datetime-local" value={form.entryAt} onChange={(event) => setForm((current) => ({ ...current, entryAt: event.target.value }))} /></label>
          <label>Quantity<input type="number" min="1" step="1" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))} onWheel={(event) => event.currentTarget.blur()} /></label>
          <label>Supplier unit price<input value={form.costPerUnit} onChange={(event) => setForm((current) => ({ ...current, costPerUnit: event.target.value }))} placeholder="₹0" inputMode="decimal" /></label>
          <label className="form-wide">Notes<input value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Invoice reference or receiving note" /></label>
        </div>
        <div className="module-actions"><button className="module-primary" type="button" onClick={() => void saveEntry()} disabled={saving || loading}>{saving ? "Saving…" : "Record purchase"}</button></div>
      </div>
      <div className="supplier-bill-summary-list purchase-entry-list">
        <div className="module-workspace-head"><div><p className="eyebrow">PURCHASE HISTORY</p><h3>{filterSupplier || "All suppliers"}</h3><p>Confirming a pending record receives its stock and recalculates the product’s weighted average cost.</p></div><label>Supplier<select value={filterSupplier} onChange={(event) => setFilterSupplier(event.target.value)}><option value="">All suppliers</option>{billOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select></label></div>
        {loading ? <div className="supplier-bill-empty">Loading purchase records…</div> : !visibleEntries.length ? <div className="supplier-bill-empty">No purchase records yet.</div> : <div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Received at</th><th>Supplier</th><th>Product</th><th>Quantity</th><th>Unit price</th><th>Total</th><th>Stock status</th><th>Weighted average cost</th><th>Action</th></tr></thead><tbody>{visibleEntries.map((entry) => <tr key={entry.id}><td>{new Date(entry.entryAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td><td>{entry.supplierName}</td><td><strong>{entry.productName}</strong><small>{entry.productSku}</small></td><td>{entry.quantity}</td><td>{formatAdminCurrency(entry.costPerUnit)}</td><td>{formatAdminCurrency(entry.total)}</td><td>{entry.status}</td><td>{entry.status === "Confirmed" && entry.weightedAverageCost !== undefined ? formatAdminCurrency(entry.weightedAverageCost) : "Unavailable until confirmed"}</td><td>{entry.status === "Pending confirmation" ? <button className="module-primary" type="button" onClick={() => void confirmStock(entry)} disabled={saving}>Confirm stock</button> : "Confirmed"}</td></tr>)}</tbody></table></div>}
      </div>
    </section>
  );
}

type SupplierBillSummary = {
  name: string;
  entries: number;
  units: number;
  total: number;
  products: Array<{ name: string; sku: string; createdAt?: string }>;
  isUnassigned?: boolean;
};
const getSupplierBillUnits = (product: {
  stock: number;
  variants?: Array<{ stock?: number }>;
  sizeStock?: Record<string, number>;
}) => {
  const variantStocks = (product.variants || [])
    .map((variant) => Number(variant.stock))
    .filter((stock) => Number.isFinite(stock));
  if (variantStocks.length) return variantStocks.reduce((total, stock) => total + Math.max(0, Math.floor(stock)), 0);

  const sizeStocks = Object.values(product.sizeStock || {})
    .map((stock) => Number(stock))
    .filter((stock) => Number.isFinite(stock));
  if (sizeStocks.length) return sizeStocks.reduce((total, stock) => total + Math.max(0, Math.floor(stock)), 0);

  return Math.max(0, Math.floor(Number(product.stock) || 0));
};
function SupplierBillsWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [summaries, setSummaries] = useState<SupplierBillSummary[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);
  const [supplierForm, setSupplierForm] = useState<SupplierFormValues>(emptySupplierForm);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [supplierFieldError, setSupplierFieldError] = useState<"name" | "phone" | null>(null);
  const supplierFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      const [catalogRemote, supplierNamesRemote, suppliersRemote, variantsRemote, variantTypeRemote, sizesRemote, sizeStockRemote] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productSupplierNames"),
        fetchPurchaseVendorProfiles(),
        fetchStoreSetting("productVariants"),
        fetchStoreSetting("productVariantType"),
        fetchStoreSetting("productSizes"),
        fetchStoreSetting("productSizeStock"),
      ]);
      const supplierNames = (() => {
        try {
          const parsed = JSON.parse(supplierNamesRemote.value || "{}") as Record<string, unknown>;
          return parsed && typeof parsed === "object"
            ? Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
            : {};
        } catch {
          return {};
        }
      })();
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      try {
        const parsed = JSON.parse(variantsRemote.value || "{}") as Record<string, ProductVariant[]>;
        if (parsed && typeof parsed === "object") variantsMap = parsed;
      } catch {
        variantsMap = {};
      }
      try {
        const parsed = JSON.parse(variantTypeRemote.value || "{}") as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          variantTypeMap = Object.fromEntries(
            Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"),
          );
        }
      } catch {
        variantTypeMap = {};
      }
      try {
        const parsed = JSON.parse(sizesRemote.value || "{}") as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          sizesMap = Object.fromEntries(
            Object.entries(parsed).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((size) => typeof size === "string")),
          );
        }
      } catch {
        sizesMap = {};
      }
      try {
        const parsed = JSON.parse(sizeStockRemote.value || "{}") as Record<string, Record<string, number>>;
        if (parsed && typeof parsed === "object") sizeStockMap = parsed;
      } catch {
        sizeStockMap = {};
      }
      let products: Array<{
        name: string;
        sku: string;
        cost: string | number;
        price: string | number;
        stock: number;
        supplierName?: string;
        createdAt?: string;
        variants?: ProductVariant[];
        sizes?: string[];
        sizeStock?: Record<string, number>;
        variantType?: ProductVariantType;
      }> = [];
      if (!catalogRemote.error && catalogRemote.data !== null) {
        products = catalogRemote.data.map((product) => {
          const variants = variantsMap[product.sku]?.length ? variantsMap[product.sku] : product.variants || [];
          const savedSizeStock = sizeStockMap[product.sku] || {};
          return {
            name: product.name,
            sku: product.sku,
            createdAt: product.createdAt,
            cost: product.cost ?? 0,
            price: product.price,
            stock: Number(product.stock) || 0,
            supplierName: (product as typeof product & { supplierName?: string }).supplierName,
            variants,
            sizes: sizesMap[product.sku] || product.sizes || [],
            sizeStock: Object.keys(savedSizeStock).length
              ? savedSizeStock
              : Object.fromEntries(variants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!])),
            variantType: variantTypeMap[product.sku] || product.variantType,
          };
        });
      } else if (typeof window !== "undefined") {
        try {
          const parsed = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-products")) || "[]") as Array<Partial<AdminProduct> & { id?: string; cost?: string | number }>;
          products = parsed.filter((product) => product.sku || product.id).map((product, index) => ({
            name: String(product.name || "Unnamed product"),
            sku: product.sku || product.id || `local-${index}`,
            createdAt: product.createdAt,
            cost: product.cost ?? 0,
            price: product.price ?? 0,
            stock: Number(product.stock) || 0,
            supplierName: product.supplierName,
            variants: product.variants,
            sizes: product.sizes,
            sizeStock: product.sizeStock,
            variantType: product.variantType,
          }));
        } catch {
          products = [];
        }
      }
      products = products.map((product) => ({
        ...product,
        supplierName: (product.supplierName || supplierNames[product.sku] || "").trim(),
      }));
      const storedSuppliers = suppliersRemote.value || (typeof window !== "undefined" ? browserLocalStorage.getItem(localSuppliersKey) : null);
      if (suppliersRemote.error && active) onNotify(suppliersRemote.error.message);
      const supplierRecords = parseSupplierRecords(storedSuppliers);
      const summaryMap = new Map<string, SupplierBillSummary>();
      supplierRecords.forEach((supplier) => summaryMap.set(supplier.name.toLowerCase(), { name: supplier.name, entries: 0, units: 0, total: 0, products: [] }));
      const mumbaiVendor = supplierRecords.find((supplier) => supplier.id === legacyMumbaiVendor.id || /^(mumbai|mumbai bill)$/i.test(supplier.name.trim()));
      const mumbaiSummary = mumbaiVendor ? summaryMap.get(mumbaiVendor.name.toLowerCase()) : undefined;
      const unassigned: SupplierBillSummary = { name: "Unassigned products", entries: 0, units: 0, total: 0, products: [], isUnassigned: true };
      products.forEach((product) => {
        const supplierName = (product.supplierName || supplierNames[product.sku] || "").trim();
        const key = supplierName.toLowerCase();
        const summary = key ? summaryMap.get(key) : undefined;
        const target = summary || mumbaiSummary || unassigned;
        const units = getSupplierBillUnits(product);
        target.entries += 1;
        target.units += units;
        target.total += parseMoney(String(product.cost)) * units;
        target.products.push({ name: product.name, sku: product.sku, createdAt: product.createdAt });
      });
      const next = [...summaryMap.values(), ...(unassigned.entries ? [unassigned] : [])];
      if (active) {
        setSummaries(next);
        setSuppliers(supplierRecords);
        setLoading(false);
      }
    };
    void load();
    const refresh = () => void load();
    window.addEventListener("fanzzy-suppliers-updated", refresh);
    window.addEventListener("fanzzy-products-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-suppliers-updated", refresh);
      window.removeEventListener("fanzzy-products-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const updateSupplierForm = <Key extends keyof SupplierFormValues>(field: Key, value: SupplierFormValues[Key]) => {
    setSupplierForm((current) => ({ ...current, [field]: value }));
    if (field === "name" || field === "phone") setSupplierFieldError(null);
  };
  const focusSupplierField = (field: "name" | "phone") => {
    window.requestAnimationFrame(() => {
      const control = supplierFormRef.current?.querySelector<HTMLElement>(`[data-supplier-field="${field}"]`);
      if (!control) return;
      control.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      control.focus({ preventScroll: true });
    });
  };
  const revealSupplierForm = (focusField = false) => {
    window.setTimeout(() => {
      supplierFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start", inline: "nearest" });
      if (focusField) focusSupplierField("name");
    }, 0);
  };
  const closeSupplierForm = () => {
    if (savingSupplier) return;
    setSupplierFormOpen(false);
    setSupplierForm(emptySupplierForm());
    setEditingSupplierId(null);
    setSupplierFieldError(null);
  };
  const editSupplier = (supplier: SupplierRecord) => {
    const supplierPhone = splitVendorPhone(supplier.phone || "");
    setEditingSupplierId(supplier.id);
    setSupplierForm({
      name: supplier.name,
      contactPerson: supplier.contactPerson || "",
      countryCode: supplierPhone.countryCode,
      phone: supplierPhone.phone,
      email: supplier.email || "",
      gstin: supplier.gstin || "",
      billingAddress: supplier.billingAddress || "",
      location: supplier.location || "",
      status: supplier.status || "Active",
    });
    setSupplierFieldError(null);
    setSupplierFormOpen(true);
    revealSupplierForm();
  };
  const deleteSupplier = async (supplier: SupplierRecord) => {
    if (!window.confirm(`Delete vendor “${supplier.name}”? Existing purchase records will keep the saved vendor name.`)) return;
    setSavingSupplier(true);
    const nextSuppliers = suppliers.filter((item) => item.id !== supplier.id);
    const remoteError = await saveStoreSetting("suppliers", JSON.stringify(nextSuppliers));
    persistSuppliers(nextSuppliers);
    setSuppliers(nextSuppliers);
    setSavingSupplier(false);
    onNotify(remoteError ? "Vendor removed locally; shared settings need attention" : "Vendor removed");
  };
  const makeDefaultSupplier = async (supplier: SupplierRecord) => {
    if (savingSupplier || supplier.isDefault || supplier.status === "Inactive") return;
    setSavingSupplier(true);
    try {
      const nextSuppliers = selectDefaultPurchaseVendor(suppliers, supplier.id);
      const error = await saveStoreSetting("suppliers", JSON.stringify(nextSuppliers));
      if (error) throw error;
      persistSuppliers(nextSuppliers);
      setSuppliers(nextSuppliers);
      onNotify(`Default vendor set to ${supplier.name}`);
    } catch {
      onNotify("Could not save the default vendor. Please try again.");
    } finally {
      setSavingSupplier(false);
    }
  };
  const saveSupplier = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = supplierForm.name.trim();
    const phoneDigits = supplierForm.phone.replace(/\D/g, "");
    const phone = `${supplierForm.countryCode} ${phoneDigits}`;
    if (!name) {
      onNotify("Enter the supplier or company name");
      setSupplierFieldError("name");
      focusSupplierField("name");
      return;
    }
    if (!phoneDigits) {
      onNotify("Enter the supplier phone number");
      setSupplierFieldError("phone");
      focusSupplierField("phone");
      return;
    }
    if (!isValidVendorPhone(phoneDigits)) {
      onNotify("Enter exactly 10 digits for the vendor phone number");
      setSupplierFieldError("phone");
      focusSupplierField("phone");
      return;
    }
    if (suppliers.some((supplier) => supplier.id !== editingSupplierId && supplier.name.toLowerCase() === name.toLowerCase())) {
      return onNotify("That supplier already exists");
    }
    const existingSupplier = suppliers.find((supplier) => supplier.id === editingSupplierId);
    const nextSupplier: SupplierRecord = {
      id: existingSupplier?.id || `supplier-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      contactPerson: supplierForm.contactPerson.trim(),
      phone,
      email: supplierForm.email.trim(),
      gstin: supplierForm.gstin.trim(),
      billingAddress: supplierForm.billingAddress.trim(),
      location: supplierForm.location.trim(),
      status: supplierForm.status,
      createdAt: existingSupplier?.createdAt || new Date().toISOString(),
      isDefault: existingSupplier?.isDefault || false,
    };
    const nextSuppliers = existingSupplier
      ? suppliers.map((supplier) => supplier.id === existingSupplier.id ? nextSupplier : supplier)
      : [...suppliers, nextSupplier];
    setSavingSupplier(true);
    const remoteError = await saveStoreSetting("suppliers", JSON.stringify(nextSuppliers));
    persistSuppliers(nextSuppliers);
    setSuppliers(nextSuppliers);
    setSavingSupplier(false);
    setSupplierFormOpen(false);
    setSupplierForm(emptySupplierForm());
    setEditingSupplierId(null);
    setSupplierFieldError(null);
    onNotify(remoteError ? "Vendor saved locally; shared settings need attention" : existingSupplier ? "Vendor updated" : "Vendor added");
  };

  const totalEntries = summaries.reduce((sum, summary) => sum + summary.entries, 0);
  const totalUnits = summaries.reduce((sum, summary) => sum + summary.units, 0);
  const totalValue = summaries.reduce((sum, summary) => sum + summary.total, 0);

  return (
    <section className="panel module-workspace supplier-bills-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">PURCHASE CONTROL</p>
          <h2>Vendor details</h2>
          <p>Manage vendor profiles and see the catalog allocation and purchase value associated with each vendor.</p>
        </div>
        <div className="supplier-bill-header-actions">
          <div className="module-summary supplier-bills-total"><span><i className="status-light" />{totalEntries} entries · {totalUnits} units</span><strong>{formatAdminCurrency(totalValue)}</strong></div>
          <button className="module-primary" type="button" onClick={() => { setEditingSupplierId(null); setSupplierForm(emptySupplierForm()); setSupplierFieldError(null); setSupplierFormOpen(true); revealSupplierForm(true); }}>+ Add vendor</button>
        </div>
      </div>
      {supplierFormOpen && <form ref={supplierFormRef} className="supplier-profile-form" noValidate onSubmit={(event) => void saveSupplier(event)}>
        <div className="supplier-profile-form-head">
          <div><p className="eyebrow">{editingSupplierId ? "EDIT VENDOR" : "NEW VENDOR"}</p><h3>{editingSupplierId ? "Edit vendor" : "Add vendor"}</h3><p>Save vendor details before assigning products or purchase entries.</p></div>
          <button className="module-secondary" type="button" onClick={closeSupplierForm} disabled={savingSupplier}>Cancel</button>
        </div>
        <div className="supplier-profile-grid">
          <label className={`form-wide${supplierFieldError === "name" ? " has-field-error" : ""}`}>Vendor / company name <b>*</b><input data-supplier-field="name" aria-required="true" aria-invalid={supplierFieldError === "name"} aria-describedby={supplierFieldError === "name" ? "supplier-name-error" : undefined} value={supplierForm.name} onChange={(event) => updateSupplierForm("name", event.target.value)} placeholder="e.g. ABC Collections" autoFocus />{supplierFieldError === "name" && <small id="supplier-name-error" className="supplier-field-error" role="alert">Vendor / company name is required.</small>}</label>
          <label>Contact person<input value={supplierForm.contactPerson} onChange={(event) => updateSupplierForm("contactPerson", event.target.value)} placeholder="Name" /></label>
          <label className={supplierFieldError === "phone" ? "has-field-error" : ""}>Phone number <b>*</b><span className="supplier-phone-input"><select aria-label="Vendor country code" value={supplierForm.countryCode} onChange={(event) => updateSupplierForm("countryCode", event.target.value)}>{vendorCountryCodes.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}</select><input data-supplier-field="phone" aria-required="true" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} pattern="[0-9]{10}" aria-label="Vendor phone number" aria-invalid={supplierFieldError === "phone" || (supplierForm.phone.length > 0 && !isValidVendorPhone(supplierForm.phone))} aria-describedby={supplierFieldError === "phone" ? "supplier-phone-error" : undefined} value={supplierForm.phone} onChange={(event) => updateSupplierForm("phone", event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit number" /></span><small className="field-help">Choose a country code and enter exactly 10 digits.</small>{supplierFieldError === "phone" && <small id="supplier-phone-error" className="supplier-field-error" role="alert">Enter exactly 10 digits for the vendor phone number.</small>}</label>
          <label className="form-wide">Email address<input type="email" value={supplierForm.email} onChange={(event) => updateSupplierForm("email", event.target.value)} placeholder="Email" /></label>
          <label>GSTIN<input value={supplierForm.gstin} onChange={(event) => updateSupplierForm("gstin", event.target.value)} placeholder="GST number" /></label>
          <label>Location<input value={supplierForm.location} onChange={(event) => updateSupplierForm("location", event.target.value)} placeholder="City, region or country" /></label>
          <label className="form-wide">Billing address<textarea value={supplierForm.billingAddress} onChange={(event) => updateSupplierForm("billingAddress", event.target.value)} placeholder="Supplier address" rows={3} /></label>
          <label>Supplier status<select value={supplierForm.status} onChange={(event) => updateSupplierForm("status", event.target.value as SupplierStatus)}><option value="Active">Active</option><option value="Inactive">Inactive</option></select></label>
        </div>
        <div className="module-actions"><button className="module-primary" type="submit" disabled={savingSupplier}>{savingSupplier ? "Saving…" : editingSupplierId ? "Save changes" : "Save vendor"}</button><button className="module-secondary" type="button" onClick={closeSupplierForm} disabled={savingSupplier}>Cancel</button></div>
      </form>}
      <div className="supplier-bill-summary-list">
        <div className="supplier-bill-summary-heading"><span>VENDOR</span><span>ENTRIES</span><span>UNITS</span><span>TOTAL PURCHASE VALUE</span><span>ACTION</span></div>
        {loading ? <div className="supplier-bill-empty">Loading vendor totals…</div> : summaries.map((summary) => {
          const supplier = suppliers.find((item) => item.name.toLowerCase() === summary.name.toLowerCase());
          return <article className={`supplier-bill-summary-row${summary.isUnassigned ? " is-unassigned" : ""}`} key={summary.name}><div><strong>{summary.name}</strong><small>{summary.isUnassigned ? "Assign this product to a vendor bill from Products" : [supplier?.phone ? `Phone: ${supplier.phone}` : "Phone number not added", supplier?.location ? `Location: ${supplier.location}` : ""].filter(Boolean).join(" · ")}</small></div><b>{summary.entries}</b><b>{summary.units}</b><strong>{formatAdminCurrency(summary.total)}</strong><div className="supplier-bill-row-actions">{supplier ? <><button className="module-secondary supplier-default-action" type="button" aria-pressed={supplier.isDefault === true} disabled={savingSupplier || supplier.isDefault === true || supplier.status === "Inactive"} title={supplier.status === "Inactive" ? "Activate this vendor before making it the default" : supplier.isDefault ? "Selected for new purchases and products" : `Use ${supplier.name} for new purchases and products`} onClick={() => void makeDefaultSupplier(supplier)}>{supplier.isDefault ? "Default vendor" : "Make default"}</button><button className="module-secondary" type="button" onClick={() => editSupplier(supplier)} disabled={savingSupplier}>Edit</button><button className="module-secondary delete-action" type="button" onClick={() => void deleteSupplier(supplier)} disabled={savingSupplier}>Delete</button></> : <span>—</span>}</div></article>;
        })}
        {!loading && !summaries.length && <div className="supplier-bill-empty">No vendor bills or products found yet.</div>}
        {!loading && summaries.filter((summary) => summary.isUnassigned).map((summary) => <div className="supplier-bill-unassigned-details" key={`${summary.name}-details`}><p className="eyebrow">UNASSIGNED PRODUCTS · SELECT A VENDOR BILL FROM PRODUCTS</p><div>{summary.products.map((product) => <span key={product.sku}><strong>{product.name}</strong><small>{product.sku} · Created {product.createdAt ? new Date(product.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "Date unavailable"}</small></span>)}</div></div>)}
      </div>
    </section>
  );
}

const moduleContent: Record<
  string,
  {
    eyebrow: string;
    title: string;
    description: string;
    primary: string;
    secondary: string;
    rows: string[];
  }
> = {
  Products: {
    eyebrow: "CATALOG",
    title: "Product library",
    description:
      "Create, edit, price, and organise every piece in your storefront.",
    primary: "Add product",
    secondary: "Import CSV",
    rows: [],
  },
  Categories: {
    eyebrow: "CATALOG",
    title: "Categories",
    description:
      "Keep collections easy to browse with clear category structure.",
    primary: "Add category",
    secondary: "Reorder",
    rows: [],
  },
  Collections: {
    eyebrow: "MERCHANDISING",
    title: "Collections",
    description: "Shape the edits customers see across the Fanzzy storefront.",
    primary: "New collection",
    secondary: "Manage featured",
    rows: [],
  },
  Orders: {
    eyebrow: "OPERATIONS",
    title: "Orders",
    description:
      "Review new orders, update fulfilment, and keep customers informed.",
    primary: "View pending",
    secondary: "Export orders",
    rows: [],
  },
  Customers: {
    eyebrow: "RELATIONSHIPS",
    title: "Customers",
    description: "Understand your community and support every order with care.",
    primary: "Add customer",
    secondary: "Export list",
    rows: [],
  },
  Agents: {
    eyebrow: "PARTNER SALES",
    title: "Agent coupons",
    description: "Create referral coupons for agents and measure the customers and orders they bring in.",
    primary: "Add agent",
    secondary: "View performance",
    rows: [],
  },
  "Offers": {
    eyebrow: "PROMOTIONS",
    title: "Offers",
    description: "Create one-product offers with 1–4 free variants or sizes.",
    primary: "Create offer",
    secondary: "View report",
    rows: [],
  },
  Homepage: {
    eyebrow: "CONTENT",
    title: "Homepage builder",
    description:
      "Control the sections, banners, and featured products on the storefront.",
    primary: "Add section",
    secondary: "Preview homepage",
    rows: [
      "Hero banner · Enabled",
      "Shop by mood · Enabled",
      "Curated products · Enabled",
      "Newsletter · Enabled",
    ],
  },
  Settings: {
    eyebrow: "SYSTEM",
    title: "Store settings",
    description:
      "Configure store details, shipping, payments, theme, and team access.",
    primary: "Save settings",
    secondary: "View permissions",
    rows: [
      "Store profile · Configured",
      "Shipping rules · 3 active",
      "Payment methods · Razorpay ready",
      "Admin roles · 1 full access role",
    ],
  },
};

function ModuleWorkspace({
  module,
  onNotify,
  reportView = "overview",
  productScannerRequest = 0,
  posWorkspaceRequest = 0,
  searchQuery = "",
  onSearchChange,
  damageProductSku = "",
  onDamageRequestHandled,
  onRecordDamage,
}: {
  module: string;
  onNotify: (message: string) => void;
  reportView?: ReportView;
  productScannerRequest?: number;
  posWorkspaceRequest?: number;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  damageProductSku?: string;
  onDamageRequestHandled?: () => void;
  onRecordDamage?: (sku: string) => void;
}) {
  if (module === "Product Image Scanner")
    return <ProductLibraryWorkspace onNotify={onNotify} productScannerRequest={productScannerRequest} scannerOnly />;
  if (module === "POS")
    return <PosWorkspace onNotify={onNotify} request={posWorkspaceRequest} />;
  if (module === "Products")
    return <ProductLibraryWorkspace onNotify={onNotify} searchQuery={searchQuery} onSearchChange={onSearchChange} damageProductSku={damageProductSku} onDamageRequestHandled={onDamageRequestHandled} />;
  if (module === "Purchase Orders") return <PurchaseOrdersWorkspace onNotify={onNotify} />;
  if (module === "Purchase Entry")
    return <PurchaseEntryProductWorkspace onNotify={onNotify} />;
  if (module === "Accounts") return <AccountsWorkspace onNotify={onNotify} />;
  if (module === "Inventory") return <InventoryWorkspace onNotify={onNotify} />;
  if (module === "Reports") return <ReportsWorkspace onNotify={onNotify} view={reportView} />;
  if (module === "Announcement") return <AnnouncementPanel onNotify={onNotify} module />;
  if (module === "Damaged Products") return <DamagedProductsWorkspace onNotify={onNotify} onRecordDamage={onRecordDamage} damageProductSku={damageProductSku} onDamageRequestHandled={onDamageRequestHandled} />;
  if (module === "Categories") return <CategoryWorkspace onNotify={onNotify} />;
  if (module === "Orders") return <OrdersWorkspaceBoundary onNotify={onNotify} searchQuery={searchQuery} />;
  if (module === "Cancelled orders") return <CancelledOrdersWorkspace onNotify={onNotify} />;
  if (module === "Refund requests") return <RefundRequestsWorkspace onNotify={onNotify} />;
  if (module === "Homepage") return <HomepageWorkspace onNotify={onNotify} />;
  if (module === "Delivery charge")
    return <DeliveryChargeWorkspace onNotify={onNotify} />;
  if (module === "Hub") return <HubWorkspace onNotify={onNotify} />;
  if (module === "Offers") return <PromotionOffersWorkspace onNotify={onNotify} />;
  if (module === "Collections")
    return <CollectionsWorkspace onNotify={onNotify} />;
  if (module === "Customers") return <CustomersWorkspaceBoundary onNotify={onNotify} />;
  if (module === "Agents") return <AgentsWorkspace onNotify={onNotify} />;
  if (module === "Settings") return <SettingsWorkspace onNotify={onNotify} />;
  if (module === "Vendors") return <AdminVendorsWorkspace onNotify={onNotify} />;
  if (module === "Suppliers") return <SuppliersWorkspace onNotify={onNotify} />;
  if (module === "Supplier Bills") return <SupplierBillsWorkspace onNotify={onNotify} />;
  const content = moduleContent[module] ?? {
    eyebrow: "WORKSPACE",
    title: module,
    description: `Manage ${module.toLowerCase()} from your Fanzzy control room.`,
    primary: "Create new",
    secondary: "View report",
    rows: ["Workspace ready", "No pending issues", "All systems operational"],
  };
  return (
    <section className="panel module-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">{content.eyebrow}</p>
          <h2>{content.title}</h2>
          <p>{content.description}</p>
        </div>
        <div className="module-actions">
          <button
            className="module-secondary"
            onClick={() => onNotify(`${content.secondary} opened`)}
          >
            {content.secondary} ↗
          </button>
          <button
            className="module-primary"
            onClick={() => onNotify(`${content.primary} opened`)}
          >
            + {content.primary}
          </button>
        </div>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{content.rows.length} active records</span>
      </div>
      <div className="module-list">
        {content.rows.map((row, index) => (
          <button
            key={row}
            onClick={() => onNotify(`${row.split(" · ")[0]} selected`)}
          >
            <span className="module-row-number">0{index + 1}</span>
            <strong>{row.split(" · ")[0]}</strong>
            <small>{row.split(" · ").slice(1).join(" · ")}</small>
            <b>↗</b>
          </button>
        ))}
      </div>
    </section>
  );
}

type VisualFingerprint = {
  color: number[];
  luminance: number[];
  edges: number[];
  hash: number[];
  aspect: number;
};
type ProductScannerMatch = {
  product: AdminProduct;
  variant?: ProductVariant;
  confidence: number;
};

const createVisualFingerprint = (source: string) => new Promise<VisualFingerprint>((resolve, reject) => {
  const image = new window.Image();
  image.crossOrigin = "anonymous";
  image.onerror = () => reject(new Error("Could not read product image"));
  image.onload = () => {
    const frameSize = 48;
    const canvas = document.createElement("canvas");
    canvas.width = frameSize;
    canvas.height = frameSize;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      reject(new Error("Visual search is not supported in this browser"));
      return;
    }
    const normalize = (values: number[]) => {
      const total = values.reduce((sum, value) => sum + value, 0);
      return total ? values.map((value) => value / total) : values;
    };
    const extractFrame = (cropRatio: number) => {
      const imageWidth = Math.max(1, image.naturalWidth);
      const imageHeight = Math.max(1, image.naturalHeight);
      const cropSize = Math.min(imageWidth, imageHeight) * cropRatio;
      const sourceX = (imageWidth - cropSize) / 2;
      const sourceY = (imageHeight - cropSize) / 2;
      context.fillStyle = "#f7f2ed";
      context.fillRect(0, 0, frameSize, frameSize);
      context.drawImage(image, sourceX, sourceY, cropSize, cropSize, 0, 0, frameSize, frameSize);
      const pixels = context.getImageData(0, 0, frameSize, frameSize).data;
      const color = new Array(20).fill(0);
      const luminanceHistogram = new Array(16).fill(0);
      const grayscale = new Array(frameSize * frameSize).fill(0);
      for (let pixel = 0; pixel < pixels.length; pixel += 4) {
        const red = pixels[pixel] / 255;
        const green = pixels[pixel + 1] / 255;
        const blue = pixels[pixel + 2] / 255;
        const maximum = Math.max(red, green, blue);
        const minimum = Math.min(red, green, blue);
        const saturation = maximum === 0 ? 0 : (maximum - minimum) / maximum;
        const luminance = red * 0.299 + green * 0.587 + blue * 0.114;
        let hue = 0;
        if (maximum !== minimum) {
          const delta = maximum - minimum;
          if (maximum === red) hue = ((green - blue) / delta + (green < blue ? 6 : 0)) / 6;
          else if (maximum === green) hue = ((blue - red) / delta + 2) / 6;
          else hue = ((red - green) / delta + 4) / 6;
        }
        const hueBin = Math.min(11, Math.floor(hue * 12));
        color[hueBin] += saturation;
        color[12 + Math.min(3, Math.floor(saturation * 4))] += 1;
        color[16 + Math.min(3, Math.floor(maximum * 4))] += 1;
        luminanceHistogram[Math.min(15, Math.floor(luminance * 16))] += 1;
        grayscale[pixel / 4] = luminance;
      }
      const edges = new Array(8).fill(0);
      for (let row = 0; row < frameSize - 1; row += 1) {
        for (let column = 0; column < frameSize - 1; column += 1) {
          const index = row * frameSize + column;
          const horizontal = grayscale[index + 1] - grayscale[index];
          const vertical = grayscale[index + frameSize] - grayscale[index];
          const magnitude = Math.sqrt(horizontal ** 2 + vertical ** 2);
          if (magnitude < 0.025) continue;
          let angle = Math.atan2(vertical, horizontal);
          if (angle < 0) angle += Math.PI;
          edges[Math.min(7, Math.floor((angle / Math.PI) * 8))] += magnitude;
        }
      }
      const hashSamples: number[] = [];
      for (let row = 0; row < 8; row += 1) {
        for (let column = 0; column < 8; column += 1) {
          let total = 0;
          for (let y = 0; y < 6; y += 1) {
            for (let x = 0; x < 6; x += 1) total += grayscale[(row * 6 + y) * frameSize + column * 6 + x];
          }
          hashSamples.push(total / 36);
        }
      }
      const hashAverage = hashSamples.reduce((sum, value) => sum + value, 0) / hashSamples.length;
      return {
        color: normalize(color),
        luminance: normalize(luminanceHistogram),
        edges: normalize(edges),
        hash: hashSamples.map((value) => value >= hashAverage ? 1 : 0),
      };
    };
    const frames = [extractFrame(1), extractFrame(0.72)];
    const average = (key: "color" | "luminance" | "edges") => normalize(frames.reduce((combined, frame) => combined.map((value, index) => value + frame[key][index]), new Array(frames[0][key].length).fill(0)));
    resolve({
      color: average("color"),
      luminance: average("luminance"),
      edges: average("edges"),
      hash: frames.flatMap((frame) => frame.hash),
      aspect: image.naturalWidth / Math.max(1, image.naturalHeight),
    });
  };
  image.src = source;
});

const compareVisualFingerprints = (left: VisualFingerprint, right: VisualFingerprint) => {
  const histogramSimilarity = (first: number[], second: number[]) => {
    const length = Math.min(first.length, second.length);
    if (!length) return 0;
    const distance = first.slice(0, length).reduce((sum, value, index) => sum + Math.abs(value - second[index]), 0);
    return Math.max(0, 1 - distance / 2);
  };
  const hashSimilarity = (first: number[], second: number[]) => {
    const length = Math.min(first.length, second.length);
    if (!length) return 0;
    const differences = first.slice(0, length).reduce((sum, value, index) => sum + (value === second[index] ? 0 : 1), 0);
    return 1 - differences / length;
  };
  const colorSimilarity = histogramSimilarity(left.color, right.color);
  const luminanceSimilarity = histogramSimilarity(left.luminance, right.luminance);
  const edgeSimilarity = histogramSimilarity(left.edges, right.edges);
  const hashScore = hashSimilarity(left.hash, right.hash);
  const aspectSimilarity = Math.max(0, 1 - Math.min(1, Math.abs(Math.log(Math.max(0.1, left.aspect) / Math.max(0.1, right.aspect)))));
  return Math.max(0, Math.min(100, Math.round((colorSimilarity * 0.24 + luminanceSimilarity * 0.12 + edgeSimilarity * 0.38 + hashScore * 0.21 + aspectSimilarity * 0.05) * 100)));
};

const readScannerPreview = async (file: File) => {
  try {
    return await makeLocalImage(file);
  } catch {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("Could not read image"));
      reader.readAsDataURL(file);
    });
  }
};

function ProductImageScanner({
  products,
  promotionOffers,
  onClose,
  onView,
  onEdit,
  onUpdateStock,
  onAddNew,
}: {
  products: AdminProduct[];
  promotionOffers: PromotionOffer[];
  onClose: () => void;
  onView: (product: AdminProduct) => void;
  onEdit: (product: AdminProduct) => void;
  onUpdateStock: (product: AdminProduct) => void;
  onAddNew: (file: File, preview: string) => void;
}) {
  const [preview, setPreview] = useState("");
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [matches, setMatches] = useState<ProductScannerMatch[]>([]);
  const [status, setStatus] = useState<"idle" | "scanning" | "complete" | "error">("idle");
  const [error, setError] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const scanFile = async (file: File) => {
    setSourceFile(file);
    setMatches([]);
    setError("");
    setStatus("scanning");
    try {
      const imagePreview = await readScannerPreview(file);
      setPreview(imagePreview);
      if (!products.length) {
        setStatus("complete");
        setError("No catalog products are available to compare yet.");
        return;
      }
      const queryFingerprint = await createVisualFingerprint(imagePreview);
      const candidates = products.flatMap((product) => [
        product.image ? { product, variant: undefined, source: product.image } : null,
        ...(product.variants || []).filter((variant) => variant.image).map((variant) => ({ product, variant, source: variant.image })),
      ].filter((candidate): candidate is { product: AdminProduct; variant: ProductVariant | undefined; source: string } => Boolean(candidate)));
      const scored = await Promise.all(candidates.map(async (candidate) => {
        try {
          const fingerprint = await createVisualFingerprint(candidate.source);
          return { ...candidate, confidence: compareVisualFingerprints(queryFingerprint, fingerprint) };
        } catch {
          return null;
        }
      }));
      const bestByProduct = new Map<string, ProductScannerMatch>();
      scored.filter((candidate): candidate is { product: AdminProduct; variant: ProductVariant | undefined; source: string; confidence: number } => Boolean(candidate)).forEach((candidate) => {
        const current = bestByProduct.get(candidate.product.sku);
        if (!current || candidate.confidence > current.confidence) bestByProduct.set(candidate.product.sku, { product: candidate.product, variant: candidate.variant, confidence: candidate.confidence });
      });
      const rankedMatches = Array.from(bestByProduct.values()).sort((left, right) => right.confidence - left.confidence);
      const bestConfidence = rankedMatches[0]?.confidence || 0;
      setMatches(rankedMatches.filter((match) => match.confidence >= 68 && match.confidence >= bestConfidence - 14).slice(0, 4));
      setStatus("complete");
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : "Could not scan this image");
      setStatus("error");
    }
  };
  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
  }, []);
  const stopCamera = () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  };
  const startCamera = async () => {
    setError("");
    setStatus("idle");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Live camera is not supported in this browser. Please use a current mobile or desktop browser.");
      setStatus("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          height: { ideal: 720 },
          width: { ideal: 1280 },
        },
      });
      cameraStreamRef.current = stream;
      setCameraActive(true);
      window.requestAnimationFrame(() => {
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        void videoRef.current.play();
      });
    } catch {
      setError("Camera access was blocked. Allow camera permission and try again.");
      setStatus("error");
    }
  };
  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) {
      setError("Camera is still starting. Please wait a moment and try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("Could not capture the camera image. Please try again.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("Could not capture the camera image. Please try again.");
        return;
      }
      const file = new File([blob], `fanzzy-scan-${Date.now()}.jpg`, { type: "image/jpeg" });
      stopCamera();
      void scanFile(file);
    }, "image/jpeg", 0.92);
  };
  const statusLabel = (product: AdminProduct) => product.status === "Published" ? "Active" : "Inactive";
  const matchStock = (match: ProductScannerMatch) => match.variant?.stock === undefined ? `${match.product.stock} units` : `${match.variant.stock} units`;
  const matchVariant = (match: ProductScannerMatch) => match.variant ? [match.variant.name, match.variant.size ? `Size ${match.variant.size}` : ""].filter(Boolean).join(" · ") : "Main product image";
  const mrp = (product: AdminProduct) => product.compareAt && product.compareAt > parseMoney(product.price) ? formatAdminCurrency(product.compareAt) : product.price;
  const offerPrice = (product: AdminProduct) => {
    const productKeys = new Set([product.sku.toLowerCase(), product.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")]);
    const offer = promotionOffers.find((candidate) => isPromotionLive(candidate) && (!candidate.eligiblePaid.length || candidate.eligiblePaid.some((selection) => productKeys.has(String(selection.productId || "").toLowerCase()))));
    if (!offer) return "—";
    return offer.type === "bundle" ? formatAdminCurrency(offer.fixedBundlePrice) : product.price;
  };

  return (
    <section className="product-image-scanner" aria-labelledby="product-image-scanner-title">
      <div className="scanner-heading">
        <div>
          <p className="eyebrow">AI VISUAL SEARCH</p>
          <h3 id="product-image-scanner-title">Product Image Scanner</h3>
          <p>Compare shape, colour, pattern, and visual appearance against the existing Fanzzy catalog. Barcode and QR data are not used.</p>
        </div>
        <button className="product-modal-close scanner-close" onClick={onClose} aria-label="Close product image scanner">×</button>
      </div>
      <div className="scanner-stepper"><span className="active">01 Scan image</span><i>→</i><span className={status !== "idle" ? "active" : ""}>02 AI search</span><i>→</i><span className={matches.length ? "active" : ""}>03 Match details</span></div>
      {!preview && !cameraActive && <div className="scanner-dropzone"><span>✦</span><strong>Open live camera to scan a product</strong><small>Use the rear camera and keep the jewellery centered in frame.</small><div className="scanner-actions"><button className="module-primary" onClick={() => void startCamera()}>Open live camera</button></div></div>}
      {cameraActive && <div className="scanner-camera"><video ref={videoRef} autoPlay muted playsInline aria-label="Live product camera preview" /><p className="scanner-camera-hint">Center the product in the frame, then capture the photo.</p><div className="scanner-camera-actions"><button className="module-primary" onClick={capturePhoto}>Capture photo &amp; search</button><button className="module-secondary" onClick={stopCamera}>Cancel camera</button></div></div>}
      {preview && <div className="scanner-query"><img src={localPreviewImageSource(preview)} alt="Scanned product" /><div><p className="eyebrow">SCANNED IMAGE</p><strong>{status === "scanning" ? "Searching the product catalog…" : status === "error" ? "Scan could not be completed" : "Image ready"}</strong><small>{status === "scanning" ? `Comparing against ${products.length} product${products.length === 1 ? "" : "s"} images` : sourceFile?.name}</small><button className="module-secondary" onClick={() => { setPreview(""); setSourceFile(null); setMatches([]); setStatus("idle"); setError(""); }}>Scan another image</button></div></div>}
      {status === "scanning" && <div className="scanner-progress"><span className="status-light" /> AI visual search is comparing catalog images…</div>}
      {error && <p className="scanner-error">{error}</p>}
      {status === "complete" && matches.length > 0 && <div className="scanner-results"><div className="scanner-results-heading"><div><p className="eyebrow">MATCHING PRODUCTS</p><h4>{matches[0].confidence >= 82 ? `${matches[0].confidence}% Match — Same Product Found` : "Visually Similar Products Found"}</h4></div><span>{matches.length} result{matches.length === 1 ? "" : "s"}</span></div><div className="scanner-match-list">{matches.map((match) => <article className="scanner-match-card" key={match.product.sku}><div className="scanner-match-image"><img src={localPreviewImageSource(match.variant?.image || match.product.image)} alt={match.product.name} /><strong>{match.confidence}%</strong></div><div className="scanner-match-copy"><div className="scanner-match-title"><div><h5>{match.product.name}</h5><small>{match.product.sku} · {match.product.category}</small></div><span className={statusLabel(match.product) === "Active" ? "scanner-status active" : "scanner-status inactive"}>{statusLabel(match.product)}</span></div><p className="scanner-variant">Variant: <strong>{matchVariant(match)}</strong></p><div className="scanner-detail-grid"><span><small>Cost price / unit rate</small><strong>{match.product.cost}</strong></span><span><small>Selling price</small><strong>{match.product.price}</strong></span><span><small>MRP</small><strong>{mrp(match.product)}</strong></span><span><small>Offer price</small><strong>{offerPrice(match.product)}</strong></span><span><small>Available stock</small><strong>{matchStock(match)}</strong></span><span><small>Product ID / SKU</small><strong>{match.product.sku}</strong></span></div><div className="scanner-match-actions"><button className="module-secondary" onClick={() => onView(match.product)}>View Product</button><button className="module-secondary" onClick={() => onEdit(match.product)}>Edit Product</button><button className="module-primary" onClick={() => onUpdateStock(match.product)}>Update Stock</button></div></div></article>)}</div></div>}
      {status === "complete" && matches.length === 0 && <div className="scanner-no-match"><span>❌</span><h4>No Matching Product Found in Fanzzy</h4><p>The image did not reach the visual-match threshold against the current catalog.</p>{sourceFile && <button className="module-primary" onClick={() => onAddNew(sourceFile, preview)}>+ Add as New Product</button>}</div>}
    </section>
  );
}

type ReportPeriod = "today" | "this-week" | "this-month" | "last-month" | "all-time" | "custom";
type ReportMovementFilter = "all" | "sales" | "slow" | "no-sales" | "out-of-stock";
type ProductReportRow = {
  product: AdminProduct;
  units: number;
  revenue: number;
  stockDetails: string;
};
type SalesProductReportRow = {
  invoiceNumber: string;
  orderId: string;
  customerName: string;
  date: string;
  productName: string;
  sku: string;
  units: number;
  unitRate: number;
  grossSales: number;
  taxableSales: number;
  cgst: number;
  sgst: number;
  grossProfit: number | null;
};

const parseReportMoney = (value: string | number) =>
  typeof value === "number"
    ? value
    : Number(String(value).replace(/[^0-9.]/g, "")) || 0;

const getReportInvoiceNumber = (order: Pick<OrderRecord, "id"> & { invoiceNumber?: string }) => order.invoiceNumber || order.id;

const getReportStockSummary = (product: Pick<AdminProduct, "stock" | "variantType" | "sizes" | "sizeStock" | "variants">) => {
  const formatStock = (value: unknown) => Number.isFinite(Number(value)) ? String(Math.max(0, Number(value))) : "0";
  const variants = product.variants || [];
  const hasVariantStock = variants.some((variant) => variant.stock !== undefined && Number.isFinite(Number(variant.stock)));
  if (variants.length && hasVariantStock) {
    const details = variants.map((variant, index) => {
      const label = product.variantType === "size"
        ? variant.size || variant.name || `Size ${index + 1}`
        : variant.name || `Option ${index + 1}`;
      return `${product.variantType === "size" ? `Size ${label}` : label}: ${formatStock(variant.stock)}`;
    });
    return { stock: variants.reduce((total, variant) => total + Math.max(0, Number(variant.stock) || 0), 0), details: details.join(" · ") };
  }
  const sizes = product.sizes || [];
  const sizeStock = product.sizeStock || {};
  if (product.variantType === "size" && sizes.length && Object.keys(sizeStock).length) {
    const details = sizes.map((size) => `Size ${size}: ${formatStock(sizeStock[size])}`);
    return { stock: sizes.reduce((total, size) => total + Math.max(0, Number(sizeStock[size]) || 0), 0), details: details.join(" · ") };
  }
  return { stock: Math.max(0, Number(product.stock) || 0), details: "Product stock" };
};

const reportNameKey = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ");
const reportDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const reportDateBounds = (period: ReportPeriod, latestDate: string, fromDate: string, toDate: string) => {
  const latest = new Date(`${latestDate}T00:00:00`);
  if (period === "today") return { from: latestDate, to: latestDate };
  if (period === "this-week") {
    const start = new Date(latest);
    const day = start.getDay();
    start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
    return { from: reportDateKey(start), to: latestDate };
  }
  if (period === "this-month") return { from: `${latestDate.slice(0, 8)}01`, to: latestDate };
  if (period === "last-month") {
    const start = new Date(latest.getFullYear(), latest.getMonth() - 1, 1);
    const end = new Date(latest.getFullYear(), latest.getMonth(), 0);
    return { from: reportDateKey(start), to: reportDateKey(end) };
  }
  if (period === "custom") return { from: fromDate || "0000-01-01", to: toDate || "9999-12-31" };
  return { from: "0000-01-01", to: "9999-12-31" };
};

function ReportsWorkspace({
  onNotify,
  view,
}: {
  onNotify: (message: string) => void;
  view: ReportView;
}) {
  const [period, setPeriod] = useState<ReportPeriod>("all-time");
  const [fromDate, setFromDate] = useState(() => `${new Date().toISOString().slice(0, 8)}01`);
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [orders, setOrders] = useState<OrderRecord[]>(adminOrders);
  const [products, setProducts] = useState<AdminProduct[]>(adminProducts);
  const [productDamages, setProductDamages] = useState<ProductDamageMap>({});
  const [itemMovementFilter, setItemMovementFilter] = useState<ReportMovementFilter>("all");
  const [exportingReport, setExportingReport] = useState(false);

  useEffect(() => {
    let active = true;
    const syncOrders = async () => {
      const merged = new Map<string, OrderRecord>();
      const remote = await fetchStoreOrders<OrderRecord>();
      remote.data?.forEach((order) => {
        if (order?.id && !isDemoOrder(order)) merged.set(order.id, order);
      });
      if (remote.error || remote.data === null) try {
        const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-orders"));
        const parsed = stored ? JSON.parse(stored) as OrderRecord[] : [];
        if (Array.isArray(parsed)) parsed.forEach((order) => {
          if (order?.id && !isDemoOrder(order) && !merged.has(order.id)) merged.set(order.id, order);
        });
      } catch {
        browserLocalStorage.removeItem(dataCacheKey("fanzzy-orders"));
      }
      if (active) setOrders(Array.from(merged.values()).filter((order) => order?.date && order?.total && hasConfirmedPayment(order)));
    };
    const syncProducts = async () => {
      const [remote, pricingRemote, variantsRemote, variantTypeRemote, sizesRemote, sizeStockRemote] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productPricing"),
        fetchStoreSetting("productVariants"),
        fetchStoreSetting("productVariantType"),
        fetchStoreSetting("productSizes"),
        fetchStoreSetting("productSizeStock"),
      ]);
      if (!active) return;
      let pricingMap: Record<string, { gstRate?: number; markup?: number }> = {};
      if (pricingRemote.value) {
        try {
          const parsed = JSON.parse(pricingRemote.value) as Record<string, { gstRate?: number; markup?: number }>;
          if (parsed && typeof parsed === "object") pricingMap = parsed;
        } catch {
          pricingMap = {};
        }
      }
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      if (variantsRemote.value) {
        try {
          const parsed = JSON.parse(variantsRemote.value) as Record<string, ProductVariant[]>;
          if (parsed && typeof parsed === "object") variantsMap = parsed;
        } catch {
          variantsMap = {};
        }
      }
      if (variantTypeRemote.value) {
        try {
          const parsed = JSON.parse(variantTypeRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            variantTypeMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"),
            );
          }
        } catch {
          variantTypeMap = {};
        }
      }
      if (sizesRemote.value) {
        try {
          const parsed = JSON.parse(sizesRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            sizesMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((size) => typeof size === "string")),
            );
          }
        } catch {
          sizesMap = {};
        }
      }
      if (sizeStockRemote.value) {
        try {
          const parsed = JSON.parse(sizeStockRemote.value) as Record<string, Record<string, number>>;
          if (parsed && typeof parsed === "object") sizeStockMap = parsed;
        } catch {
          sizeStockMap = {};
        }
      }
      const next =
        !remote.error && remote.data !== null
          ? remote.data.filter((product) => !isDemoProduct(product)).map((product) => {
              const variants = variantsMap[product.sku]?.length ? variantsMap[product.sku] : product.variants || [];
              const configuredSizeStock = sizeStockMap[product.sku] || {};
              const sizes = sizesMap[product.sku]?.length
                ? sizesMap[product.sku]
                : product.sizes?.length
                  ? product.sizes
                  : Object.keys(configuredSizeStock).length
                    ? Object.keys(configuredSizeStock)
                  : Array.from(new Set(variants.map((variant) => variant.size).filter((size): size is string => Boolean(size))));
              const sizeStock = Object.keys(configuredSizeStock).length
                ? configuredSizeStock
                : Object.fromEntries(variants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!])) as Record<string, number>;
              const variantType = variantTypeMap[product.sku] || product.variantType || (sizes.length ? "size" : "normal");
              const stockSummary = getReportStockSummary({ stock: product.stock, variantType, sizes, sizeStock, variants });
              return {
                name: product.name,
                sku: product.sku,
                category: product.category,
                stock: stockSummary.stock,
                stockDetails: stockSummary.details,
                price: formatAdminCurrency(product.price),
                cost: formatAdminCurrency(product.cost ?? 0),
                status: product.status,
                image: product.image || adminPlaceholderImage,
                hoverImage: product.hoverImage || product.image || adminPlaceholderImage,
                gstRate: pricingMap[product.sku]?.gstRate || 0,
                markup: pricingMap[product.sku]?.markup || 0,
                sizes,
                sizeStock,
                variants,
                variantType,
              };
            })
          : adminProducts;
      setProducts(next);
    };
    void syncOrders();
    void syncProducts();
    const syncOrdersFromEvent = () => { void syncOrders(); };
    window.addEventListener("storage", syncOrdersFromEvent);
    window.addEventListener("storage", syncProducts);
    window.addEventListener("fanzzy-orders-updated", syncOrdersFromEvent);
    window.addEventListener("fanzzy-products-updated", syncProducts);
    return () => {
      active = false;
      window.removeEventListener("storage", syncOrdersFromEvent);
      window.removeEventListener("storage", syncProducts);
      window.removeEventListener("fanzzy-orders-updated", syncOrdersFromEvent);
      window.removeEventListener("fanzzy-products-updated", syncProducts);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const readLocalDamages = () => {
      const stored = browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (active && parsed && typeof parsed === "object" && !Array.isArray(parsed)) setProductDamages(parsed);
      } catch {
        // Ignore malformed local damage history.
      }
    };
    const loadDamages = async () => {
      const remote = await fetchStoreSetting("productDamages");
      const stored = remote.value || browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (active && parsed && typeof parsed === "object" && !Array.isArray(parsed)) setProductDamages(parsed);
      } catch {
        readLocalDamages();
      }
    };
    const runLoadDamages = () => { void loadDamages().catch(() => undefined); };
    runLoadDamages();
    window.addEventListener("fanzzy-product-damages-updated", readLocalDamages);
    window.addEventListener("storage", readLocalDamages);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-product-damages-updated", readLocalDamages);
      window.removeEventListener("storage", readLocalDamages);
    };
  }, []);

  const latestDate = new Date().toISOString().slice(0, 10);
  const filteredOrders = useMemo(() => {
    const { from, to } = reportDateBounds(period, latestDate, fromDate, toDate);
    return orders.filter((order) => order.date >= from && order.date <= to);
  }, [fromDate, latestDate, orders, period, toDate]);

  const filteredDamages = useMemo(() => {
    const { from, to } = reportDateBounds(period, latestDate, fromDate, toDate);
    return Object.values(productDamages)
      .flat()
      .filter((record) => {
        const date = String(record.createdAt || "").slice(0, 10);
        return date >= from && date <= to;
      })
      .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  }, [fromDate, latestDate, period, productDamages, toDate]);

  const report = useMemo(() => {
    const salesOrders = activeReportSales(filteredOrders);
    const productsByKey = new Map<string, AdminProduct>();
    products.forEach((product) => {
      productsByKey.set(reportNameKey(product.name), product);
      productsByKey.set(reportNameKey(product.sku), product);
    });
    const salesProductRows: SalesProductReportRow[] = [];
    const sales = new Map<string, ProductReportRow>();
    products.forEach((product) => sales.set(product.sku, { product, units: 0, revenue: 0, stockDetails: getReportStockSummary(product).details }));
    salesOrders.forEach((order) => {
      order.items?.forEach((item) => {
        const match = (item.productId && productsByKey.get(reportNameKey(item.productId))) || productsByKey.get(reportNameKey(item.name));
        const units = Math.max(0, Number(item.quantity) || 0);
        if (units === 0) return;
        const grossSales = parseReportMoney(item.price) * units;
        const gstRate = Math.max(0, Number(match?.gstRate) || 0);
        const totalGst = gstRate > 0 ? grossSales * gstRate / (100 + gstRate) : 0;
        const taxableSales = grossSales - totalGst;
        const unitCost = match ? parseReportMoney(match.cost) : 0;
        salesProductRows.push({
          invoiceNumber: getReportInvoiceNumber(order),
          orderId: order.id,
          customerName: order.customerName || "Not provided",
          date: order.date,
          productName: match?.name || item.name || item.productId || "Unknown product",
          sku: match?.sku || item.productId || "",
          units,
          unitRate: grossSales / units,
          grossSales,
          taxableSales,
          cgst: totalGst / 2,
          sgst: totalGst / 2,
          grossProfit: match ? taxableSales - unitCost * units : null,
        });
        if (!match) return;
        const row = sales.get(match.sku);
        if (!row) return;
        row.units += units;
        row.revenue += grossSales;
      });
    });
    const productRows = Array.from(sales.values()).map((row) => {
      const stockSummary = getReportStockSummary(row.product);
      const cost = parseReportMoney(row.product.cost) * row.units;
      const stockValue = parseReportMoney(row.product.price) * stockSummary.stock;
      const costValue = parseReportMoney(row.product.cost) * stockSummary.stock;
      return {
        ...row,
        stock: stockSummary.stock,
        stockDetails: stockSummary.details,
        cost,
        profit: row.revenue - cost,
        stockValue,
        costValue,
        movement: row.product.stock <= 0 ? "Out of stock" : row.units === 0 ? "No sales" : row.units < 3 ? "Slow moving" : "Moving",
      };
    });
    const topProducts = [...productRows].filter((row) => row.units > 0).sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 10);
    const agedProducts = [...productRows].filter((row) => row.product.stock > 0).sort((a, b) => a.units - b.units || b.product.stock - a.product.stock).slice(0, 10);
    const inventoryRows = [...productRows].sort((a, b) => Number(a.product.stock > 0) - Number(b.product.stock > 0) || a.units - b.units || b.product.stock - a.product.stock);
    const categories = new Map<string, { products: number; units: number; revenue: number; profit: number; stockUnits: number; stockValue: number; costValue: number }>();
    productRows.forEach((row) => {
      const current = categories.get(row.product.category) ?? { products: 0, units: 0, revenue: 0, profit: 0, stockUnits: 0, stockValue: 0, costValue: 0 };
      current.products += 1;
      current.units += row.units;
      current.revenue += row.revenue;
      current.profit += row.profit;
      current.stockUnits += Math.max(0, row.product.stock);
      current.stockValue += row.stockValue;
      current.costValue += row.costValue;
      categories.set(row.product.category, current);
    });
    const categoryRows = Array.from(categories.entries()).map(([name, values]) => ({ name, ...values })).sort((a, b) => b.revenue - a.revenue || b.units - a.units);
    const damagedRows = filteredDamages.map((record) => {
      const product = (record.sku && productsByKey.get(reportNameKey(record.sku))) || productsByKey.get(reportNameKey(record.productName));
      const quantity = Math.max(0, Number(record.quantity) || 0);
      const unitPrice = product ? parseReportMoney(product.price) : 0;
      const unitCost = product ? parseReportMoney(product.cost) : 0;
      return {
        ...record,
        productName: product?.name || record.productName || record.sku,
        category: product?.category || "Deleted product",
        quantity,
        unitPrice,
        unitCost,
        retailValue: unitPrice * quantity,
        costValue: unitCost * quantity,
      };
    });
    const totalRevenue = salesOrders.reduce((sum, order) => sum + parseReportMoney(order.total), 0);
    const unitsSold = productRows.reduce((sum, row) => sum + row.units, 0);
    const stockValue = products.reduce((sum, product) => sum + parseReportMoney(product.price) * Math.max(0, product.stock), 0);
    const totalCost = productRows.reduce((sum, row) => sum + row.cost, 0);
    const statusNames = Array.from(new Set(["Delivered", "Processing", "Shipped", "Packed", "Cancelled", ...filteredOrders.map((order) => order.status)]));
    const statuses = statusNames.map((status) => ({
      name: status,
      count: filteredOrders.filter((order) => order.status === status).length,
    }));
    const daily = new Map<string, { revenue: number; orders: number; units: number }>();
    salesOrders.forEach((order) => {
      const current = daily.get(order.date) ?? { revenue: 0, orders: 0, units: 0 };
      current.revenue += parseReportMoney(order.total);
      current.orders += 1;
      current.units += order.items?.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0) || 0;
      daily.set(order.date, current);
    });
    const dailyRows = Array.from(daily.entries()).map(([date, values]) => ({ date, ...values })).sort((a, b) => b.date.localeCompare(a.date));
    const onlineOrders = salesOrders.filter((order) => !order.posSale && order.paymentMethod !== "cod" && Boolean(order.razorpayPaymentId));
    const codOrders = salesOrders.filter((order) => !order.posSale && order.paymentMethod === "cod");
    const posOrders = salesOrders.filter((order) => order.posSale);
    const payments = [
      { name: "Online", count: onlineOrders.length, revenue: onlineOrders.reduce((sum, order) => sum + parseReportMoney(order.total), 0) },
      { name: "COD", count: codOrders.length, revenue: codOrders.reduce((sum, order) => sum + parseReportMoney(order.total), 0) },
      { name: "POS", count: posOrders.length, revenue: posOrders.reduce((sum, order) => sum + parseReportMoney(order.total), 0) },
    ];
    const fulfilment = [
      { name: "Delivery", count: filteredOrders.filter((order) => order.fulfillmentMethod !== "pickup").length },
      { name: "Pickup", count: filteredOrders.filter((order) => order.fulfillmentMethod === "pickup").length },
    ];
    return {
      topProducts,
      agedProducts,
      inventoryRows,
      allProductRows: [...productRows].sort((a, b) => b.revenue - a.revenue || b.units - a.units),
      categoryRows,
      damagedRows,
      damagedUnits: damagedRows.reduce((sum, row) => sum + row.quantity, 0),
      damagedRetailValue: damagedRows.reduce((sum, row) => sum + row.retailValue, 0),
      damagedCostValue: damagedRows.reduce((sum, row) => sum + row.costValue, 0),
      salesProductRows,
      dailyRows,
      payments,
      fulfilment,
      orderRows: [...filteredOrders].sort((a, b) => b.date.localeCompare(a.date)),
      totalRevenue,
      unitsSold,
      stockValue,
      costValue: productRows.reduce((sum, row) => sum + row.costValue, 0),
      totalCost,
      grossProfit: totalRevenue - totalCost,
      averageOrder: salesOrders.length ? totalRevenue / salesOrders.length : 0,
      stockUnits: products.reduce((sum, product) => sum + Math.max(0, product.stock), 0),
      statuses,
      hasItemSales: unitsSold > 0,
    };
  }, [filteredDamages, filteredOrders, products]);

  const periodLabel = period === "today" ? "Today" : period === "this-week" ? "This week" : period === "this-month" ? "This month" : period === "last-month" ? "Last month" : period === "all-time" ? "All dates" : `${fromDate || "Start"} → ${toDate || "End"}`;
  const maxCategoryUnits = Math.max(1, report.categoryRows[0]?.units ?? 0);
  const showProductReport = view === "overview" || view === "item" || view === "top-selling";
  const showCategoryReport = view === "overview" || view === "category";
  const showInventoryReport = view === "overview" || view === "inventory";
  const showOrderReport = view === "overview" || view === "orders";
  const showDamagedReport = view === "overview" || view === "damaged";
  const detailTitle = view === "overview" ? "All report details" : view === "sales" ? "Sales report details" : view === "category" ? "Category report details" : view === "item" ? "Item report details" : view === "top-selling" ? "Top-selling item details" : view === "inventory" ? "Inventory / aged report details" : view === "orders" ? "Order status report details" : "Damaged items report details";
  const itemReportRows = report.allProductRows.filter((row) => {
    if (itemMovementFilter === "sales") return row.units > 0 && row.product.stock > 0;
    if (itemMovementFilter === "slow") return row.movement === "Slow moving";
    if (itemMovementFilter === "no-sales") return row.movement === "No sales";
    if (itemMovementFilter === "out-of-stock") return row.product.stock <= 0;
    return true;
  });
  const exportReport = async () => {
    if (exportingReport) return;
    let headers: string[] = [];
    let rows: unknown[][] = [];
    if (view === "sales") {
      headers = ["invoice_number", "order_id", "customer_name", "date", "product", "sku", "units_sold", "item_rate", "taxable_sales", "cgst", "sgst", "gross_sales", "gross_profit"];
      rows = report.salesProductRows.map((row) => [row.invoiceNumber, row.orderId, row.customerName, row.date, row.productName, row.sku, row.units, formatMoney(row.unitRate), formatMoney(row.taxableSales), formatMoney(row.cgst), formatMoney(row.sgst), formatMoney(row.grossSales), row.grossProfit === null ? "" : formatMoney(row.grossProfit)]);
    } else if (view === "category") {
      headers = ["category", "products", "units_sold", "revenue", "profit", "stock_units", "stock_value", "cost_value"];
      rows = report.categoryRows.map((category) => [category.name, category.products, category.units, formatAdminCurrency(category.revenue), formatAdminCurrency(category.profit), category.stockUnits, formatAdminCurrency(category.stockValue), formatAdminCurrency(category.costValue)]);
    } else if (view === "item") {
      headers = ["product", "sku", "category", "units_sold", "revenue", "profit", "stock", "stock_details", "stock_value", "cost_value", "movement"];
      rows = itemReportRows.map((row) => [row.product.name, row.product.sku, row.product.category, row.units, formatAdminCurrency(row.revenue), formatAdminCurrency(row.profit), row.stock, row.stockDetails, formatAdminCurrency(row.stockValue), formatAdminCurrency(row.costValue), row.movement]);
    } else if (view === "top-selling") {
      headers = ["rank", "product", "sku", "category", "units_sold", "revenue", "profit", "stock", "cost_value"];
      rows = report.topProducts.map((row, index) => [index + 1, row.product.name, row.product.sku, row.product.category, row.units, formatAdminCurrency(row.revenue), formatAdminCurrency(row.profit), row.product.stock, formatAdminCurrency(row.costValue)]);
    } else if (view === "inventory") {
      headers = ["product", "sku", "category", "status", "movement", "stock", "units_sold", "unit_price", "stock_value", "cost_value"];
      rows = report.inventoryRows.map((row) => [row.product.name, row.product.sku, row.product.category, row.product.status, row.movement, row.product.stock, row.units, formatAdminCurrency(parseReportMoney(row.product.price)), formatAdminCurrency(row.stockValue), formatAdminCurrency(row.costValue)]);
    } else if (view === "orders") {
      headers = ["order_id", "date", "customer", "status", "payment", "fulfilment", "items", "total", "phone", "email"];
      rows = report.orderRows.map((order) => [order.id, order.date, order.customerName, order.status, orderPaymentLabel(order), order.fulfillmentMethod === "pickup" ? `Pickup · ${order.pickupHubName || "Hub"}` : "Delivery", order.items?.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0) || 0, order.total, order.userPhone || order.phone, order.userEmail || order.email || ""]);
    } else if (view === "damaged") {
      headers = ["date", "product", "sku", "category", "quantity", "stock_scope", "reason", "estimated_retail_value", "estimated_cost_value"];
      rows = report.damagedRows.map((row) => [row.createdAt.slice(0, 10), row.productName, row.sku, row.category, row.quantity, row.stockScope, row.reason, formatAdminCurrency(row.retailValue), formatAdminCurrency(row.costValue)]);
    } else {
      headers = ["report_section", "name", "value", "detail"];
      rows = [
        ["KPI", "Revenue", formatAdminCurrency(report.totalRevenue), periodLabel],
        ["KPI", "Units sold", report.unitsSold, "From order items"],
        ["KPI", "Orders", filteredOrders.length, periodLabel],
        ["KPI", "Gross profit", formatAdminCurrency(report.grossProfit), "Revenue less product cost"],
        ["KPI", "Average order", formatAdminCurrency(report.averageOrder), "Revenue divided by orders"],
        ["KPI", "Stock units", report.stockUnits, "Current catalog"],
        ["KPI", "Stock value", formatAdminCurrency(report.stockValue), "Current catalog"],
        ["KPI", "Cost value", formatAdminCurrency(report.costValue), "Current stock at cost"],
        ...report.dailyRows.map((day) => ["Daily sales", day.date, formatAdminCurrency(day.revenue), `${day.orders} orders · ${day.units} units`]),
        ...report.categoryRows.map((category) => ["Category", category.name, category.units, formatAdminCurrency(category.revenue)]),
        ...report.topProducts.map((row) => ["Top-selling item", row.product.name, row.units, formatAdminCurrency(row.revenue)]),
         ...report.inventoryRows.map((row) => ["Inventory", row.product.name, row.product.stock, `${row.units} units sold · ${row.movement}`]),
         ["Damaged items", "Units", report.damagedUnits, `${formatAdminCurrency(report.damagedCostValue)} estimated cost`],
         ...report.statuses.map((status) => ["Order status", status.name, status.count, "Orders"]),
      ];
    }
    setExportingReport(true);
    try {
      const blob = await createReportWorkbook(headers, rows);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `fanzzy-${view === "overview" ? "all-reports" : `${view}-report`}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      onNotify("Excel report exported");
    } catch {
      onNotify("Could not export report. Please try again.");
    } finally {
      setExportingReport(false);
    }
  };

  return (
    <section className="panel module-workspace reports-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">ANALYTICS</p>
          <h2>Store reports</h2>
          <p>See what sells, what is slowing down, and where your store is strongest.</p>
        </div>
        <div className="report-period-control">
          <button className="module-secondary report-export-button" onClick={exportReport} disabled={exportingReport}>{exportingReport ? "Exporting…" : "Export report ↗"}</button>
          <label>
            {view === "sales" ? "Sales filter" : "Report period"}
            <select value={period} onChange={(event) => setPeriod(event.target.value as ReportPeriod)}>
              <option value="today">Today</option>
              <option value="this-week">This week</option>
              <option value="this-month">This month</option>
              <option value="last-month">Last month</option>
              <option value="all-time">All dates</option>
              <option value="custom">Custom range</option>
            </select>
          </label>
          {period === "custom" && <div className="report-date-fields"><label>Start<input type="date" value={fromDate} max={toDate || undefined} onChange={(event) => setFromDate(event.target.value)} /></label><label>End<input type="date" value={toDate} min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} /></label></div>}
        </div>
      </div>
      <div className="module-summary"><span><i className="status-light" />{periodLabel}</span><span>{filteredOrders.length} orders analyzed</span></div>
      <div className="report-kpi-grid">
        <div className="report-kpi"><small>Revenue</small><strong>{formatAdminCurrency(report.totalRevenue)}</strong><span>{periodLabel}</span></div>
        <div className="report-kpi"><small>Units sold</small><strong>{report.unitsSold}</strong><span>From order items</span></div>
        <div className="report-kpi"><small>Orders</small><strong>{filteredOrders.length}</strong><span>Selected period</span></div>
        <div className="report-kpi"><small>Gross profit</small><strong>{formatAdminCurrency(report.grossProfit)}</strong><span>Revenue less cost</span></div>
        <div className="report-kpi"><small>Average order</small><strong>{formatAdminCurrency(report.averageOrder)}</strong><span>Per confirmed order</span></div>
        <div className="report-kpi"><small>Stock units</small><strong>{report.stockUnits}</strong><span>Current catalog</span></div>
        <div className="report-kpi"><small>Stock value</small><strong>{formatAdminCurrency(report.stockValue)}</strong><span>Current catalog</span></div>
        <div className="report-kpi"><small>Cost value</small><strong>{formatAdminCurrency(report.costValue)}</strong><span>Current stock at cost</span></div>
      </div>
      <div className="reports-grid">
        {showProductReport && <article className="report-card report-card-wide">
          <div className="report-card-head"><div><p className="eyebrow">PRODUCT PERFORMANCE</p><h3>{view === "top-selling" ? "Top-selling items" : "Item performance"}</h3></div><span>Units sold</span></div>
          {report.hasItemSales ? <div className="report-table">{report.topProducts.map((row, index) => <div className="report-row" key={row.product.sku}><b>{String(index + 1).padStart(2, "0")}</b><span><strong>{row.product.name}</strong><small>{row.product.category}</small></span><em>{row.units} units</em><strong>{formatAdminCurrency(row.revenue)}</strong></div>)}</div> : <div className="report-empty">Item-level sales will appear here after orders include products.</div>}
        </article>}
        {showCategoryReport && <article className="report-card">
          <div className="report-card-head"><div><p className="eyebrow">CATEGORY PERFORMANCE</p><h3>Best-selling categories</h3></div></div>
          <div className="category-report-list">{report.categoryRows.map((category) => <div className="category-report-row" key={category.name}><div><strong>{category.name}</strong><span>{category.units} units · {formatAdminCurrency(category.revenue)}</span></div><div className="category-report-bar"><i style={{ width: `${Math.max(5, (category.units / maxCategoryUnits) * 100)}%` }} /></div></div>)}</div>
        </article>}
         {showInventoryReport && <article className="report-card">
           <div className="report-card-head"><div><p className="eyebrow">INVENTORY HEALTH</p><h3>Slow / aged inventory</h3></div><span>Lowest movement</span></div>
           <div className="report-table">{report.agedProducts.map((row) => <div className="report-row aged-report-row" key={row.product.sku}><span><strong>{row.product.name}</strong><small>{row.units ? `${row.units} units sold` : "No recorded sales"}</small></span><em>{row.product.stock} in stock</em><strong>{formatAdminCurrency(parseReportMoney(row.product.price) * row.product.stock)}</strong></div>)}</div>
           <p className="report-help">Prioritise these products for a campaign, bundle, or clearance review.</p>
         </article>}
         {showDamagedReport && <article className="report-card">
           <div className="report-card-head"><div><p className="eyebrow">DAMAGE REPORT</p><h3>Damaged items</h3></div><span>{report.damagedRows.length} records</span></div>
           {report.damagedRows.length ? <div className="report-table">{report.damagedRows.slice(0, 5).map((row) => <div className="report-row aged-report-row" key={row.id}><span><strong>{row.productName}</strong><small>{row.reason}</small></span><em>{row.quantity} unit{row.quantity === 1 ? "" : "s"}</em><strong>{formatAdminCurrency(row.costValue)}</strong></div>)}</div> : <div className="report-empty">No damaged items in this period.</div>}
           <p className="report-help">Estimated cost value: {formatAdminCurrency(report.damagedCostValue)} · {report.damagedUnits} units removed.</p>
         </article>}
         {showOrderReport && <article className="report-card">
          <div className="report-card-head"><div><p className="eyebrow">ORDER HEALTH</p><h3>Order status report</h3></div></div>
          <div className="status-report-list">{report.statuses.map((status) => <div key={status.name}><span>{status.name}</span><strong>{status.count}</strong></div>)}</div>
          <button className="report-link" onClick={() => onNotify("Open Orders to manage fulfilment")}>Manage orders ↗</button>
        </article>}
      </div>
      <section className="report-detail-panel">
        <div className="report-detail-head"><div><p className="eyebrow">FULL BREAKDOWN</p><h3>{detailTitle}</h3><span>{periodLabel} · {filteredOrders.length} confirmed orders · {products.length} catalog items</span></div><span className="report-detail-note">Use Export report for the same detail in Excel Workbook (.xlsx) format.</span></div>
        {view === "overview" && <div className="report-detail-split">
          <div className="report-detail-block"><div className="report-detail-block-head"><strong>Daily sales detail</strong><span>{report.dailyRows.length} active dates</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Date</th><th>Orders</th><th>Units</th><th>Revenue</th></tr></thead><tbody>{report.dailyRows.length ? report.dailyRows.map((day) => <tr key={day.date}><td>{day.date}</td><td>{day.orders}</td><td>{day.units}</td><td>{formatAdminCurrency(day.revenue)}</td></tr>) : <tr><td colSpan={4}>No confirmed sales in this period.</td></tr>}</tbody></table></div></div>
        </div>}
        {view === "sales" && <div className="report-detail-split">
          <div className="report-detail-block"><div className="report-detail-block-head"><strong>Daily sales detail</strong><span>{report.dailyRows.length} active dates</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Date</th><th>Orders</th><th>Units</th><th>Revenue</th></tr></thead><tbody>{report.dailyRows.length ? report.dailyRows.map((day) => <tr key={day.date}><td>{day.date}</td><td>{day.orders}</td><td>{day.units}</td><td>{formatAdminCurrency(day.revenue)}</td></tr>) : <tr><td colSpan={4}>No confirmed sales in this period.</td></tr>}</tbody></table></div></div>
        </div>}
        {view === "sales" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Payment &amp; fulfilment</strong><span>Order mix</span></div><div className="report-mini-list">{report.payments.map((payment) => <div key={payment.name}><span>{payment.name}<small>{formatAdminCurrency(payment.revenue)}</small></span><strong>{payment.count}</strong></div>)}{report.fulfilment.map((method) => <div key={method.name}><span>{method.name}<small>Fulfilment method</small></span><strong>{method.count}</strong></div>)}</div></div>}
        {view === "sales" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Sales by product</strong><span>{report.salesProductRows.length} product lines</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Invoice number</th><th>Order ID</th><th>Customer name</th><th>Date</th><th>Product</th><th>SKU</th><th>Units</th><th>Item rate</th><th>Taxable sales</th><th>CGST</th><th>SGST</th><th>Gross sales</th><th>Gross profit</th></tr></thead><tbody>{report.salesProductRows.length ? report.salesProductRows.map((row, index) => <tr key={`${row.orderId}-${row.sku}-${index}`}><td>{row.invoiceNumber}</td><td>{row.orderId}</td><td>{row.customerName}</td><td>{row.date}</td><td>{row.productName}</td><td>{row.sku || "—"}</td><td>{row.units}</td><td>{formatMoney(row.unitRate)}</td><td>{formatMoney(row.taxableSales)}</td><td>{formatMoney(row.cgst)}</td><td>{formatMoney(row.sgst)}</td><td>{formatMoney(row.grossSales)}</td><td>{row.grossProfit === null ? "Unavailable" : formatMoney(row.grossProfit)}</td></tr>) : <tr><td colSpan={13}>No confirmed sales in this period.</td></tr>}</tbody></table></div><p className="report-help">Item rate is the gross selling rate for one unit. CGST and SGST are split equally from the GST included in each product sale. Gross profit is taxable sales less product cost. Decimal values are shown up to 2 places.</p></div>}
        {view === "overview" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Category summary</strong><span>{report.categoryRows.length} categories</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Category</th><th>Products</th><th>Units sold</th><th>Revenue</th><th>Profit</th><th>Stock value</th><th>Cost value</th></tr></thead><tbody>{report.categoryRows.map((category) => <tr key={category.name}><td>{category.name}</td><td>{category.products}</td><td>{category.units}</td><td>{formatAdminCurrency(category.revenue)}</td><td>{formatAdminCurrency(category.profit)}</td><td>{formatAdminCurrency(category.stockValue)}</td><td>{formatAdminCurrency(category.costValue)}</td></tr>)}</tbody></table></div></div>}
        {view === "category" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Every category</strong><span>{report.categoryRows.length} rows</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Category</th><th>Products</th><th>Units sold</th><th>Revenue</th><th>Profit</th><th>Stock units</th><th>Stock value</th><th>Cost value</th></tr></thead><tbody>{report.categoryRows.map((category) => <tr key={category.name}><td>{category.name}</td><td>{category.products}</td><td>{category.units}</td><td>{formatAdminCurrency(category.revenue)}</td><td>{formatAdminCurrency(category.profit)}</td><td>{category.stockUnits}</td><td>{formatAdminCurrency(category.stockValue)}</td><td>{formatAdminCurrency(category.costValue)}</td></tr>)}</tbody></table></div></div>}
        {(view === "item" || view === "top-selling") && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><div><strong>{view === "top-selling" ? "Ranked best sellers" : "Every catalog item"}</strong><span>{view === "top-selling" ? report.topProducts.length : itemReportRows.length} rows</span></div>{view === "item" && <label className="report-table-filter">Filter items<select value={itemMovementFilter} onChange={(event) => setItemMovementFilter(event.target.value as ReportMovementFilter)}><option value="all">All items</option><option value="sales">Sales items</option><option value="slow">Slow moving</option><option value="no-sales">No sales</option><option value="out-of-stock">Out of stock</option></select></label>}</div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>{view === "top-selling" ? "Rank" : "Product"}</th><th>{view === "top-selling" ? "Product" : "SKU"}</th><th>Category</th><th>Units</th><th>Revenue</th><th>Profit</th><th>Stock</th>{view === "item" && <th>Stock details</th>}<th>Stock value</th><th>Cost value</th><th>Movement</th></tr></thead><tbody>{(view === "top-selling" ? report.topProducts : itemReportRows).map((row, index) => <tr key={row.product.sku}><td>{view === "top-selling" ? String(index + 1).padStart(2, "0") : row.product.name}</td><td>{view === "top-selling" ? row.product.name : row.product.sku}</td><td>{row.product.category}</td><td>{row.units}</td><td>{formatAdminCurrency(row.revenue)}</td><td>{formatAdminCurrency(row.profit)}</td><td>{row.stock}</td>{view === "item" && <td>{row.stockDetails}</td>}<td>{formatAdminCurrency(row.stockValue)}</td><td>{formatAdminCurrency(row.costValue)}</td><td><span className={`report-movement ${row.movement.toLowerCase().replace(/\s+/g, "-")}`}>{row.movement}</span></td></tr>)}</tbody></table></div>{view === "item" && <p className="report-help">Stock and cost value include variant or size stock when those quantities are configured. Stock details shows the quantity for each option.</p>}</div>}
        {view === "inventory" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Complete inventory movement</strong><span>{report.inventoryRows.length} products</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Product</th><th>SKU</th><th>Category</th><th>Status</th><th>Movement</th><th>Stock</th><th>Units sold</th><th>Unit price</th><th>Stock value</th><th>Cost value</th></tr></thead><tbody>{report.inventoryRows.map((row) => <tr key={row.product.sku}><td>{row.product.name}</td><td>{row.product.sku}</td><td>{row.product.category}</td><td>{row.product.status}</td><td><span className={`report-movement ${row.movement.toLowerCase().replace(/\s+/g, "-")}`}>{row.movement}</span></td><td>{row.product.stock}</td><td>{row.units}</td><td>{formatAdminCurrency(parseReportMoney(row.product.price))}</td><td>{formatAdminCurrency(row.stockValue)}</td><td>{formatAdminCurrency(row.costValue)}</td></tr>)}</tbody></table></div></div>}
         {view === "orders" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Every confirmed order</strong><span>{report.orderRows.length} orders</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Status</th><th>Payment</th><th>Fulfilment</th><th>Items</th><th>Total</th><th>Phone</th></tr></thead><tbody>{report.orderRows.length ? report.orderRows.map((order) => <tr key={order.id}><td>{order.id}</td><td>{order.date}</td><td>{order.customerName}</td><td><span className={`report-order-status ${order.status.toLowerCase()}`}>{order.status}</span></td><td>{orderPaymentLabel(order)}</td><td>{order.fulfillmentMethod === "pickup" ? `Pickup · ${order.pickupHubName || "Hub"}` : "Delivery"}</td><td>{order.items?.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0) || 0}</td><td>{order.total}</td><td>{order.userPhone || order.phone}</td></tr>) : <tr><td colSpan={9}>No confirmed orders in this period.</td></tr>}</tbody></table></div></div>}
         {view === "damaged" && <div className="report-detail-block report-detail-wide"><div className="report-detail-block-head"><strong>Every damaged item</strong><span>{report.damagedRows.length} records · {report.damagedUnits} units</span></div><div className="report-table-wrap"><table className="report-detail-table"><thead><tr><th>Date</th><th>Product</th><th>SKU</th><th>Category</th><th>Quantity</th><th>Scope</th><th>Reason</th><th>Retail value</th><th>Cost value</th></tr></thead><tbody>{report.damagedRows.length ? report.damagedRows.map((row) => <tr key={row.id}><td>{row.createdAt.slice(0, 10)}</td><td>{row.productName}</td><td>{row.sku}</td><td>{row.category}</td><td>{row.quantity}</td><td>{row.stockScope}</td><td>{row.reason}</td><td>{formatAdminCurrency(row.retailValue)}</td><td>{formatAdminCurrency(row.costValue)}</td></tr>) : <tr><td colSpan={9}>No damaged items in this period.</td></tr>}</tbody></table></div></div>}
      </section>
    </section>
  );
}

const damageVariantLabel = (stockScope: string) => !stockScope || stockScope.trim().toLowerCase() === "product stock" ? "No variant" : stockScope;

function DamagedProductsWorkspace({ onNotify, onRecordDamage, damageProductSku, onDamageRequestHandled }: { onNotify: (message: string) => void; onRecordDamage?: (sku: string) => void; damageProductSku?: string; onDamageRequestHandled?: () => void }) {
  const [products, setProducts] = useState<AdminProduct[]>(adminProducts);
  const [productDamages, setProductDamages] = useState<ProductDamageMap>({});
  const [query, setQuery] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [restoringId, setRestoringId] = useState("");
  const [damagePickerOpen, setDamagePickerOpen] = useState(false);
  const [damagePickerQuery, setDamagePickerQuery] = useState("");

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      const [remote, variantsRemote, variantTypeRemote, sizesRemote, sizeStockRemote] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productVariants"),
        fetchStoreSetting("productVariantType"),
        fetchStoreSetting("productSizes"),
        fetchStoreSetting("productSizeStock"),
      ]);
      if (!active) return;
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      if (variantsRemote.value) {
        try {
          const parsed = JSON.parse(variantsRemote.value) as Record<string, ProductVariant[]>;
          if (parsed && typeof parsed === "object") variantsMap = parsed;
        } catch {
          variantsMap = {};
        }
      }
      if (variantTypeRemote.value) {
        try {
          const parsed = JSON.parse(variantTypeRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            variantTypeMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"),
            );
          }
        } catch {
          variantTypeMap = {};
        }
      }
      if (sizesRemote.value) {
        try {
          const parsed = JSON.parse(sizesRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            sizesMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((size) => typeof size === "string")),
            );
          }
        } catch {
          sizesMap = {};
        }
      }
      if (sizeStockRemote.value) {
        try {
          const parsed = JSON.parse(sizeStockRemote.value) as Record<string, Record<string, number>>;
          if (parsed && typeof parsed === "object") sizeStockMap = parsed;
        } catch {
          sizeStockMap = {};
        }
      }
      if (!remote.error && remote.data !== null) {
        setProducts(remote.data.filter((product) => !isDemoProduct(product)).map((product) => {
          const variants = variantsMap[product.sku]?.length ? variantsMap[product.sku] : product.variants || [];
          const configuredSizeStock = sizeStockMap[product.sku] || {};
          const sizes = sizesMap[product.sku]?.length
            ? sizesMap[product.sku]
            : product.sizes?.length
              ? product.sizes
              : Object.keys(configuredSizeStock).length
                ? Object.keys(configuredSizeStock)
              : Array.from(new Set(variants.map((variant) => variant.size).filter((size): size is string => Boolean(size))));
          const sizeStock = Object.keys(configuredSizeStock).length
            ? configuredSizeStock
            : Object.fromEntries(variants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!])) as Record<string, number>;
          const variantType = variantTypeMap[product.sku] || product.variantType || (sizes.length ? "size" : "normal");
          const stockSummary = getReportStockSummary({ stock: product.stock, variantType, sizes, sizeStock, variants });
          return {
            name: product.name,
            sku: product.sku,
            category: product.category,
            stock: stockSummary.stock,
            price: formatAdminCurrency(product.price),
            cost: formatAdminCurrency(product.cost ?? 0),
            status: product.status,
            image: product.image || adminPlaceholderImage,
            hoverImage: product.hoverImage || product.image || adminPlaceholderImage,
            sizes,
            sizeStock,
            variants,
            variantType,
          };
        }));
        return;
      }
      const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as Array<Partial<AdminProduct> & { id?: string; price?: string | number; cost?: string | number }>;
        if (!Array.isArray(parsed)) return;
        setProducts(parsed.filter((product) => !isDemoProduct(product)).map((product) => ({
          name: String(product.name || "Untitled product"),
          sku: String(product.sku || product.id || ""),
          category: String(product.category || "Uncategorised"),
          stock: Number(product.stock) || 0,
          price: typeof product.price === "number" ? formatAdminCurrency(product.price) : String(product.price || "₹0"),
          cost: typeof product.cost === "number" ? formatAdminCurrency(product.cost) : String(product.cost || "₹0"),
          status: product.status === "Draft" || product.status === "Low stock" ? product.status : "Published",
          image: String(product.image || adminPlaceholderImage),
          hoverImage: String(product.hoverImage || product.image || adminPlaceholderImage),
          sizes: product.sizes || [],
          variants: product.variants || [],
          variantType: product.variantType || (product.sizes?.length ? "size" : "normal"),
        })));
      } catch {
        // Keep the empty state if local catalog cache is malformed.
      }
    };
    void loadProducts().catch(() => undefined);
    window.addEventListener("fanzzy-products-updated", loadProducts);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-products-updated", loadProducts);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const readLocalDamages = () => {
      const stored = browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (active && parsed && typeof parsed === "object" && !Array.isArray(parsed)) setProductDamages(parsed);
      } catch {
        // Ignore malformed local damage history.
      }
    };
    const loadDamages = async () => {
      const remote = await fetchStoreSetting("productDamages");
      const stored = remote.value || browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (active && parsed && typeof parsed === "object" && !Array.isArray(parsed)) setProductDamages(parsed);
      } catch {
        readLocalDamages();
      }
    };
    void loadDamages().catch(readLocalDamages);
    window.addEventListener("fanzzy-product-damages-updated", readLocalDamages);
    window.addEventListener("storage", readLocalDamages);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-product-damages-updated", readLocalDamages);
      window.removeEventListener("storage", readLocalDamages);
    };
  }, []);

  const damagedRows = useMemo(() => {
    const productsByKey = new Map<string, AdminProduct>();
    products.forEach((product) => {
      productsByKey.set(reportNameKey(product.name), product);
      productsByKey.set(reportNameKey(product.sku), product);
    });
    return Object.values(productDamages)
      .flat()
      .map((record) => {
        const product = (record.sku && productsByKey.get(reportNameKey(record.sku))) || productsByKey.get(reportNameKey(record.productName));
        const quantity = Math.max(0, Number(record.quantity) || 0);
        const unitPrice = product ? parseReportMoney(product.price) : 0;
        const unitCost = product ? parseReportMoney(product.cost) : 0;
        return {
          ...record,
          productName: product?.name || record.productName || record.sku,
          category: product?.category || "Deleted product",
          currentStock: product ? getReportStockSummary(product).stock : null,
          quantity,
          retailValue: unitPrice * quantity,
          costValue: unitCost * quantity,
        };
      })
      .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  }, [productDamages, products]);

  const productOptions = useMemo(() => Array.from(new Map(damagedRows.map((row) => [row.sku, row.productName])).entries()).sort((left, right) => left[1].localeCompare(right[1])), [damagedRows]);
  const categoryOptions = useMemo(() => Array.from(new Set(damagedRows.map((row) => row.category))).sort((left, right) => left.localeCompare(right)), [damagedRows]);
  const scopeOptions = useMemo(() => Array.from(new Set(damagedRows.map((row) => row.stockScope))).sort((left, right) => left.localeCompare(right)), [damagedRows]);
  useEffect(() => {
    if (productFilter && !productOptions.some(([sku]) => sku === productFilter)) setProductFilter("");
    if (categoryFilter && !categoryOptions.includes(categoryFilter)) setCategoryFilter("");
    if (scopeFilter && !scopeOptions.includes(scopeFilter)) setScopeFilter("");
  }, [categoryFilter, categoryOptions, productFilter, productOptions, scopeFilter, scopeOptions]);
  const visibleRows = useMemo(() => {
    const search = query.trim().toLowerCase();
    return damagedRows.filter((row) => {
      const date = String(row.createdAt || "").slice(0, 10);
      return (!search || [row.productName, row.sku, row.category, damageVariantLabel(row.stockScope), row.reason].some((value) => String(value || "").toLowerCase().includes(search)))
        && (!productFilter || row.sku === productFilter)
        && (!categoryFilter || row.category === categoryFilter)
        && (!scopeFilter || row.stockScope === scopeFilter)
        && (!fromDate || date >= fromDate)
        && (!toDate || date <= toDate);
    });
  }, [categoryFilter, damagedRows, fromDate, productFilter, query, scopeFilter, toDate]);
  const filtersActive = Boolean(query || productFilter || categoryFilter || scopeFilter || fromDate || toDate);
  const visibleUnits = visibleRows.reduce((sum, row) => sum + row.quantity, 0);
  const totalUnits = damagedRows.reduce((sum, row) => sum + row.quantity, 0);
  const totalCost = damagedRows.reduce((sum, row) => sum + row.costValue, 0);
  const totalRetail = damagedRows.reduce((sum, row) => sum + row.retailValue, 0);
  const pickerProducts = products
    .filter((product) => `${product.name} ${product.sku}`.toLowerCase().includes(damagePickerQuery.trim().toLowerCase()))
    .sort((left, right) => left.name.localeCompare(right.name));
  const restoreDamage = async (record: ProductDamageRecord) => {
    if (restoringId) return;
    const product = products.find((item) => item.sku === record.sku);
    if (!product) {
      onNotify("This damaged product is no longer in the catalog");
      return;
    }
    setRestoringId(record.id);
    try {
      const quantity = Math.max(0, Math.floor(Number(record.quantity) || 0));
      if (quantity < 1) {
        onNotify("Damaged quantity is not valid");
        return;
      }
      const scope = String(record.stockScope || "Product stock").trim().toLowerCase();
      const variants = (product.variants || []).map((variant) => ({ ...variant }));
      const sizeStock = { ...(product.sizeStock || {}) };
      let restoredToScopedStock = false;
      if (variants.length) {
        const variantIndex = variants.findIndex((variant, index) => {
          const label = product.variantType === "size"
            ? variant.size || variant.name || `Size ${index + 1}`
            : variant.name || `Option ${index + 1}`;
          return label.trim().toLowerCase() === scope || `size ${label}`.trim().toLowerCase() === scope;
        });
        if (variantIndex >= 0) {
          const variant = variants[variantIndex];
          const label = product.variantType === "size" ? variant.size || variant.name || "" : "";
          variant.stock = Math.max(0, Number(variant.stock) || 0) + quantity;
          if (label) sizeStock[label] = Math.max(0, Number(sizeStock[label]) || 0) + quantity;
          restoredToScopedStock = true;
        }
      }
      if (!restoredToScopedStock && product.variantType === "size" && product.sizes?.length) {
        const size = product.sizes.find((item) => item.trim().toLowerCase() === scope || `size ${item}`.trim().toLowerCase() === scope);
        if (size) {
          sizeStock[size] = Math.max(0, Number(sizeStock[size]) || 0) + quantity;
          restoredToScopedStock = true;
        }
      }
      const liveStock = restoredToScopedStock
        ? variants.length
          ? variants.reduce((total, variant) => total + Math.max(0, Number(variant.stock) || 0), 0)
          : (product.sizes || []).reduce((total, size) => total + Math.max(0, Number(sizeStock[size]) || 0), 0)
        : Math.max(0, Number(product.stock) || 0) + quantity;
      const updated: AdminProduct = {
        ...product,
        stock: liveStock,
        sizeStock,
        variants,
        status: liveStock > 0 ? "Published" : product.status,
      };
      const nextProducts = products.map((item) => item.sku === product.sku ? updated : item);
      const remainingForProduct = (productDamages[record.sku] || []).filter((item) => item.id !== record.id);
      const nextDamages: ProductDamageMap = { ...productDamages };
      if (remainingForProduct.length) nextDamages[record.sku] = remainingForProduct;
      else delete nextDamages[record.sku];
      let remoteProductError: Error | null = null;
      let settingErrors: Array<Error | null | void> = [];
      try {
        remoteProductError = await saveCatalogProduct(toCatalogProduct(updated));
        settingErrors = await Promise.all([
          saveProductSizes(nextProducts),
          saveProductSizeStock(nextProducts),
          saveProductVariants(nextProducts),
          saveProductVariantTypes(nextProducts),
          saveStoreSetting("productDamages", JSON.stringify(nextDamages)),
        ]);
      } catch (error) {
        settingErrors = [error instanceof Error ? error : new Error(String(error))];
      }
      setProducts(nextProducts);
      setProductDamages(nextDamages);
      persistCatalog(nextProducts);
      persistProductDamages(nextDamages);
      const remoteError = remoteProductError || settingErrors.find((error): error is Error => error instanceof Error);
      onNotify(remoteError ? "Damage removed locally; Supabase needs its tables" : `${quantity} unit${quantity === 1 ? "" : "s"} restored to ${product.name}`);
    } finally {
      setRestoringId("");
    }
  };

  return (
    <section className="panel module-workspace damaged-products-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">INVENTORY</p>
          <h2>Damaged products</h2>
          <p>Review damage history and record new stock damage here.</p>
        </div>
        <div className="module-actions">
          <button className="module-secondary" type="button" onClick={() => { setDamagePickerQuery(""); setDamagePickerOpen(true); }}>Record damage ↗</button>
        </div>
      </div>
      <div className="report-kpi-grid">
        <div className="report-kpi"><small>Damage records</small><strong>{damagedRows.length}</strong><span>All time</span></div>
        <div className="report-kpi"><small>Damaged units</small><strong>{totalUnits}</strong><span>Removed from stock</span></div>
        <div className="report-kpi"><small>Estimated cost</small><strong>{formatAdminCurrency(totalCost)}</strong><span>Based on product cost</span></div>
        <div className="report-kpi"><small>Retail value</small><strong>{formatAdminCurrency(totalRetail)}</strong><span>Based on selling price</span></div>
      </div>
      <section className="report-detail-panel">
        <div className="report-detail-head">
          <div><p className="eyebrow">DAMAGE HISTORY</p><h3>Recorded damaged stock</h3><span>{visibleRows.length} visible record{visibleRows.length === 1 ? "" : "s"} · {visibleUnits} visible unit{visibleUnits === 1 ? "" : "s"}</span></div>
        </div>
        <div className="damage-history-filters" role="group" aria-label="Filter damage history">
          <label>Search<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Product, SKU, reason" /></label>
          <label>Product<select value={productFilter} onChange={(event) => setProductFilter(event.target.value)}><option value="">All products</option>{productOptions.map(([sku, name]) => <option key={sku} value={sku}>{name} · {sku}</option>)}</select></label>
          <label>Category<select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="">All categories</option>{categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
          <label>Variant<select value={scopeFilter} onChange={(event) => setScopeFilter(event.target.value)}><option value="">All variants</option>{scopeOptions.map((scope) => <option key={scope} value={scope}>{damageVariantLabel(scope)}</option>)}</select></label>
          <label>From date<input type="date" value={fromDate} max={toDate || undefined} onChange={(event) => setFromDate(event.target.value)} /></label>
          <label>To date<input type="date" value={toDate} min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} /></label>
          {filtersActive && <button type="button" className="module-secondary damage-history-clear" onClick={() => { setQuery(""); setProductFilter(""); setCategoryFilter(""); setScopeFilter(""); setFromDate(""); setToDate(""); }}>Clear filters</button>}
        </div>
        <div className="report-table-wrap">
          <table className="report-detail-table damaged-products-table">
            <thead><tr><th>Date</th><th>Product</th><th>SKU</th><th>Category</th><th>Quantity</th><th>Variant</th><th>Reason</th><th>Current stock</th><th>Cost value</th><th>Retail value</th><th>Action</th></tr></thead>
            <tbody>{visibleRows.length ? visibleRows.map((row) => <tr key={row.id}><td>{row.createdAt.slice(0, 10)}</td><td>{row.productName}</td><td>{row.sku}</td><td>{row.category}</td><td>{row.quantity}</td><td>{damageVariantLabel(row.stockScope)}</td><td>{row.reason}</td><td>{row.currentStock ?? "Product deleted"}</td><td>{formatAdminCurrency(row.costValue)}</td><td>{formatAdminCurrency(row.retailValue)}</td><td><button className="module-secondary damage-restore-button" disabled={restoringId === row.id || row.currentStock === null} onClick={() => void restoreDamage(row)}>{restoringId === row.id ? "Restoring…" : "Remove from damage"}</button></td></tr>) : <tr><td colSpan={11}>{damagedRows.length ? "No damage records match these filters." : "No damaged stock has been recorded yet."}</td></tr>}</tbody>
          </table>
        </div>
      </section>
      {damagePickerOpen && (
        <div className="product-modal-backdrop" onClick={() => setDamagePickerOpen(false)}>
          <div className="product-modal-card damage-picker-modal" role="dialog" aria-modal="true" aria-labelledby="damage-picker-title" onClick={(event) => event.stopPropagation()}>
            <button className="product-modal-close" type="button" aria-label="Close product picker" onClick={() => setDamagePickerOpen(false)}><X size={18} aria-hidden="true" /></button>
            <p className="eyebrow">RECORD DAMAGE</p>
            <h3 id="damage-picker-title">Choose a product</h3>
            <p className="field-help">Select the product with damaged stock. You can enter the quantity and reason next.</p>
            <label className="damage-picker-search">Search products<input autoFocus value={damagePickerQuery} onChange={(event) => setDamagePickerQuery(event.target.value)} placeholder="Product name or SKU" /></label>
            <div className="damage-picker-products">
              {pickerProducts.length ? pickerProducts.map((product) => {
                const stock = getReportStockSummary(product).stock;
                return <button type="button" key={product.sku} disabled={stock < 1} onClick={() => { setDamagePickerOpen(false); onRecordDamage?.(product.sku); }}><span><strong>{product.name}</strong><small>{product.sku}</small></span><em>{stock} in stock</em></button>;
              }) : <p>No products match this search.</p>}
            </div>
          </div>
        </div>
      )}
      <ProductLibraryWorkspace onNotify={onNotify} damageOnly damageProductSku={damageProductSku} onDamageRequestHandled={onDamageRequestHandled} />
    </section>
  );
}

type SettingsSection = "Store profile" | "Shipping rules" | "Payment methods" | "Printer" | "Bill design" | "Admin roles";

function SettingsWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [selectedSection, setSelectedSection] = useState<SettingsSection | null>(null);
  const [profile, setProfile] = useState({
    storeName: "Fanzzy",
    email: "hello@fanzzy.in",
    whatsapp: "+91 98765 43210",
    address: "India",
  });
  const [shipping, setShipping] = useState({
    freeAbove: "999",
    processing: "1–2 business days",
    returns: "7 days",
  });
  const [payments, setPayments] = useState<PaymentSettings>(defaultPaymentSettings);
  const [billDesign, setBillDesign] = useState<BillDesignSettings>(defaultBillDesignSettings);
  const [roles, setRoles] = useState<AdminRole[]>(defaultAdminRoles);

  useEffect(() => {
    let active = true;
    const loadSettings = async () => {
      await prepareBrowserStorage();
      if (!active) return;
      const read = <T,>(key: string, fallback: T): T => {
        try { return JSON.parse(browserLocalStorage.getItem(key) || "null") as T || fallback; }
        catch { return fallback; }
      };
      setProfile(read("fanzzy-store-profile", profile));
      setShipping(read("fanzzy-shipping-rules", shipping));
      setPayments(parsePaymentSettings(read("fanzzy-payment-methods", defaultPaymentSettings)));
      setBillDesign(read("fanzzy-bill-design", defaultBillDesignSettings));
      setRoles(defaultAdminRoles);
      browserLocalStorage.setItem("fanzzy-admin-roles", JSON.stringify(defaultAdminRoles));
      const [design, methods] = await Promise.all([fetchStoreSetting("billDesign"), fetchStoreSetting("paymentMethods")]);
      if (!active) return;
      if (!design.error && design.value) {
        try {
          const normalized = { ...defaultBillDesignSettings, ...JSON.parse(design.value) };
          setBillDesign(normalized);
          browserLocalStorage.setItem("fanzzy-bill-design", JSON.stringify(normalized));
        } catch { /* Preserve the local design when the remote value is malformed. */ }
      }
      if (!methods.error && methods.value) {
        try {
          const normalized = parsePaymentSettings(JSON.parse(methods.value));
          setPayments(normalized);
          browserLocalStorage.setItem("fanzzy-payment-methods", JSON.stringify(normalized));
        } catch { /* Preserve the local payment settings when malformed. */ }
      }
    };
    void loadSettings().catch(() => undefined);
    return () => { active = false; };
    // The initial values supply fallbacks while durable storage hydrates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSettings = async () => {
    const nextProfile = {
      storeName: profile.storeName.trim(),
      email: profile.email.trim(),
      whatsapp: sanitizePhoneInput(profile.whatsapp),
      address: profile.address.trim(),
    };
    if (!nextProfile.storeName) {
      onNotify("Store name is required");
      return false;
    }
    if (!/^\S+@\S+\.\S+$/.test(nextProfile.email)) {
      onNotify("Enter a valid support email address");
      return false;
    }
    if (!isValidPhoneNumber(nextProfile.whatsapp)) {
      onNotify("Enter a valid WhatsApp number with 7 to 15 digits");
      return false;
    }
    if (!nextProfile.address) {
      onNotify("Business address is required");
      return false;
    }
    // Confirm server-backed settings before reporting success or caching them.
    try {
      const results = await Promise.all([
        saveStoreSetting("paymentMethods", JSON.stringify(payments)),
        saveStoreSetting("billDesign", JSON.stringify(billDesign)),
      ]);
      if (results.some(Boolean)) throw new Error("Store settings could not be saved. Please try again.");
    } catch {
      onNotify("Store settings could not be saved. Please try again.");
      return false;
    }
    await prepareBrowserStorage();
    setProfile(nextProfile);
    browserLocalStorage.setItem("fanzzy-store-profile", JSON.stringify(nextProfile));
    browserLocalStorage.setItem("fanzzy-shipping-rules", JSON.stringify(shipping));
    browserLocalStorage.setItem("fanzzy-payment-methods", JSON.stringify(payments));
    browserLocalStorage.setItem("fanzzy-bill-design", JSON.stringify(billDesign));
    browserLocalStorage.setItem("fanzzy-admin-roles", JSON.stringify(roles));
    const durable = await flushBrowserStorage();
    window.dispatchEvent(new Event("fanzzy-payment-methods-updated"));
    window.dispatchEvent(new Event("fanzzy-store-settings-updated"));
    onNotify(durable ? "Store settings saved" : "Server settings saved. Store profile and shipping rules are available only for this visit on this device.");
    return true;
  };

  const statusFor = (section: SettingsSection) => {
    if (section === "Store profile") return profile.storeName ? "Configured" : "Needs details";
    if (section === "Shipping rules") return `${Object.values(shipping).filter(Boolean).length} active`;
    if (section === "Payment methods") return `${payments.online || payments.cod ? `${payments.provider} · ${payments.cod ? `COD ₹${payments.codCharge}` : "online only"}` : "No methods active"}`;
    if (section === "Printer") return "Select when printing";
    if (section === "Bill design") return billDesign.logoText ? `${billDesign.logoText} ready` : "Needs design";
    return "1 full access role";
  };

  return (
    <section className="panel module-workspace settings-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">SYSTEM</p>
          <h2>Store settings</h2>
          <p>Configure store details, shipping, payments, theme, and team access.</p>
        </div>
        <div className="module-actions">
          <button className="module-secondary" onClick={() => setSelectedSection("Admin roles")}>View permissions ↗</button>
          <button className="module-primary" onClick={saveSettings}>+ Save settings</button>
        </div>
      </div>
      <div className="module-summary"><span><i className="status-light" />Live workspace</span><span>4 active records</span></div>
      <div className="settings-list">
        {(["Store profile", "Shipping rules", "Payment methods", "Printer", "Bill design", "Admin roles"] as SettingsSection[]).map((section, index) => (
          <button key={section} onClick={() => setSelectedSection(section)}>
            <span className="module-row-number">0{index + 1}</span>
            <strong>{section}</strong>
            <small>{statusFor(section)}</small>
            <b>↗</b>
          </button>
        ))}
      </div>

      {selectedSection && <div className="product-modal-backdrop" onClick={() => setSelectedSection(null)}>
        <div className="product-modal-card settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title" onClick={(event) => event.stopPropagation()}>
          <button className="product-modal-close" aria-label="Close settings" onClick={() => setSelectedSection(null)}>×</button>
          <p className="eyebrow">STORE SETTINGS</p>
          <h3 id="settings-modal-title">{selectedSection}</h3>
          <p className="settings-modal-copy">Update this section and save once to keep the storefront and your team workspace in sync.</p>

          {selectedSection === "Store profile" && <div className="settings-form-grid">
            <label>Store name<input value={profile.storeName} onChange={(event) => setProfile((current) => ({ ...current, storeName: event.target.value }))} /></label>
            <label>Support email<input type="email" value={profile.email} onChange={(event) => setProfile((current) => ({ ...current, email: event.target.value }))} /></label>
            <label>WhatsApp number<input type="tel" inputMode="tel" autoComplete="tel" aria-invalid={profile.whatsapp.length > 0 && !isValidPhoneNumber(profile.whatsapp)} value={profile.whatsapp} onChange={(event) => setProfile((current) => ({ ...current, whatsapp: sanitizePhoneInput(event.target.value) }))} /><small className="field-help">Use 7 to 15 digits; country code and separators are allowed.</small></label>
            <label className="settings-wide">Business address<textarea value={profile.address} onChange={(event) => setProfile((current) => ({ ...current, address: event.target.value }))} rows={3} /></label>
          </div>}

          {selectedSection === "Shipping rules" && <div className="settings-form-grid">
            <label>Free shipping above (₹)<input inputMode="numeric" value={shipping.freeAbove} onChange={(event) => setShipping((current) => ({ ...current, freeAbove: event.target.value }))} /></label>
            <label>Processing time<input value={shipping.processing} onChange={(event) => setShipping((current) => ({ ...current, processing: event.target.value }))} /></label>
            <label>Returns window<input value={shipping.returns} onChange={(event) => setShipping((current) => ({ ...current, returns: event.target.value }))} /></label>
            <p className="settings-help">Use Delivery charge in the sidebar to turn on a paid delivery fee and set its amount.</p>
          </div>}

          {selectedSection === "Payment methods" && <div className="settings-payment-form">
            <label className="settings-check"><input type="checkbox" checked={payments.online} onChange={(event) => setPayments((current) => ({ ...current, online: event.target.checked }))} /><span>Online payments</span><small>Accept payments through your configured gateway.</small></label>
            <label className="settings-check"><input type="checkbox" checked={payments.cod} onChange={(event) => setPayments((current) => ({ ...current, cod: event.target.checked }))} /><span>Cash on delivery</span><small>Let customers choose COD at checkout.</small></label>
            <label>Payment provider<input value={payments.provider} onChange={(event) => setPayments((current) => ({ ...current, provider: event.target.value }))} /></label>
            <label>COD charge (₹)<input type="number" min="0" value={payments.codCharge} onChange={(event) => setPayments((current) => ({ ...current, codCharge: Math.max(0, Number(event.target.value) || 0) }))} /><small className="settings-upload-name">Added to the customer total when COD is selected.</small></label>
          </div>}

          {selectedSection === "Printer" && <div className="settings-form-grid">
            <div className="settings-wide settings-browser-print">
              <strong>Printer selection is shown when you print</strong>
              <p className="settings-help">Bills and barcode labels open the browser print window. Choose the printer, copies, layout, page range, and any other options there, then select Print or Cancel.</p>
            </div>
            <p className="settings-help settings-wide">For barcode labels, select the label printer in Destination and use its configured 79.5 mm × 12 mm paper size. This matches the supplied PRN design; no local printer bridge is required.</p>
          </div>}

          {selectedSection === "Bill design" && <div className="settings-form-grid bill-design-settings">
            <label className="settings-wide">Top logo<select value={billDesign.showLogo ? billDesign.logoAsset : "none"} onChange={(event) => setBillDesign((current) => ({ ...current, showLogo: event.target.value !== "none", logoAsset: event.target.value === "custom" ? "custom" : "fanzzy-mark.png" }))}><option value="fanzzy-mark.png">Fanzzy logo mark</option><option value="custom">Uploaded logo</option><option value="none">Text logo only</option></select></label>
            <label className="settings-wide">Upload logo PNG / JPG<input type="file" accept="image/png,image/jpeg" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { const result = typeof reader.result === "string" ? reader.result : ""; if (result) setBillDesign((current) => ({ ...current, showLogo: true, logoAsset: "custom", logoDataUrl: result })); }; reader.readAsDataURL(file); }} /><small className="settings-upload-name">{billDesign.logoDataUrl ? "Uploaded logo ready" : "Choose a logo image for the top of the bill."}</small></label>
            {billDesign.showLogo && <div className="bill-logo-preview settings-wide"><img src={localPreviewImageSource(billDesign.logoDataUrl || "/fanzzy-mark.png")} alt="Bill logo preview" /><span>{billDesign.logoAsset === "custom" && billDesign.logoDataUrl ? "Custom logo" : "Fanzzy logo mark"}</span></div>}
            <label className="settings-wide">Bill QR code<select value={billDesign.showQrCode ? billDesign.qrCodeAsset : "none"} onChange={(event) => setBillDesign((current) => ({ ...current, showQrCode: event.target.value !== "none", qrCodeAsset: event.target.value === "custom" ? "custom" : "vestano-retail-qr-code.png" }))}><option value="vestano-retail-qr-code.png">Vestano QR code</option><option value="custom">Uploaded QR code</option><option value="none">No QR code</option></select></label>
            <label className="settings-wide">Upload QR code PNG / JPG<input type="file" accept="image/png,image/jpeg" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { const result = typeof reader.result === "string" ? reader.result : ""; if (result) setBillDesign((current) => ({ ...current, showQrCode: true, qrCodeAsset: "custom", qrCodeDataUrl: result })); }; reader.readAsDataURL(file); }} /><small className="settings-upload-name">{billDesign.qrCodeDataUrl ? "Uploaded QR code ready" : "Choose a QR image for the bill footer."}</small></label>
            {billDesign.showQrCode && <div className="bill-logo-preview settings-wide"><img src={localPreviewImageSource(billDesign.qrCodeDataUrl || "/vestano-retail-qr-code.png")} alt="Bill QR code preview" /><span>{billDesign.qrCodeAsset === "custom" && billDesign.qrCodeDataUrl ? "Custom QR code" : "Vestano QR code"}</span></div>}
            <label>Logo / brand text<input value={billDesign.logoText} onChange={(event) => setBillDesign((current) => ({ ...current, logoText: event.target.value }))} placeholder="fanZZy" /></label>
            <label>Top tagline<input value={billDesign.tagline} onChange={(event) => setBillDesign((current) => ({ ...current, tagline: event.target.value }))} placeholder="JEWELLERY WITH INTENTION" /></label>
            <label>Separator style<select value={billDesign.separator} onChange={(event) => setBillDesign((current) => ({ ...current, separator: event.target.value as BillDesignSettings["separator"] }))}><option value="dotted">Dotted</option><option value="dashed">Dashed</option></select></label>
            <label>Thank-you text<input value={billDesign.thankYouText} onChange={(event) => setBillDesign((current) => ({ ...current, thankYouText: event.target.value }))} /></label>
            <div className="settings-check-grid settings-wide">
              <label className="settings-check"><input type="checkbox" checked={billDesign.showStatus} onChange={(event) => setBillDesign((current) => ({ ...current, showStatus: event.target.checked }))} /><span>Show order status</span></label>
              <label className="settings-check"><input type="checkbox" checked={billDesign.showPhone} onChange={(event) => setBillDesign((current) => ({ ...current, showPhone: event.target.checked }))} /><span>Show customer phone</span></label>
              <label className="settings-check"><input type="checkbox" checked={billDesign.showAddress} onChange={(event) => setBillDesign((current) => ({ ...current, showAddress: event.target.checked }))} /><span>Show delivery address</span></label>
            </div>
            <p className="settings-help settings-wide">These options change the receipt shown in the browser print dialog. Save changes, then print a new bill.</p>
          </div>}

          {selectedSection === "Admin roles" && <div className="settings-roles-form"><div className="settings-role-list"><div className="settings-role-card"><div className="settings-role-fixed"><div><strong>Vestano</strong><small>Super admin</small></div><span>Full access</span></div><p className="settings-role-access-copy">This is the only admin role. It can access every workspace section and all store settings.</p></div></div></div>}

          <div className="settings-modal-actions"><button className="module-primary" onClick={async () => { if (await saveSettings()) setSelectedSection(null); }}>Save changes</button><button className="module-secondary" onClick={() => setSelectedSection(null)}>Cancel</button></div>
        </div>
      </div>}
    </section>
  );
}

type CollectionStatus = "Live" | "Draft" | "Scheduled";
type CollectionRecord = {
  id: string;
  name: string;
  detail: string;
  status: CollectionStatus;
  /** ISO publish timestamp used when status is Scheduled. */
  scheduledAt?: string;
  /** Optional artwork used for this collection's storefront card. */
  coverImage?: string;
  products: number;
  /** SKU references keep a collection tied to the actual storefront catalogue. */
  productSkus?: string[];
  featured: boolean;
};
type CollectionPickerProduct = CatalogProduct & { sellableStock: number };
const defaultCollections: CollectionRecord[] = [];

const collectionProductSkus = (record: Pick<CollectionRecord, "productSkus">) =>
  Array.from(new Set(
    (Array.isArray(record.productSkus) ? record.productSkus : [])
      .map((sku) => String(sku || "").trim())
      .filter(Boolean),
  ));

const localCollectionScheduleValue = (value?: string) => {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return "";
  const date = new Date(timestamp);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

const collectionScheduleLabel = (value?: string) => {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return "Schedule date missing";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
};

const localCollectionProductOptions = (): CatalogProduct[] => {
  try {
    const stored = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-products")) || "[]") as Array<Partial<CatalogProduct>>;
    if (!Array.isArray(stored)) return [];
    return stored
      .map((product) => ({
        name: String(product.name || "").trim(),
        sku: String(product.sku || "").trim(),
        category: String(product.category || "Uncategorised").trim() || "Uncategorised",
        stock: Math.max(0, Number(product.stock) || 0),
        price: Math.max(0, Number(product.price) || 0),
        status: (product.status === "Draft" ? "Draft" : product.status === "Low stock" ? "Low stock" : "Published") as CatalogProduct["status"],
        image: String(product.image || ""),
        customerVisible: product.customerVisible !== false,
      }))
      .filter((product) => product.name && product.sku && !isDemoProduct(product));
  } catch {
    return [];
  }
};

function CollectionsWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [records, setRecords] =
    useState<CollectionRecord[]>(defaultCollections);
  const [selected, setSelected] = useState<CollectionRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [featuredOpen, setFeaturedOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    detail: "",
    status: "Draft" as CollectionStatus,
    scheduledAt: "",
    coverImage: "",
  });
  const [collectionCoverImageFile, setCollectionCoverImageFile] = useState<File | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<CollectionPickerProduct[]>([]);
  const [productPickerLoading, setProductPickerLoading] = useState(true);
  const [productSearch, setProductSearch] = useState("");
  const [selectedProductSkus, setSelectedProductSkus] = useState<string[]>([]);
  const [productSelectionTouched, setProductSelectionTouched] = useState(false);

  useEffect(() => {
    let active = true;
    const loadCollections = async () => {
      const remote = await fetchStoreSetting("collections");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-collections");
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as CollectionRecord[];
        if (active && Array.isArray(parsed) && parsed.length)
          setRecords(parsed);
      } catch {
        browserLocalStorage.removeItem("fanzzy-collections");
      }
    };
    void loadCollections();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      setProductPickerLoading(true);
      const [remote, variantsRemote, variantTypeRemote, sizesRemote, sizeStockRemote] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productVariants"),
        fetchStoreSetting("productVariantType"),
        fetchStoreSetting("productSizes"),
        fetchStoreSetting("productSizeStock"),
      ]);
      if (!active) return;
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      try {
        const parsed = JSON.parse(variantsRemote.value || "{}") as Record<string, ProductVariant[]>;
        if (parsed && typeof parsed === "object") variantsMap = parsed;
      } catch {
        variantsMap = {};
      }
      try {
        const parsed = JSON.parse(variantTypeRemote.value || "{}") as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          variantTypeMap = Object.fromEntries(
            Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"),
          );
        }
      } catch {
        variantTypeMap = {};
      }
      try {
        const parsed = JSON.parse(sizesRemote.value || "{}") as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          sizesMap = Object.fromEntries(
            Object.entries(parsed).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((size) => typeof size === "string")),
          );
        }
      } catch {
        sizesMap = {};
      }
      try {
        const parsed = JSON.parse(sizeStockRemote.value || "{}") as Record<string, Record<string, number>>;
        if (parsed && typeof parsed === "object") sizeStockMap = parsed;
      } catch {
        sizeStockMap = {};
      }
      const sellableStockFor = (product: CatalogProduct) => {
        const variants = variantsMap[product.sku]?.length ? variantsMap[product.sku] : product.variants || [];
        const configuredSizeStock = sizeStockMap[product.sku] || {};
        const sizes = sizesMap[product.sku]?.length
          ? sizesMap[product.sku]
          : product.sizes?.length
            ? product.sizes
            : Object.keys(configuredSizeStock).length
              ? Object.keys(configuredSizeStock)
              : Array.from(new Set(variants.map((variant) => variant.size).filter((size): size is string => Boolean(size))));
        const sizeStock = Object.keys(configuredSizeStock).length
          ? configuredSizeStock
          : Object.fromEntries(variants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!])) as Record<string, number>;
        const variantType = variantTypeMap[product.sku] || product.variantType || (sizes.length ? "size" : "normal");
        if (variantType === "normal" && variants.length)
          return variants.reduce((total, variant) => total + Math.max(0, Math.floor(Number(variant.stock) || 0)), 0);
        if (variantType === "size" && sizes.length)
          return sizes.reduce((total, size) => total + Math.max(0, Math.floor(Number(sizeStock[size]) || 0)), 0);
        return Math.max(0, Math.floor(Number(product.stock) || 0));
      };
      // A collection is assembled in Admin and may be prepared before each
      // piece is published. Keep every sellable catalog product available;
      // customer visibility remains controlled by the product's own settings.
      const catalog = !remote.error && remote.data !== null
        ? remote.data.filter((product) => !isDemoProduct(product))
        : localCollectionProductOptions();
      const products = catalog.flatMap((product) => {
        const sellableStock = !remote.error && remote.data !== null
          ? sellableStockFor(product)
          : Math.max(0, Math.floor(Number(product.stock) || 0));
        return sellableStock > 0 ? [{ ...product, sellableStock }] : [];
      });
      setCatalogProducts(Array.from(new Map(products.map((product) => [product.sku, product])).values()).sort((left, right) => left.name.localeCompare(right.name)));
      setProductPickerLoading(false);
    };
    void loadProducts();
    window.addEventListener("fanzzy-products-updated", loadProducts);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-products-updated", loadProducts);
    };
  }, []);

  const persist = async (next: CollectionRecord[], message: string) => {
    setRecords(next);
    browserLocalStorage.setItem("fanzzy-collections", JSON.stringify(next));
    window.dispatchEvent(new Event("fanzzy-collections-updated"));
    const remoteError = await saveStoreSetting(
      "collections",
      JSON.stringify(next),
    );
    onNotify(
      remoteError
        ? `${message} locally; Supabase needs setup`
        : `${message} on the storefront`,
    );
  };
  const openNew = () => {
    setSelected(null);
    setEditingId(null);
    setForm({ name: "", detail: "", status: "Draft", scheduledAt: "", coverImage: "" });
    setCollectionCoverImageFile(null);
    setProductSearch("");
    setSelectedProductSkus([]);
    setProductSelectionTouched(false);
    setFormOpen(true);
  };
  const openEdit = (record: CollectionRecord) => {
    setSelected(null);
    setEditingId(record.id);
    setForm({
      name: record.name,
      detail: record.detail,
      status: record.status,
      scheduledAt: localCollectionScheduleValue(record.scheduledAt),
      coverImage: record.coverImage || "",
    });
    setCollectionCoverImageFile(null);
    setProductSearch("");
    setSelectedProductSkus(collectionProductSkus(record));
    setProductSelectionTouched(false);
    setFormOpen(true);
  };
  const toggleProductSelection = (sku: string) => {
    setProductSelectionTouched(true);
    setSelectedProductSkus((current) => current.includes(sku)
      ? current.filter((selectedSku) => selectedSku !== sku)
      : [...current, sku]);
  };
  const chooseCollectionCoverImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setCollectionCoverImageFile(file);
    void makeLocalImage(file)
      .then((coverImage) => setForm((current) => ({ ...current, coverImage })))
      .catch(() => onNotify("Could not read that cover image. Choose a PNG, JPG or WEBP image."));
  };
  const saveRecord = async () => {
    const name = form.name.trim();
    if (!name) return onNotify("Add a collection name before saving");
    const scheduledAt = form.status === "Scheduled" ? new Date(form.scheduledAt) : null;
    if (form.status === "Scheduled" && (!form.scheduledAt || !Number.isFinite(scheduledAt?.getTime())))
      return onNotify("Choose a valid publish date and time for this scheduled collection");
    if (scheduledAt && scheduledAt.getTime() <= Date.now())
      return onNotify("Choose a future publish date and time for this scheduled collection");
    let coverImage = form.coverImage.trim();
    let coverImageSavedLocally = false;
    if (collectionCoverImageFile) {
      try {
        coverImage = await makeLocalImage(collectionCoverImageFile);
      } catch {
        return onNotify("Could not prepare the collection cover image");
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(collectionCoverImageFile, "collections");
        if (upload.url && !upload.error) coverImage = upload.url;
        else coverImageSavedLocally = true;
      }
    }
    const previousRecord = editingId ? records.find((item) => item.id === editingId) : undefined;
    const preserveLegacyCount = Boolean(previousRecord && !Array.isArray(previousRecord.productSkus) && !productSelectionTouched);
    const linkedProductSkus = collectionProductSkus({ productSkus: selectedProductSkus });
    const record: CollectionRecord = {
      id: editingId ?? `collection-${Date.now()}`,
      name,
      detail: form.detail.trim() || "A considered Fanzzy edit.",
      status: form.status,
      ...(scheduledAt ? { scheduledAt: scheduledAt.toISOString() } : {}),
      ...(coverImage ? { coverImage } : {}),
      products: preserveLegacyCount ? previousRecord!.products : linkedProductSkus.length,
      ...(preserveLegacyCount ? {} : { productSkus: linkedProductSkus }),
      featured: previousRecord?.featured === true,
    };
    const next = editingId
      ? records.map((item) => (item.id === editingId ? record : item))
      : [record, ...records];
    await persist(
      next,
      coverImageSavedLocally
        ? editingId ? "Collection updated; cover image saved locally" : "Collection created; cover image saved locally"
        : editingId ? "Collection updated" : "Collection created",
    );
    setFormOpen(false);
    setCollectionCoverImageFile(null);
  };
  const removeRecord = async (record: CollectionRecord) => {
    if (!window.confirm(`Delete ${record.name}?`)) return;
    await persist(
      records.filter((item) => item.id !== record.id),
      `${record.name} deleted`,
    );
    setSelected(null);
  };
  const setFeatured = async (record: CollectionRecord) => {
    await persist(
      records.map((item) => ({ ...item, featured: item.id === record.id })),
      `${record.name} set as featured collection`,
    );
    setFeaturedOpen(false);
  };
  const productBySku = useMemo(
    () => new Map(catalogProducts.map((product) => [product.sku, product])),
    [catalogProducts],
  );
  const filteredCatalogProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    if (!query) return catalogProducts;
    return catalogProducts.filter((product) =>
      `${product.name} ${product.sku} ${product.category}`.toLowerCase().includes(query),
    );
  }, [catalogProducts, productSearch]);
  const selectedCollectionProductSkus = selected ? collectionProductSkus(selected) : [];

  return (
    <section className="panel module-workspace collections-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">MERCHANDISING</p>
          <h2>Collections</h2>
          <p>Shape the edits customers see across the Fanzzy storefront.</p>
        </div>
        <div className="module-actions">
          <button
            className="module-secondary"
            onClick={() => setFeaturedOpen(true)}
          >
            Manage featured ↗
          </button>
          <button className="module-primary" onClick={openNew}>
            + New collection
          </button>
        </div>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{records.length} active records</span>
      </div>
      <div className="module-list">
        {records.map((record, index) => (
          <div className="collection-list-row" key={record.id}>
            <button
              className="collection-list-main"
              onClick={() => setSelected(record)}
            >
              <span className="module-row-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <strong>{record.name}</strong>
              <small>
                {record.featured ? `Featured · ${record.products} products` : `${record.products} products`}
                {record.status === "Scheduled" && ` · ${collectionScheduleLabel(record.scheduledAt)}`}
              </small>
              <b>↗</b>
            </button>
            <div className="product-row-actions">
              <button
                onClick={() => setSelected(record)}
                aria-label={`View ${record.name}`}
                title="View collection"
              >
                <Eye size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                onClick={() => openEdit(record)}
                aria-label={`Edit ${record.name}`}
                title="Edit collection"
              >
                <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                className="delete-action"
                onClick={() => removeRecord(record)}
                aria-label={`Delete ${record.name}`}
                title="Delete collection"
              >
                <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {selected && (
        <div
          className="product-modal-backdrop"
          onClick={() => setSelected(null)}
        >
          <div
            className="product-detail-card collection-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="collection-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close collection details"
              onClick={() => setSelected(null)}
            >
              ×
            </button>
            <div className="product-detail-copy">
              <p className="eyebrow">COLLECTION DETAILS</p>
              <h3 id="collection-detail-title">{selected.name}</h3>
              <p className="product-detail-meta">{selected.detail}</p>
              <div className="product-detail-stats">
                <span>
                  <small>Status</small>
                  <strong>{selected.status}</strong>
                </span>
                {selected.status === "Scheduled" && <span>
                  <small>Publishes</small>
                  <strong>{collectionScheduleLabel(selected.scheduledAt)}</strong>
                </span>}
                <span>
                  <small>Products</small>
                  <strong>{selected.products}</strong>
                </span>
                <span>
                  <small>Featured</small>
                  <strong>{selected.featured ? "Yes" : "No"}</strong>
                </span>
              </div>
              {Array.isArray(selected.productSkus) && (
                <div className="collection-included-products">
                  <p className="eyebrow">INCLUDED PRODUCTS</p>
                  {selectedCollectionProductSkus.length ? (
                    <div>
                      {selectedCollectionProductSkus.map((sku) => {
                        const product = productBySku.get(sku);
                        return (
                          <span key={sku}>
                            <strong>{product?.name || "Product unavailable"}</strong>
                            <small>{product ? `${product.category} · SKU ${sku}` : `SKU ${sku}`}</small>
                          </span>
                        );
                      })}
                    </div>
                  ) : <p className="collection-products-empty">No products have been selected for this collection.</p>}
                </div>
              )}
              <div className="product-detail-actions">
                <button
                  className="module-primary"
                  onClick={() => openEdit(selected)}
                >
                  Edit collection
                </button>
                <button
                  className="module-secondary"
                  onClick={() => setFeatured(selected)}
                >
                  {selected.featured ? "Featured" : "Set as featured"}
                </button>
                <button
                  className="delete-action"
                  onClick={() => removeRecord(selected)}
                >
                  Delete
                </button>
                <button
                  className="module-secondary"
                  onClick={() => setSelected(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {featuredOpen && (
        <div
          className="product-modal-backdrop"
          onClick={() => setFeaturedOpen(false)}
        >
          <div
            className="product-form-card product-modal-card collection-featured-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="featured-collection-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close featured collection manager"
              onClick={() => setFeaturedOpen(false)}
            >
              ×
            </button>
            <p className="eyebrow">FEATURED COLLECTION</p>
            <h3 id="featured-collection-title">
              Choose the storefront feature
            </h3>
            <div className="featured-collection-list">
              {records.map((record) => (
                <button
                  key={record.id}
                  className={record.featured ? "active" : ""}
                  onClick={() => setFeatured(record)}
                >
                  <span>
                    <strong>{record.name}</strong>
                    <small>
                      {record.products} products · {record.status}
                    </small>
                  </span>
                  <b>{record.featured ? "✓" : "→"}</b>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {formOpen && (
        <div
          className="product-modal-backdrop"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="product-form-card product-modal-card collection-form-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="collection-form-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close collection form"
              onClick={() => setFormOpen(false)}
            >
              ×
            </button>
            <p className="eyebrow">
              {editingId ? "EDIT COLLECTION" : "NEW COLLECTION"}
            </p>
            <h3 id="collection-form-title">
              {editingId ? "Edit collection" : "Create a collection"}
            </h3>
            <div className="product-form-grid">
              <label>
                Name
                <input
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="e.g. Festive edit"
                />
              </label>
              <label>
                Status
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      status: event.target.value as CollectionStatus,
                    }))
                  }
                >
                  <option>Live</option>
                  <option>Scheduled</option>
                  <option>Draft</option>
                </select>
              </label>
              {form.status === "Scheduled" && <label className="collection-schedule-field">
                Publish date and time
                <input
                  type="datetime-local"
                  min={localCollectionScheduleValue(new Date().toISOString())}
                  value={form.scheduledAt}
                  onChange={(event) => setForm((current) => ({ ...current, scheduledAt: event.target.value }))}
                />
                <small>Customers will see this collection at the selected local date and time.</small>
              </label>}
              <label className="marketing-form-wide">
                Description
                <input
                  value={form.detail}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      detail: event.target.value,
                    }))
                  }
                  placeholder="What makes this edit special?"
                />
              </label>
              <div className="product-image-upload collection-cover-upload marketing-form-wide">
                {form.coverImage ? (
                  <img src={localPreviewImageSource(form.coverImage)} alt="Collection cover preview" />
                ) : (
                  <span className="collection-cover-placeholder" aria-hidden="true">Cover</span>
                )}
                <label>
                  <strong>Collection cover image</strong>
                  <small>Used on the storefront collection card. JPG, PNG or WEBP.</small>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={chooseCollectionCoverImage}
                  />
                </label>
                {form.coverImage && <button
                  type="button"
                  className="collection-cover-remove"
                  onClick={() => {
                    setForm((current) => ({ ...current, coverImage: "" }));
                    setCollectionCoverImageFile(null);
                  }}
                >
                  Remove cover
                </button>}
              </div>
              <div className="collection-product-picker marketing-form-wide">
                <div className="collection-product-picker-head">
                  <div>
                    <strong>Products</strong>
                    <small>{selectedProductSkus.length} selected · Only products with sellable stock are listed. Draft or hidden products will appear to customers only after they are published and visible.</small>
                  </div>
                  <span>{selectedProductSkus.length}</span>
                </div>
                <input
                  type="search"
                  value={productSearch}
                  onChange={(event) => setProductSearch(event.target.value)}
                  placeholder="Search by product name, SKU, or category"
                  aria-label="Search collection products"
                />
                <div className="collection-product-options" aria-label="Collection product picker">
                  {productPickerLoading ? <p>Loading products…</p> : filteredCatalogProducts.length ? filteredCatalogProducts.map((product) => {
                    const checked = selectedProductSkus.includes(product.sku);
                    return (
                      <label className={checked ? "selected" : ""} key={product.sku}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProductSelection(product.sku)}
                        />
                        <span>
                          <strong>{product.name}</strong>
                          <small>{product.category} · SKU {product.sku} · {formatAdminCurrency(product.price)} · Stock: {product.sellableStock}</small>
                          {(product.status === "Draft" || product.customerVisible === false) && <small>{product.status === "Draft" ? "Draft — not yet visible to customers" : "Hidden from customers"}</small>}
                        </span>
                      </label>
                    );
                  }) : <p>{catalogProducts.length ? "No products match that search." : "No catalog products are available to add."}</p>}
                </div>
              </div>
            </div>
            <div className="product-detail-actions">
              <button className="module-primary" onClick={saveRecord}>
                Save collection
              </button>
              <button
                className="module-secondary"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

type CustomerRecord = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  orders: number;
  totalSpent: string;
  lastOrder: string;
  joined: string;
};
const defaultCustomers: CustomerRecord[] = [];

const customerIdentity = (customer: Pick<CustomerRecord, "name" | "phone" | "email">) =>
  safeOrderString(customer.phone).replace(/\D/g, "") || safeOrderString(customer.email).trim().toLowerCase() || safeOrderString(customer.name).trim().toLowerCase();

const normalizeCustomerRecord = (value: unknown, index: number): CustomerRecord | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const name = safeOrderString(source.name, "Guest customer").trim() || "Guest customer";
  const phone = safeOrderString(source.phone, "Not provided").trim() || "Not provided";
  const email = safeOrderString(source.email, "Not provided").trim() || "Not provided";
  const address = safeOrderString(source.address, "Not provided").trim() || "Not provided";
  const orders = Math.max(0, Math.trunc(safeOrderNumber(source.orders)));
  const totalSpent = typeof source.totalSpent === "string"
    ? source.totalSpent
    : formatAdminCurrency(safeOrderNumber(source.totalSpent));
  return {
    id: safeOrderString(source.id, `customer-saved-${index}`) || `customer-saved-${index}`,
    name,
    phone,
    email,
    address,
    orders,
    totalSpent,
    lastOrder: safeOrderString(source.lastOrder, "Unknown") || "Unknown",
    joined: safeOrderString(source.joined, "Unknown") || "Unknown",
  };
};

const customersFromOrders = (orders: OrderRecord[]): CustomerRecord[] => {
  const grouped = new Map<string, CustomerRecord & { lastOrderValue: number; joinedValue: number }>();
  orders
    .map(normalizeOrderRecordForDisplay)
    .filter((order): order is OrderRecord => Boolean(order))
    .filter(hasConfirmedPayment)
    .forEach((order) => {
    const name = safeOrderString(order.customerName, "Guest customer").trim() || "Guest customer";
    const phone = safeOrderString(order.userPhone || order.phone).trim();
    const email = safeOrderString(order.userEmail || order.email).trim();
    const identity = customerIdentity({ name, phone, email });
    if (!identity) return;
    const orderValue = Number.isFinite(new Date(order.createdAt || order.date).getTime())
      ? new Date(order.createdAt || order.date).getTime()
      : 0;
    const current = grouped.get(identity);
    if (current) {
      current.orders += 1;
      current.totalSpent = formatAdminCurrency(parseMoney(current.totalSpent) + parseMoney(order.total));
      if (orderValue >= current.lastOrderValue) {
        current.lastOrder = order.date || order.createdAt || current.lastOrder;
        current.lastOrderValue = orderValue;
      }
      if (orderValue > 0 && orderValue < current.joinedValue) {
        current.joined = order.date || order.createdAt || current.joined;
        current.joinedValue = orderValue;
      }
      if (current.email === "Not provided" && email) current.email = email;
      if (current.phone === "Not provided" && phone) current.phone = phone;
      if (current.address === "Not provided" && safeOrderString(order.address).trim()) current.address = safeOrderString(order.address).trim();
      return;
    }
    grouped.set(identity, {
      id: `customer-order-${identity}`,
      name,
      phone: phone || "Not provided",
      email: email || "Not provided",
      address: safeOrderString(order.address).trim() || "Not provided",
      orders: 1,
      totalSpent: formatAdminCurrency(parseMoney(order.total)),
      lastOrder: order.date || order.createdAt || "Unknown",
      joined: order.date || order.createdAt || "Unknown",
      lastOrderValue: orderValue,
      joinedValue: orderValue,
    });
  });
  return Array.from(grouped.values())
    .sort((left, right) => right.lastOrderValue - left.lastOrderValue)
    .map(({ lastOrderValue: _lastOrderValue, joinedValue: _joinedValue, ...customer }) => customer);
};

class CustomersWorkspaceBoundary extends Component<
  { onNotify: (message: string) => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Customers workspace failed to render", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <section className="panel module-workspace customers-workspace">
          <div className="module-workspace-head">
            <div>
              <p className="eyebrow">RELATIONSHIPS</p>
              <h2>Customers</h2>
              <p>The customer list could not be displayed because a saved record is invalid.</p>
            </div>
            <button className="module-primary" onClick={() => this.setState({ hasError: false })}>
              Retry customer list
            </button>
          </div>
        </section>
      );
    }
    return <CustomersWorkspace onNotify={this.props.onNotify} />;
  }
}

function CustomersWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [customers, setCustomers] =
    useState<CustomerRecord[]>(defaultCustomers);
  const [selected, setSelected] = useState<CustomerRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    address: "",
  });

  useEffect(() => {
    let active = true;
    const loadCustomers = async () => {
      const [remote, ordersRemote] = await Promise.all([
        fetchStoreSetting("customers"),
        fetchStoreOrders<OrderRecord>(),
      ]);
      const stored = remote.value || browserLocalStorage.getItem(dataCacheKey("fanzzy-customers"));
      let savedCustomers: CustomerRecord[] = [];
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as unknown;
          if (Array.isArray(parsed)) {
            savedCustomers = parsed
              .map(normalizeCustomerRecord)
              .filter((customer): customer is CustomerRecord => Boolean(customer));
          }
        } catch {
          browserLocalStorage.removeItem(dataCacheKey("fanzzy-customers"));
        }
      }
      const localOrders: OrderRecord[] = (() => {
        try {
          const parsed = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]") as OrderRecord[];
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })();
      const orders = new Map<string, OrderRecord>();
      authoritativeRecords(ordersRemote, localOrders).forEach((order) => {
        const normalized = normalizeOrderRecordForDisplay(order);
        if (normalized?.id && !orders.has(normalized.id)) orders.set(normalized.id, normalized);
      });
      const derivedCustomers = customersFromOrders(Array.from(orders.values()));
      const mergedCustomers = [...savedCustomers];
      derivedCustomers.forEach((customer) => {
        const matchIndex = mergedCustomers.findIndex((saved) => customerIdentity(saved) === customerIdentity(customer));
        if (matchIndex === -1) mergedCustomers.push(customer);
        else mergedCustomers[matchIndex] = { ...mergedCustomers[matchIndex], ...customer, id: mergedCustomers[matchIndex].id };
      });
      if (active) setCustomers(mergedCustomers);
    };
    void loadCustomers();
    const syncCustomers = () => void loadCustomers();
    const unsubscribeFromOrders = subscribeToStoreSetting("orders", syncCustomers);
    window.addEventListener("storage", syncCustomers);
    window.addEventListener("fanzzy-orders-updated", syncCustomers);
    window.addEventListener("fanzzy-customers-updated", syncCustomers);
    return () => {
      active = false;
      unsubscribeFromOrders();
      window.removeEventListener("storage", syncCustomers);
      window.removeEventListener("fanzzy-orders-updated", syncCustomers);
      window.removeEventListener("fanzzy-customers-updated", syncCustomers);
    };
  }, []);

  const persist = async (next: CustomerRecord[], message: string) => {
    setCustomers(next);
    browserLocalStorage.setItem(dataCacheKey("fanzzy-customers"), JSON.stringify(next));
    const remoteError = await saveStoreSetting(
      "customers",
      JSON.stringify(next),
    );
    // Other listeners must refresh only after the shared value includes the
    // record. Dispatching before the await made a new customer disappear
    // until another customer was created.
    if (!remoteError) {
      window.dispatchEvent(new Event("fanzzy-customers-updated"));
    }
    onNotify(
      remoteError
        ? `${message} locally; Supabase needs setup`
        : `${message} successfully`,
    );
  };
  const openNew = () => {
    setForm({ name: "", phone: "", email: "", address: "" });
    setFormOpen(true);
  };
  const saveCustomer = async () => {
    if (!form.name.trim()) return onNotify("Customer name is required");
    if (!form.phone.trim()) return onNotify("WhatsApp number is required");
    if (!isValidPhoneNumber(form.phone)) return onNotify("Enter a valid WhatsApp number with 7 to 15 digits");
    const customer: CustomerRecord = {
      id: `customer-${Date.now()}`,
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim() || "Not provided",
      address: form.address.trim() || "Not provided",
      orders: 0,
      totalSpent: "₹0",
      lastOrder: "No orders yet",
      joined: new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date()),
    };
    await persist([customer, ...customers], `${customer.name} added`);
    setFormOpen(false);
  };
  const removeCustomer = async (customer: CustomerRecord) => {
    if (!window.confirm(`Delete ${customer.name}?`)) return;
    await persist(
      customers.filter((item) => item.id !== customer.id),
      `${customer.name} deleted`,
    );
    setSelected(null);
  };
  const exportCustomers = () => {
    const header =
      "Name,WhatsApp,Email,Address,Orders,Total spent,Last order,Joined";
    const rows = customers.map((customer) =>
      [
        customer.name,
        customer.phone,
        customer.email,
        customer.address,
        customer.orders,
        customer.totalSpent,
        customer.lastOrder,
        customer.joined,
      ]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header, ...rows].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "fanzzy-customers.csv";
    link.click();
    URL.revokeObjectURL(url);
    onNotify("Customer list exported");
  };

  return (
    <section className="panel module-workspace customers-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">RELATIONSHIPS</p>
          <h2>Customers</h2>
          <p>Understand your community and support every order with care.</p>
        </div>
        <div className="module-actions">
          <button className="module-secondary" onClick={exportCustomers}>
            Export list ↗
          </button>
          <button className="module-primary" onClick={openNew}>
            + Add customer
          </button>
        </div>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{customers.length} active records</span>
      </div>
      <div className="module-list">
        {customers.map((customer, index) => (
          <div className="customer-list-row" key={customer.id}>
            <button
              className="customer-list-main"
              onClick={() => setSelected(customer)}
            >
              <span className="module-row-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <strong>{customer.name}</strong>
              <small>
                {customer.orders} orders · {customer.totalSpent}
              </small>
              <b>↗</b>
            </button>
            <div className="product-row-actions">
              <button
                onClick={() => setSelected(customer)}
                aria-label={`View ${customer.name}`}
                title="View customer"
              >
                <Eye size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                className="delete-action"
                onClick={() => removeCustomer(customer)}
                aria-label={`Delete ${customer.name}`}
                title="Delete customer"
              >
                <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {selected && (
        <div
          className="product-modal-backdrop"
          onClick={() => setSelected(null)}
        >
          <div
            className="product-detail-card customer-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close customer details"
              onClick={() => setSelected(null)}
            >
              ×
            </button>
            <div className="product-detail-copy">
              <p className="eyebrow">CUSTOMER PROFILE</p>
              <h3 id="customer-detail-title">{selected.name}</h3>
              <p className="product-detail-meta">
                Customer since {selected.joined}
              </p>
              <div className="customer-detail-grid">
                <div>
                  <small>WhatsApp</small>
                  <strong>{selected.phone}</strong>
                </div>
                <div>
                  <small>Email</small>
                  <strong>{selected.email}</strong>
                </div>
                <div>
                  <small>Address</small>
                  <strong>{selected.address}</strong>
                </div>
                <div>
                  <small>Orders</small>
                  <strong>{selected.orders}</strong>
                </div>
                <div>
                  <small>Total spent</small>
                  <strong>{selected.totalSpent}</strong>
                </div>
                <div>
                  <small>Last order</small>
                  <strong>{selected.lastOrder}</strong>
                </div>
              </div>
              <div className="product-detail-actions">
                <a
                  className="whatsapp-action"
                  href={`https://wa.me/${selected.phone.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  WhatsApp ↗
                </a>
                <button
                  className="delete-action"
                  onClick={() => removeCustomer(selected)}
                >
                  Delete
                </button>
                <button
                  className="module-secondary"
                  onClick={() => setSelected(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {formOpen && (
        <div
          className="product-modal-backdrop"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="product-form-card product-modal-card customer-form-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-form-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close customer form"
              onClick={() => setFormOpen(false)}
            >
              ×
            </button>
            <p className="eyebrow">NEW CUSTOMER</p>
            <h3 id="customer-form-title">Add a customer</h3>
            <div className="product-form-grid">
              <label>
                Name
                <input
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="Full name"
                />
              </label>
              <label>
                WhatsApp number
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-invalid={form.phone.length > 0 && !isValidPhoneNumber(form.phone)}
                  value={form.phone}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      phone: sanitizePhoneInput(event.target.value),
                    }))
                  }
                  placeholder="+91 98765 43210"
                />
              </label>
              <label>
                Email
                <input
                  type="email"
                  value={form.email}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      email: event.target.value,
                    }))
                  }
                  placeholder="you@example.com"
                />
              </label>
              <label>
                Address
                <input
                  value={form.address}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      address: event.target.value,
                    }))
                  }
                  placeholder="City, state"
                />
              </label>
            </div>
            <div className="product-detail-actions">
              <button className="module-primary" onClick={saveCustomer}>
                Save customer
              </button>
              <button
                className="module-secondary"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function AgentsWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [agents, setAgents] = useState<CatalogAgent[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [couponCodeTouched, setCouponCodeTouched] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", couponCode: "", discountPercent: "10" });

  const normalizeCode = (value: string) => value.trim().replace(/\s+/g, "").toUpperCase();
  const generateAgentCouponCode = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let candidate = "";
    do {
      const bytes = new Uint8Array(6);
      if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
      else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
      const suffix = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
      candidate = `FANZZY-${suffix}`;
    } while (agents.some((agent) => agent.couponCode === candidate));
    return candidate;
  };
  const parseAgents = (value: string | null) => {
    if (!value) return [];
    try {
      const parsed = JSON.parse(value) as Array<Partial<CatalogAgent>>;
      return Array.isArray(parsed)
        ? parsed
            .filter((agent) => agent?.id && agent?.name && agent?.couponCode)
            .map((agent): CatalogAgent => ({
              id: String(agent.id),
              name: String(agent.name).trim(),
              phone: String(agent.phone || "").trim(),
              couponCode: normalizeCode(String(agent.couponCode)),
              discountPercent: Math.min(100, Math.max(1, Number(agent.discountPercent) || 1)),
              status: agent.status === "Paused" ? "Paused" : "Active",
              createdAt: agent.createdAt || undefined,
            }))
        : [];
    } catch {
      return [];
    }
  };

  const loadWorkspace = async () => {
    const [agentsRemote, ordersRemote] = await Promise.all([
      fetchStoreSetting("agents"),
      fetchStoreOrders<OrderRecord>(),
    ]);
    const storedAgents = agentsRemote.value || browserLocalStorage.getItem("fanzzy-agents");
    const nextAgents = parseAgents(storedAgents);
    setAgents(nextAgents);
    if (storedAgents && !agentsRemote.value && nextAgents.length) await saveStoreSetting("agents", JSON.stringify(nextAgents));

    const orderMap = new Map<string, OrderRecord>();
    ordersRemote.data?.forEach((order) => { if (order?.id) orderMap.set(order.id, order); });
    try {
      const storedOrders = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]") as OrderRecord[];
      if ((ordersRemote.error || ordersRemote.data === null) && Array.isArray(storedOrders)) storedOrders.forEach((order) => { if (order?.id && !orderMap.has(order.id)) orderMap.set(order.id, order); });
    } catch {
      // Ignore malformed local order cache.
    }
    setOrders(Array.from(orderMap.values()).filter((order) => !isDemoOrder(order) && hasConfirmedPayment(order)));
  };

  useEffect(() => {
    void loadWorkspace();
    window.addEventListener("storage", loadWorkspace);
    window.addEventListener("fanzzy-agents-updated", loadWorkspace);
    window.addEventListener("fanzzy-orders-updated", loadWorkspace);
    return () => {
      window.removeEventListener("storage", loadWorkspace);
      window.removeEventListener("fanzzy-agents-updated", loadWorkspace);
      window.removeEventListener("fanzzy-orders-updated", loadWorkspace);
    };
  }, []);

  const persist = async (next: CatalogAgent[], message: string) => {
    setAgents(next);
    browserLocalStorage.setItem("fanzzy-agents", JSON.stringify(next));
    const remoteError = await saveStoreSetting("agents", JSON.stringify(next));
    window.dispatchEvent(new Event("fanzzy-agents-updated"));
    onNotify(remoteError ? `${message} locally; Supabase needs setup` : message);
  };

  const openNew = () => {
    setEditingId(null);
    setCouponCodeTouched(false);
    setForm({ name: "", phone: "", couponCode: generateAgentCouponCode(), discountPercent: "10" });
    setFormOpen(true);
  };

  const openEdit = (agent: CatalogAgent) => {
    setEditingId(agent.id);
    setCouponCodeTouched(true);
    setForm({ name: agent.name, phone: agent.phone, couponCode: agent.couponCode, discountPercent: String(agent.discountPercent) });
    setFormOpen(true);
  };

  const saveAgent = async () => {
    const name = form.name.trim();
    const phone = normalizeIndianMobileNumber(form.phone);
    const couponCodeInput = form.couponCode;
    const couponCode = couponCodeInput.trim().toUpperCase();
    const discountPercent = Number(form.discountPercent);
    if (!name) return onNotify("Enter the agent name");
    if (!phone) return onNotify("Enter the phone number");
    if (!isValidIndianMobileNumber(phone)) return onNotify("Enter a valid 10-digit Indian mobile number starting with 6–9");
    if (!couponCode) return onNotify("Enter the coupon code");
    if (/\s/.test(couponCodeInput)) return onNotify("Coupon code cannot contain spaces");
    if (!/^[A-Z0-9_-]{3,32}$/.test(couponCode)) return onNotify("Coupon code must be 3–32 letters or numbers");
    if (!Number.isFinite(discountPercent) || discountPercent < 1 || discountPercent > 100) return onNotify("Discount must be between 1% and 100%");
    if (agents.some((agent) => agent.id !== editingId && agent.couponCode === couponCode)) return onNotify("That coupon code is already assigned to another agent");

    const marketingRemote = await fetchStoreSetting("marketingRecords");
    const marketingRecords = (() => {
      try { return JSON.parse(marketingRemote.value || browserLocalStorage.getItem("fanzzy-marketing-records") || "[]") as MarketingRecord[]; } catch { return []; }
    })();
    if (marketingRecords.some((record) => record.kind === "Coupon" && normalizeCode(record.code || "") === couponCode)) return onNotify("That coupon code is already used by an existing coupon");

    const agent: CatalogAgent = {
      id: editingId || `agent-${Date.now()}`,
      name,
      phone,
      couponCode,
      discountPercent: Math.round(discountPercent * 100) / 100,
      status: editingId ? agents.find((item) => item.id === editingId)?.status || "Active" : "Active",
      createdAt: editingId ? agents.find((item) => item.id === editingId)?.createdAt : new Date().toISOString(),
    };
    const next = editingId ? agents.map((item) => item.id === editingId ? agent : item) : [agent, ...agents];
    await persist(next, editingId ? "Agent updated" : "Agent created");
    setFormOpen(false);
  };

  const removeAgent = async (agent: CatalogAgent) => {
    if (!window.confirm(`Delete ${agent.name} and stop its coupon?`)) return;
    await persist(agents.filter((item) => item.id !== agent.id), `${agent.name} deleted`);
  };

  const toggleAgent = async (agent: CatalogAgent) => {
    const nextStatus = agent.status === "Active" ? "Paused" : "Active";
    await persist(agents.map((item) => item.id === agent.id ? { ...item, status: nextStatus } : item), `${agent.name} ${nextStatus === "Active" ? "activated" : "paused"}`);
  };

  const statsFor = (agent: CatalogAgent) => {
    const agentOrders = orders.filter((order) => normalizeCode(order.coupon || "") === agent.couponCode);
    const customers = new Set(agentOrders.map((order) => (order.phone || order.userPhone || order.email || order.customerName || order.id).trim().toLowerCase()));
    const pieces = agentOrders.reduce((total, order) => total + (order.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0), 0);
    const billAmount = agentOrders.reduce((total, order) => total + parseMoney(order.total), 0);
    const discountAmount = agentOrders.reduce((total, order) => total + (Number(order.couponDiscount) || 0), 0);
    const agentPayoutAmount = Math.round(billAmount * 10) / 100;
    return { orders: agentOrders.length, customers: customers.size, pieces, billAmount, discountAmount, agentPayoutAmount };
  };
  const totalTrackedOrders = agents.reduce((total, agent) => total + statsFor(agent).orders, 0);

  return (
    <section className="panel module-workspace agents-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">PARTNER SALES</p>
          <h2>Agent coupons</h2>
          <p>Create a unique discount code for each agent and see exactly how many customers, orders, and pieces came through that code.</p>
        </div>
        <button className="module-primary" onClick={openNew}>+ Add agent</button>
      </div>
      <div className="module-summary"><span><i className="status-light" />{agents.length} agents</span><span>{totalTrackedOrders} tracked orders</span></div>
      <div className="agent-list">
        <div className="agent-list-heading"><span>AGENT</span><span>COUPON</span><span>DISCOUNT</span><span>TOTAL BILL</span><span>5% AMOUNT</span><span>AGENT PAYABLE · 10%</span><span>CUSTOMERS</span><span>ORDERS</span><span>PIECES</span><span /></div>
        {agents.map((agent) => {
          const stats = statsFor(agent);
          return <div className="agent-list-row" key={agent.id}>
            <button className="agent-list-main" onClick={() => openEdit(agent)}><span className="module-row-number">{agent.name.slice(0, 2).toUpperCase()}</span><strong>{agent.name}</strong><small>{agent.phone}</small></button>
            <span className="agent-code">{agent.couponCode}</span>
            <span>{agent.discountPercent}% off</span>
            <span className="agent-money">{formatMoney(stats.billAmount)}</span>
            <span className="agent-money">{formatMoney(stats.discountAmount)}</span>
            <span className="agent-money agent-payout">{formatMoney(stats.agentPayoutAmount)}</span>
            <b>{stats.customers}</b>
            <b>{stats.orders}</b>
            <b>{stats.pieces}</b>
            <div className="product-row-actions"><button className={`agent-status-action ${agent.status === "Active" ? "is-active" : "is-paused"}`} onClick={() => void toggleAgent(agent)} aria-label={`${agent.status === "Active" ? "Pause" : "Activate"} ${agent.name}'s coupon`} title={`${agent.status === "Active" ? "Pause" : "Activate"} agent coupon`}>{agent.status === "Active" ? "Pause" : "Activate"}</button><button onClick={() => openEdit(agent)} aria-label={`Edit ${agent.name}`} title="Edit agent"><Pencil size={15} strokeWidth={1.8} aria-hidden="true" /></button><button className="delete-action" onClick={() => void removeAgent(agent)} aria-label={`Delete ${agent.name}`} title="Delete agent"><Trash2 size={15} strokeWidth={1.8} aria-hidden="true" /></button></div>
          </div>;
        })}
        {!agents.length && <div className="agent-empty"><strong>No agents yet.</strong><span>Add an agent to create a trackable coupon code.</span><button className="module-primary" onClick={openNew}>Create first agent ↗</button></div>}
      </div>
      {formOpen && <div className="product-modal-backdrop" onClick={() => setFormOpen(false)}><div className="product-form-card product-modal-card agents-form-modal" role="dialog" aria-modal="true" aria-labelledby="agent-form-title" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" aria-label="Close agent form" onClick={() => setFormOpen(false)}>×</button><p className="eyebrow">{editingId ? "EDIT AGENT" : "NEW AGENT"}</p><h3 id="agent-form-title">{editingId ? "Edit agent coupon" : "Create an agent coupon"}</h3><div className="product-form-grid"><label>Agent name<input value={form.name} onChange={(event) => { const name = event.target.value; setForm((current) => ({ ...current, name, ...(!editingId && !couponCodeTouched ? { couponCode: generateAgentCouponCode() } : {}) })); }} placeholder="e.g. Ananya" /></label><label>Phone number<input value={form.phone} onKeyDown={(event) => { if (event.key.length === 1 && !/^\d$/.test(event.key)) event.preventDefault(); }} onInput={(event) => { const phone = normalizeIndianMobileNumber(event.currentTarget.value); event.currentTarget.value = phone; setForm((current) => ({ ...current, phone })); }} placeholder="e.g. 9876543210" inputMode="numeric" autoComplete="tel-national" maxLength={10} /></label><label>Coupon code<input value={form.couponCode} onChange={(event) => { setCouponCodeTouched(true); setForm((current) => ({ ...current, couponCode: event.target.value.toUpperCase() })); }} placeholder="FANZZY-7KQ4M2" /><button type="button" className="agent-generate-code" onClick={() => { setCouponCodeTouched(false); setForm((current) => ({ ...current, couponCode: generateAgentCouponCode() })); }}>Generate FANZZY code ↗</button></label><label>Discount percentage<input type="number" min="1" max="100" step="0.01" value={form.discountPercent} onChange={(event) => setForm((current) => ({ ...current, discountPercent: event.target.value }))} /><small className="field-help">Applied to the customer’s cart subtotal.</small></label></div><div className="product-detail-actions"><button className="module-primary" onClick={() => void saveAgent()}>Save agent</button><button className="module-secondary" onClick={() => setFormOpen(false)}>Cancel</button></div></div></div>}
    </section>
  );
}

function MarketingWorkspace({
  onNotify,
  onRecordsChange,
}: {
  onNotify: (message: string) => void;
  onRecordsChange: (records: MarketingRecord[]) => void;
}) {
  type MarketingProductOption = { id: string; name: string; category: string };
  const [records, setRecords] = useState<MarketingRecord[]>(
    defaultMarketingRecords,
  );
  const [selected, setSelected] = useState<MarketingRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    kind: "Campaign" as MarketingKind,
    name: "",
    detail: "",
    status: "Draft" as MarketingStatus,
    code: "",
    discount: "",
    offerType: "" as "" | "bogo",
    buyQuantity: 1,
    getQuantity: 1,
    eligibleProductIds: [] as string[],
  });
  const [productOptions, setProductOptions] = useState<MarketingProductOption[]>([]);

  useEffect(() => {
    let active = true;
    const loadRecords = async () => {
      const remote = await fetchStoreSetting("marketingRecords");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-marketing-records");
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as MarketingRecord[];
        const valid = Array.isArray(parsed)
          ? parsed.filter((record) => record?.id && record?.name)
          : [];
        if (!active || !valid.length) return;
        setRecords(valid);
        onRecordsChange(valid);
        if (!remote.error && !remote.value)
          await saveStoreSetting("marketingRecords", JSON.stringify(valid));
      } catch {
        // Keep the built-in marketing records when saved data is unavailable.
      }
    };
    void loadRecords();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadProductOptions = async () => {
      const remote = await fetchCatalogProducts();
      const remoteOptions = !remote.error && remote.data
        ? remote.data
            .filter((product) => !isDemoProduct(product))
            .map((product) => ({
              id: product.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
              name: product.name,
              category: product.category,
            }))
        : [];
      const localOptions: MarketingProductOption[] = [];
      const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as Array<{ id?: string; sku?: string; name?: string; category?: string }>;
          if (Array.isArray(parsed)) {
            parsed.forEach((product) => {
              if (!product.name || isDemoProduct(product)) return;
              const id = String(product.id || product.sku || product.name).toLowerCase().replace(/[^a-z0-9]+/g, "-");
              localOptions.push({ id, name: product.name, category: product.category || "Uncategorised" });
            });
          }
        } catch {
          // Ignore malformed local catalog data.
        }
      }
      if (active) {
        setProductOptions(remote.data !== null && !remote.error ? remoteOptions : localOptions);
      }
    };
    void loadProductOptions();
    return () => {
      active = false;
    };
  }, []);

  const persist = async (next: MarketingRecord[], message: string) => {
    setRecords(next);
    onRecordsChange(next);
    browserLocalStorage.setItem(
      "fanzzy-marketing-records",
      JSON.stringify(next),
    );
    window.dispatchEvent(new Event("fanzzy-marketing-updated"));
    const remoteError = await saveStoreSetting(
      "marketingRecords",
      JSON.stringify(next),
    );
    onNotify(
      remoteError
        ? `${message} locally; Supabase needs setup`
        : `${message} on the storefront`,
    );
  };

  const openNew = (kind: MarketingKind) => {
    setSelected(null);
    setEditingId(null);
    setForm({
      kind,
      name: "",
      detail: kind === "Coupon" ? "First order discount" : "",
      status: kind === "Campaign" ? "Scheduled" : "Active",
      code: "",
      discount: kind === "Coupon" ? "10% off" : "",
      offerType: "",
      buyQuantity: 1,
      getQuantity: 1,
      eligibleProductIds: [],
    });
    setFormOpen(true);
  };

  const openEdit = (record: MarketingRecord) => {
    setSelected(null);
    setEditingId(record.id);
    setForm({
      kind: record.kind,
      name: record.name,
      detail: record.detail,
      status: record.status,
      code: record.code ?? "",
      discount: record.discount ?? "",
      offerType: record.offerType ?? "",
      buyQuantity: Math.min(3, Math.max(1, Number(record.buyQuantity) || 1)),
      getQuantity: Math.min(3, Math.max(1, Number(record.getQuantity) || 1)),
      eligibleProductIds: record.eligibleProductIds ?? [],
    });
    setFormOpen(true);
  };

  const saveRecord = async () => {
    const name = form.name.trim();
    if (!name) {
      onNotify("Add a name before saving");
      return;
    }
    if (form.kind === "Coupon" && !form.code.trim()) {
      onNotify("Add a coupon code before saving");
      return;
    }
    if (form.kind === "Coupon" && !form.discount.trim()) {
      onNotify("Add a coupon discount before saving");
      return;
    }
    const record: MarketingRecord = {
      id: editingId ?? `${form.kind.toLowerCase()}-${Date.now()}`,
      kind: form.kind,
      name,
      detail: form.detail.trim() || "Fanzzy promotion",
      status: form.status,
      ...(form.code.trim() ? { code: form.code.trim().toUpperCase() } : {}),
      ...(form.discount.trim() ? { discount: form.discount.trim() } : {}),
      ...(form.offerType ? { offerType: form.offerType } : {}),
      ...(form.offerType === "bogo" ? { buyQuantity: form.buyQuantity, getQuantity: form.getQuantity } : {}),
      ...(form.offerType === "bogo" && form.eligibleProductIds.length
        ? { eligibleProductIds: form.eligibleProductIds }
        : {}),
    };
    const next = editingId
      ? records.map((item) => (item.id === editingId ? record : item))
      : [record, ...records];
    await persist(
      next,
      editingId ? "Promotion record updated" : `${form.kind} created`,
    );
    setFormOpen(false);
  };

  const removeRecord = async (record: MarketingRecord) => {
    if (!window.confirm(`Delete ${record.name}?`)) return;
    await persist(
      records.filter((item) => item.id !== record.id),
      `${record.name} deleted`,
    );
    setSelected(null);
  };

  const toggleStatus = async (record: MarketingRecord) => {
    const nextStatus: MarketingStatus =
      record.status === "Active" ? "Draft" : "Active";
    await persist(
      records.map((item) =>
        item.id === record.id ? { ...item, status: nextStatus } : item,
      ),
      `${record.name} ${nextStatus === "Active" ? "activated" : "paused"}`,
    );
    setSelected((current) =>
      current?.id === record.id ? { ...record, status: nextStatus } : current,
    );
  };

  return (
    <section className="panel module-workspace marketing-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">GROWTH</p>
          <h2>Campaigns, coupons and newsletters</h2>
          <p>
            Manage campaigns, coupons, and the messages that bring customers
            back.
          </p>
        </div>
        <div className="module-actions">
          <button
            className="module-secondary"
            onClick={() => openNew("Coupon")}
          >
            New coupon ↗
          </button>
          <button
            className="module-primary"
            onClick={() => openNew("Campaign")}
          >
            + Create campaign
          </button>
        </div>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{records.length} records</span>
      </div>
      <div className="marketing-list">
        {records.map((record, index) => (
          <div className="marketing-list-row" key={record.id}>
            <button
              className="marketing-list-main"
              onClick={() => setSelected(record)}
            >
              <span className="module-row-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <strong>{record.name}</strong>
              <small>{record.discount || record.status}</small>
              <b>↗</b>
            </button>
            <div className="product-row-actions">
              <button
                onClick={() => openEdit(record)}
                aria-label={`Edit ${record.name}`}
                title="Edit record"
              >
                <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
              <button
                className="delete-action"
                onClick={() => removeRecord(record)}
                aria-label={`Delete ${record.name}`}
                title="Delete record"
              >
                <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {selected && (
        <div
          className="product-modal-backdrop"
          onClick={() => setSelected(null)}
        >
          <div
            className="product-detail-card marketing-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="marketing-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="product-detail-copy">
              <p className="eyebrow">{selected.kind}</p>
              <h3 id="marketing-detail-title">{selected.name}</h3>
              <p className="product-detail-meta">{selected.detail}</p>
              <div className="product-detail-stats">
                <span>
                  <small>Status</small>
                  <strong>{selected.status}</strong>
                </span>
                {selected.discount && (
                  <span>
                    <small>Offer</small>
                    <strong>{selected.discount}</strong>
                  </span>
                )}
                {selected.code && (
                  <span>
                    <small>Code</small>
                    <strong>{selected.code}</strong>
                  </span>
                )}
              </div>
              <div className="product-detail-actions">
                <button
                  className="module-primary"
                  onClick={() => openEdit(selected)}
                >
                  Edit record
                </button>
                <button
                  className="module-secondary"
                  onClick={() => toggleStatus(selected)}
                >
                  {selected.status === "Active" ? "Pause" : "Activate"}
                </button>
                <button
                  className="module-secondary"
                  onClick={() => setSelected(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {formOpen && (
        <div
          className="product-modal-backdrop"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="product-form-card product-modal-card marketing-form-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="marketing-form-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close marketing form"
              onClick={() => setFormOpen(false)}
            >
              ×
            </button>
            <p className="eyebrow">
              {editingId ? "EDIT RECORD" : `NEW ${form.kind.toUpperCase()}`}
            </p>
            <h3 id="marketing-form-title">
              {editingId
                ? "Edit marketing record"
                : `Create ${form.kind.toLowerCase()}`}
            </h3>
            <div className="product-form-grid">
              <label>
                Type
                <select
                  value={form.kind}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      kind: event.target.value as MarketingKind,
                    }))
                  }
                >
                  <option>Campaign</option>
                  <option>Coupon</option>
                  <option>Newsletter</option>
                </select>
              </label>
              <label>
                Status
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      status: event.target.value as MarketingStatus,
                    }))
                  }
                >
                  <option>Active</option>
                  <option>Scheduled</option>
                  <option>Draft</option>
                </select>
              </label>
              <label>
                Name
                <input
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="e.g. Diwali edit"
                />
              </label>
              <label>
                Offer / audience
                <input
                  value={form.discount}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      discount: event.target.value,
                    }))
                  }
                  placeholder="e.g. 15% off"
                />
              </label>
              {form.kind === "Campaign" && (
                <label>
                  Offer type
                  <select
                    value={form.offerType}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        offerType: event.target.value as "" | "bogo",
                        discount: event.target.value === "bogo" && !current.discount ? "Buy 1, get 1 free" : current.discount,
                      }))
                    }
                  >
                    <option value="">Standard promotion</option>
                    <option value="bogo">Buy X Get Y product offer</option>
                  </select>
                </label>
              )}
              {form.kind === "Campaign" && form.offerType === "bogo" && (
                <>
                  <label>
                    Customer buys
                    <select value={form.buyQuantity} onChange={(event) => setForm((current) => ({ ...current, buyQuantity: Number(event.target.value) }))}>
                      <option value={1}>1 product</option>
                      <option value={2}>2 products</option>
                      <option value={3}>3 products</option>
                    </select>
                  </label>
                  <label>
                    Customer gets free
                    <select value={form.getQuantity} onChange={(event) => setForm((current) => ({ ...current, getQuantity: Number(event.target.value) }))}>
                      <option value={1}>1 product</option>
                      <option value={2}>2 products</option>
                      <option value={3}>3 products</option>
                    </select>
                  </label>
                  <div className="marketing-eligible-products marketing-form-wide">
                  <span>Connect products to this offer <small>Leave none selected to include every product.</small></span>
                  <div className="marketing-product-actions"><button type="button" onClick={() => setForm((current) => ({ ...current, eligibleProductIds: productOptions.map((product) => product.id) }))}>Select all</button><button type="button" onClick={() => setForm((current) => ({ ...current, eligibleProductIds: [] }))}>All products</button></div>
                  <div className="eligible-product-list">
                    {productOptions.length ? productOptions.map((product) => (
                      <label key={product.id}>
                        <input
                          type="checkbox"
                          checked={form.eligibleProductIds.includes(product.id)}
                          onChange={(event) =>
                            setForm((current) => ({
                              ...current,
                              eligibleProductIds: event.target.checked
                                ? [...current.eligibleProductIds, product.id]
                                : current.eligibleProductIds.filter((id) => id !== product.id),
                            }))
                          }
                        />
                        <span>{product.name}<small>{product.category}</small></span>
                      </label>
                    )) : <p className="variant-empty">Add products first to target specific items.</p>}
                  </div>
                </div>
                </>
              )}
              <label className="marketing-form-wide">
                Description
                <input
                  value={form.detail}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      detail: event.target.value,
                    }))
                  }
                  placeholder="What should customers know?"
                />
              </label>
              {form.kind === "Coupon" && (
                <label>
                  Coupon code
                  <input
                    value={form.code}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        code: event.target.value,
                      }))
                    }
                    placeholder="e.g. FANZZY15"
                  />
                </label>
              )}
            </div>
            <div className="product-detail-actions">
              <button className="module-primary" onClick={saveRecord}>
                Save record
              </button>
              <button
                className="module-secondary"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

type PromotionCatalogOption = {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  image: string;
  price: number;
  stock: number;
  variantType?: ProductVariantType;
  sizes: string[];
  sizeStock: Record<string, number>;
  variants: Array<{ name: string; size?: string; image?: string; stock?: number; price?: number }>;
};

function PromotionOffersWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [offers, setOffers] = useState<PromotionOffer[]>([]);
  const [marketingRecords, setMarketingRecords] = useState<MarketingRecord[]>(defaultMarketingRecords);
  const [marketingOpen, setMarketingOpen] = useState(false);
  const marketingDetailsRef = useRef<HTMLDetailsElement>(null);
  const [catalog, setCatalog] = useState<PromotionCatalogOption[]>([]);
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<PromotionOffer | null>(null);
  const [form, setForm] = useState(() => defaultPromotionForm());

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const saved = await fetchStoreSetting("promotionalOffers");
      const raw = saved.value || browserLocalStorage.getItem(promotionStorageKey);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown[];
          const valid = Array.isArray(parsed) ? parsed.map((item) => {
            if (!item || typeof item !== "object") return null;
            const offer = item as Partial<PromotionOffer>;
            return offer.id && offer.name ? offer as PromotionOffer : null;
          }).filter((item): item is PromotionOffer => Boolean(item)) : [];
          if (alive) setOffers(valid);
        } catch { /* keep the empty workspace */ }
      }
      const [remoteCatalog, localCatalog, barcodeRemote] = await Promise.all([
        fetchCatalogProducts(),
        Promise.resolve(browserLocalStorage.getItem(dataCacheKey("fanzzy-products"))),
        fetchStoreSetting("productBarcodes"),
      ]);
      const barcodeMap = (() => {
        try {
          const parsed = JSON.parse(barcodeRemote.value || "{}") as Record<string, unknown>;
          return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
        } catch {
          return {} as Record<string, string>;
        }
      })();
      const source = !remoteCatalog.error && remoteCatalog.data?.length ? remoteCatalog.data : (() => {
        try { return localCatalog ? JSON.parse(localCatalog) : []; } catch { return []; }
      })();
      const mapped = (Array.isArray(source) ? source : []).filter((product) => !isDemoProduct(product)).map((product) => ({
        id: String(product.sku || product.name).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        sku: String(product.sku || ""),
        barcode: barcodeMap[String(product.sku || "")] || String(product.barcode || ""),
        name: String(product.name || ""),
        category: String(product.category || "Uncategorised"),
        image: String(product.image || ""),
        price: Number(product.price || 0),
        stock: Number(product.stock || 0),
        variantType: product.variantType || (Array.isArray(product.sizes) && product.sizes.length ? "size" : "normal"),
        sizes: Array.isArray(product.sizes) ? product.sizes : [],
        sizeStock: product.sizeStock && typeof product.sizeStock === "object" ? product.sizeStock : {},
        variants: Array.isArray(product.variants) && product.variants.length
          ? product.variants
          : Array.isArray(product.sizes)
            ? product.sizes.map((size: string) => ({ name: String(size), size: String(size), image: String(product.image || ""), stock: Number(product.sizeStock?.[size] ?? product.stock), price: Number(product.price || 0) }))
            : [],
      }));
      if (alive) setCatalog(mapped);
    };
    void load();
    return () => { alive = false; };
  }, []);

  const persist = async (next: PromotionOffer[], message: string) => {
    setOffers(next);
    browserLocalStorage.setItem(promotionStorageKey, JSON.stringify(next));
    const remoteError = await saveStoreSetting("promotionalOffers", JSON.stringify(next));
    window.dispatchEvent(new Event("fanzzy-promotions-updated"));
    onNotify(remoteError ? `${message} · saved locally` : message);
  };
  const openNew = () => {
    setEditingId(null);
    setForm(defaultPromotionForm());
    setSearch("");
    setFormOpen(true);
  };
  const openEdit = (offer: PromotionOffer) => {
    setSelected(null);
    setEditingId(offer.id);
    setForm({
      ...defaultPromotionForm(),
      ...offer,
      type: "bogo",
      buyQuantity: 1,
      freeQuantity: Math.min(4, Math.max(1, Number(offer.freeQuantity) || 1)),
      name: String(offer.name || ""),
      description: String(offer.description || ""),
      couponCode: String(offer.couponCode || ""),
      eligiblePaid: Array.isArray(offer.eligiblePaid) ? offer.eligiblePaid.slice(0, 1).map((item) => ({ ...item, variantName: undefined, size: undefined })) : [],
      eligibleFree: Array.isArray(offer.eligibleFree) ? offer.eligibleFree : [],
    });
    setSearch("");
    setFormOpen(true);
  };
  const selectedProductId = String(form.eligiblePaid[0]?.productId || "");
  const selectionForProduct = (product: PromotionCatalogOption, variant?: PromotionCatalogOption["variants"][number], size?: string): PromotionSelection => ({
    productId: product.id,
    sku: product.sku,
    variantName: product.variantType === "size" ? undefined : variant?.name,
    size: size || (product.variantType === "size" ? variant?.size || variant?.name : undefined),
    price: (variant as { price?: number } | undefined)?.price ? Number((variant as { price?: number }).price) : product.price,
    stock: size
      ? Number(product.sizeStock[size] ?? product.stock)
      : variant?.stock === undefined ? product.stock : Number(variant.stock),
  });
  const productOptions = (product: PromotionCatalogOption) => product.variantType === "size"
    ? product.sizes.length
      ? product.sizes.map((size) => selectionForProduct(product, undefined, size))
      : product.variants.map((variant) => selectionForProduct(product, variant))
    : product.variants.map((variant) => selectionForProduct(product, variant));
  const selectProduct = (product: PromotionCatalogOption) => {
    setForm((current) => {
      const alreadySelected = current.eligiblePaid[0]?.productId === product.id;
      return {
        ...current,
        type: "bogo",
        buyQuantity: 1,
        eligiblePaid: alreadySelected ? [] : [selectionForProduct(product)],
        eligibleFree: [],
      };
    });
  };
  const toggleFreeOption = (selection: PromotionSelection) => {
    setForm((current) => {
      const existing = current.eligibleFree.some((item) => JSON.stringify(item) === JSON.stringify(selection));
      return { ...current, eligibleFree: existing ? current.eligibleFree.filter((item) => JSON.stringify(item) !== JSON.stringify(selection)) : [...current.eligibleFree, selection] };
    });
  };
  const saveOffer = async () => {
    const name = String(form.name || "").trim();
    const description = String(form.description || "").trim();
    const couponCode = String(form.couponCode || "").trim().toUpperCase();
    if (!name) return onNotify("Add an offer name before saving");
    if (form.eligiblePaid.length !== 1) return onNotify("Select one product for this offer");
    if (form.freeQuantity < 1 || form.freeQuantity > 4) return onNotify("Choose between 1 and 4 free items");
    const now = new Date().toISOString();
    const offer: PromotionOffer = {
      ...form,
      type: "bogo",
      buyQuantity: 1,
      freeQuantity: Math.min(4, Math.max(1, Math.floor(Number(form.freeQuantity) || 1))),
      allowDifferentProducts: false,
      allowMixProducts: false,
      allowSameVariantMultipleTimes: true,
      maxQuantityPerVariant: 4,
      id: editingId || `offer-${Date.now()}`,
      name,
      description,
      couponCode: couponCode || undefined,
      usageCount: editingId ? (offers.find((item) => item.id === editingId)?.usageCount || 0) : 0,
      createdAt: editingId ? (offers.find((item) => item.id === editingId)?.createdAt || now) : now,
      updatedAt: now,
    };
    await persist(editingId ? offers.map((item) => item.id === editingId ? offer : item) : [offer, ...offers], editingId ? "Offer updated" : "Offer created");
    setFormOpen(false);
  };
  const deleteOffer = async (offer: PromotionOffer) => {
    if (!window.confirm(`Archive ${offer.name}? Existing orders remain linked.`)) return;
    await persist(offers.map((item) => item.id === offer.id ? { ...item, status: "Archived", updatedAt: new Date().toISOString() } : item), "Offer archived");
    setSelected(null);
  };
  const toggleOffer = async (offer: PromotionOffer) => {
    const status: PromotionOfferStatus = offer.status === "Active" ? "Inactive" : "Active";
    await persist(offers.map((item) => item.id === offer.id ? { ...item, status, updatedAt: new Date().toISOString() } : item), `${offer.name} ${status === "Active" ? "activated" : "deactivated"}`);
    setSelected((current) => current?.id === offer.id ? { ...offer, status } : current);
  };
  const visibleCatalog = catalog.filter((product) => `${product.name} ${product.sku} ${product.barcode} ${product.category}`.toLowerCase().includes(search.toLowerCase()));
  const selectedCount = form.eligiblePaid.length ? 1 + form.eligibleFree.length : 0;
  const marketingPromotions = marketingRecords.filter((record): record is MarketingRecord & { kind: "Campaign" | "Coupon" } => record.kind !== "Newsletter");
  const manageMarketing = () => {
    setMarketingOpen(true);
    window.requestAnimationFrame(() => marketingDetailsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  return (
    <section className="panel module-workspace promotion-workspace">
      <OffersDashboard offers={offers} marketingRecords={marketingPromotions} products={catalog} onNewBogo={openNew} onEdit={openEdit} onToggle={(offer) => void toggleOffer(offer)} onArchive={(offer) => void deleteOffer(offer)} onManageMarketing={manageMarketing} onNotify={onNotify} />

      <details className="offers-campaigns-section" ref={marketingDetailsRef} open={marketingOpen} onToggle={(event) => setMarketingOpen(event.currentTarget.open)}>
        <summary>Campaigns, coupons and newsletters</summary>
        <MarketingWorkspace onNotify={onNotify} onRecordsChange={setMarketingRecords} />
      </details>

      {selected && <div className="product-modal-backdrop" onClick={() => setSelected(null)}><div className="product-detail-card promotion-detail-modal" onClick={(event) => event.stopPropagation()}><p className="eyebrow">{offerTypeLabel(selected)}</p><h3>{selected.name}</h3><p className="product-detail-meta">{selected.description || "No description added."}</p><div className="promotion-detail-grid"><span><small>Status</small><strong>{selected.status}</strong></span><span><small>Usage</small><strong>{selected.usageCount}{selected.maxTotalUsage ? ` / ${selected.maxTotalUsage}` : ""}</strong></span><span><small>Paid scope</small><strong>{selected.eligiblePaid.length || "All"}</strong></span><span><small>Free scope</small><strong>{selected.eligibleFree.length || "Same product"}</strong></span></div><p className="promotion-rules">{selected.allowMultipleQualifyingSets ? "Multiple qualifying sets enabled" : "Applies once per cart"} · {selected.allowSameVariantMultipleTimes ? "Repeat variants allowed" : "Unique variants only"} · {selected.automatic ? "Automatic" : `Coupon ${selected.couponCode || "required"}`}</p><div className="product-detail-actions"><button className="module-primary" onClick={() => openEdit(selected)}>Edit offer</button><button className="module-secondary" onClick={() => void toggleOffer(selected)}>{selected.status === "Active" ? "Deactivate" : "Activate"}</button><button className="module-secondary" onClick={() => setSelected(null)}>Close</button></div></div></div>}

      {formOpen && <div className="product-modal-backdrop" onClick={() => setFormOpen(false)}><div className="product-form-card product-modal-card promotion-form-modal" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" onClick={() => setFormOpen(false)} aria-label="Close offer form">×</button><p className="eyebrow">{editingId ? "EDIT OFFER" : "NEW OFFER"}</p><h3>{editingId ? "Edit Buy 1 Get X offer" : "Build a Buy 1 Get X offer"}</h3><p className="promotion-form-intro">Select one product only. The customer buys one selected item and chooses the free variants or sizes from that same product.</p>
        <div className="promotion-form-section"><h4>Offer basics</h4><div className="product-form-grid"><label>Offer name<input value={form.name} onChange={(event) => setForm((current) => ({ ...current, type: "bogo", buyQuantity: 1, name: event.target.value }))} placeholder="e.g. Bracelet · Buy 1 Get 3" /></label><label>Offer type<span className="field-help">Buy 1 Get X Free</span></label><label className="marketing-form-wide">Offer description<input value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Explain what customers receive." /></label><label>Active status<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as PromotionOfferStatus }))}><option>Active</option><option>Inactive</option><option>Archived</option></select></label><label>Start date/time<input type="datetime-local" value={form.startsAt} onChange={(event) => setForm((current) => ({ ...current, startsAt: event.target.value }))} /></label><label>End date/time<input type="datetime-local" value={form.endsAt} onChange={(event) => setForm((current) => ({ ...current, endsAt: event.target.value }))} /></label></div></div>
        <div className="promotion-form-section"><h4>Buy / get rules</h4><div className="product-form-grid"><label>Buy quantity<span className="field-help">1 item</span></label><label>Free quantity<select value={form.freeQuantity} onChange={(event) => setForm((current) => ({ ...current, type: "bogo", buyQuantity: 1, freeQuantity: Number(event.target.value) }))}><option value={1}>1 free</option><option value={2}>2 free</option><option value={3}>3 free</option><option value={4}>4 free</option></select></label><label>Minimum cart value<input type="number" min="0" value={form.minCartValue} onChange={(event) => setForm((current) => ({ ...current, minCartValue: Math.max(0, Number(event.target.value)) }))} /></label><label>Per-customer usage limit<input type="number" min="0" value={form.perCustomerLimit} onChange={(event) => setForm((current) => ({ ...current, perCustomerLimit: Math.max(0, Number(event.target.value)) }))} placeholder="0 = unlimited" /></label><label>Maximum total usage<input type="number" min="0" value={form.maxTotalUsage} onChange={(event) => setForm((current) => ({ ...current, maxTotalUsage: Math.max(0, Number(event.target.value)) }))} placeholder="0 = unlimited" /></label><label className="promotion-check"><input type="checkbox" checked={form.automatic} onChange={(event) => setForm((current) => ({ ...current, automatic: event.target.checked }))} /> Automatic offer</label>{!form.automatic && <label>Coupon code<input value={form.couponCode} onChange={(event) => setForm((current) => ({ ...current, couponCode: event.target.value.toUpperCase() }))} placeholder="FANZZYBOGO" /></label>}</div></div>
        <div className="promotion-form-section"><h4>Variant and size rule</h4><p className="promotion-form-intro">Only this product can qualify. Customers may mix its variants or sizes for the free items, and the same option can be used more than once when stock allows.</p></div>
        <div className="promotion-form-section"><div className="promotion-selector-header"><div><h4>Choose one product</h4><p>Variants and sizes stay inside this product. Customers choose the paid option and their free options on the product page.</p></div><strong>{selectedProductId ? "1 product selected" : "Select 1 product"}</strong></div><input className="promotion-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product, SKU or barcode…" /><div className="promotion-selector-list">{visibleCatalog.length ? visibleCatalog.map((product) => { const isSelected = product.id === selectedProductId; const options = productOptions(product); return <div className={`promotion-selector-product${isSelected ? " is-selected" : ""}`} key={product.id}><div className="promotion-product-heading"><img src={localPreviewImageSource(product.image)} alt="" /><span><strong>{product.name}</strong><small>{product.sku}{product.barcode ? ` · Barcode ${product.barcode}` : ""} · {product.stock} in stock · ₹{product.price.toLocaleString("en-IN")}</small></span><button className={isSelected ? "module-secondary" : "module-secondary"} type="button" onClick={() => selectProduct(product)}>{isSelected ? "Deselect" : "Use this product"}</button></div>{isSelected && <><div className="promotion-selection-row"><span className="field-help">Buy 1: customer chooses any available variant or size.</span><span className="field-help">{form.eligibleFree.length ? `${form.eligibleFree.length} free option limit` : "All variants / sizes available free"}</span></div>{options.length ? <div className="promotion-variant-grid">{options.map((selection, index) => { const active = form.eligibleFree.some((item) => JSON.stringify(item) === JSON.stringify(selection)); const optionLabel = selection.size ? `Size ${selection.size}` : selection.variantName || `Option ${index + 1}`; return <div className="promotion-variant-option" key={JSON.stringify(selection)}><span><strong>{optionLabel}</strong><small>{selection.stock ?? product.stock} in stock · ₹{(selection.price || product.price).toLocaleString("en-IN")}</small></span><label title="Limit free item to this option"><input type="checkbox" checked={active} onChange={() => toggleFreeOption(selection)} /> Free option</label></div>; })}</div> : <p className="variant-empty">This product has no variants or sizes. The same product can be added for each free item.</p>}</>}</div>; }) : <p className="variant-empty">No products found. Add products in Products first, then return here.</p>}</div></div>
        <div className="promotion-form-actions"><button className="module-primary" onClick={() => void saveOffer()}>Save offer</button><button className="module-secondary" onClick={() => setFormOpen(false)}>Cancel</button></div>
      </div></div>}
    </section>
  );
}

function PosRefundsWorkspace({ onNotify, embedded = false }: { onNotify: (message: string) => void; embedded?: boolean }) {
  type RefundHistoryDetail =
    | { kind: "return"; record: WalkInReturnRecord }
    | { kind: "terminal"; record: PosRefundRecord };
  const [orderId, setOrderId] = useState("");
  const [summary, setSummary] = useState<ReturnOrderSummary | null>(null);
  const [summarySource, setSummarySource] = useState<"remote" | "local" | "">("");
  const [selectedReturnQuantities, setSelectedReturnQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [damaged, setDamaged] = useState(false);
  const [refundMethod, setRefundMethod] = useState<"Cash" | "UPI" | "Card">("Cash");
  const [settlementStatus, setSettlementStatus] = useState<"Pending" | "Completed">("Completed");
  const [refundReference, setRefundReference] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [staffMember, setStaffMember] = useState("Admin staff");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [allReturnHistory, setAllReturnHistory] = useState<WalkInReturnRecord[]>([]);
  const [terminalRefundHistory, setTerminalRefundHistory] = useState<PosRefundRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyDetail, setHistoryDetail] = useState<RefundHistoryDetail | null>(null);
  const selectedLines = useMemo(
    () => (summary?.lines || []).filter((line) => Object.prototype.hasOwnProperty.call(selectedReturnQuantities, line.id) && line.remainingEligible > 0),
    [selectedReturnQuantities, summary],
  );
  const refundedProductCount = summary?.lines.filter((line) => line.remainingEligible < 1).length || 0;
  const allProductsRefunded = summary?.lines.length ? refundedProductCount === summary.lines.length : false;
  const refundAmount = selectedLines.reduce(
    (total, line) => total + refundAmountForLineQuantity(line, Number(selectedReturnQuantities[line.id])),
    0,
  );
  const orderReturns = summary?.returns || [];
  const returnedInPosLineIds = useMemo(
    () => new Set(orderReturns.filter((record) => record.id.startsWith("POS-RFD-")).map((record) => record.orderItemId)),
    [orderReturns],
  );

  const loadLocalReturnSummary = (lookupOrderId: string): ReturnOrderSummary | null => {
    try {
      const rawOrders = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]") as unknown[];
      const localOrder = Array.isArray(rawOrders)
        ? rawOrders.map(normalizeOrderRecordForDisplay).find((order): order is OrderRecord => Boolean(order && order.id.toLowerCase() === lookupOrderId.toLowerCase()))
        : null;
      if (!localOrder) return null;
      const rawReturns = JSON.parse(browserLocalStorage.getItem("fanzzy-walk-in-returns") || "[]") as WalkInReturnRecord[];
      const localReturns = Array.isArray(rawReturns) ? rawReturns : [];
      return summarizeReturnableOrder(localOrder, localReturns);
    } catch {
      return null;
    }
  };

  useEffect(() => {
    setSelectedReturnQuantities((current) => {
      const next: Record<string, string> = {};
      for (const line of summary?.lines || []) {
        if (!Object.prototype.hasOwnProperty.call(current, line.id) || line.remainingEligible < 1) continue;
        next[line.id] = String(Math.min(Math.max(1, Math.floor(Number(current[line.id]) || 1)), line.remainingEligible));
      }
      return next;
    });
  }, [summary]);

  useEffect(() => {
    if (refundMethod === "Cash") {
      setSettlementStatus("Completed");
      setCashAmount(refundAmount ? String(refundAmount) : "");
    } else if (refundMethod === "UPI") {
      setCashAmount("");
    }
  }, [refundAmount, refundMethod]);

  useEffect(() => {
    let active = true;
    const loadHistory = async () => {
      const [remote, terminalResponse] = await Promise.all([
        fetchStoreSetting("walkInReturns"),
        adminApiFetch("/admin/pos-refunds").catch(() => null),
      ]);
      const stored = remote.value || browserLocalStorage.getItem("fanzzy-walk-in-returns") || "[]";
      let records: WalkInReturnRecord[] = [];
      try {
        const parsed = JSON.parse(stored) as unknown;
        records = Array.isArray(parsed) ? parsed as WalkInReturnRecord[] : [];
      } catch {
        records = [];
      }
      const terminalResult = terminalResponse ? await terminalResponse.json().catch(() => null) as { refunds?: unknown } | null : null;
      const terminalRecords = Array.isArray(terminalResult?.refunds)
        ? readPosRefundRecords(JSON.stringify(terminalResult.refunds))
        : readPosRefundRecords(browserLocalStorage.getItem(posRefundsStorageKey));
      if (!active) return;
      setAllReturnHistory([...records].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)));
      setTerminalRefundHistory([...terminalRecords].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)));
      setHistoryLoading(false);
    };
    const refresh = () => { void loadHistory().catch(() => { if (active) setHistoryLoading(false); }); };
    refresh();
    const unsubscribeWalkInReturns = subscribeToStoreSetting("walkInReturns", refresh);
    const unsubscribePosRefunds = subscribeToStoreSetting("posRefunds", refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("fanzzy-walk-in-returns-updated", refresh);
    window.addEventListener("fanzzy-pos-refunds-updated", refresh);
    return () => {
      active = false;
      unsubscribeWalkInReturns();
      unsubscribePosRefunds();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("fanzzy-walk-in-returns-updated", refresh);
      window.removeEventListener("fanzzy-pos-refunds-updated", refresh);
    };
  }, []);

  const findOrder = async (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const normalized = orderId.trim();
    if (!normalized) {
      setError("Enter the original order ID.");
      setSummary(null);
      return;
    }
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const response = await adminApiFetch(`/admin/returns?orderId=${encodeURIComponent(normalized)}`, { cache: "no-store" });
      const result = await response.json() as ReturnOrderSummary & { error?: string };
      const nextSummary = response.ok ? result : loadLocalReturnSummary(normalized);
      if (!nextSummary) throw new Error(result.error || "POS sale could not be found.");
      if (!isPosOrder(nextSummary.order)) throw new Error("Enter a POS sale ID beginning with #FZ-POS-.");
      setSummary(nextSummary);
      setSummarySource(response.ok ? "remote" : "local");
      setSelectedReturnQuantities({});
      setReason("");
      setDescription("");
      setDamaged(false);
      setRefundReference("");
      const originalPaymentMethod = nextSummary.order.posPaymentMethod;
      const nextRefundMethod = originalPaymentMethod === "Cash" || originalPaymentMethod === "UPI" || originalPaymentMethod === "Card"
        ? originalPaymentMethod
        : "Cash";
      setRefundMethod(nextRefundMethod);
      setSettlementStatus(nextRefundMethod === "Cash" ? "Completed" : "Pending");
      setMessage(`${nextSummary.order.id} loaded for POS refund${response.ok ? "" : " from this browser's local order cache"}.`);
    } catch (loadError) {
      setSummary(null);
      setSummarySource("");
      setSelectedReturnQuantities({});
      setError(loadError instanceof Error ? loadError.message : "Could not load that order.");
    } finally {
      setLoading(false);
    }
  };

  const submitReturn = async () => {
    if (!summary || !selectedLines.length || saving) return;
    setError("");
    const selections = selectedLines.map((line) => ({
      line,
      quantity: Math.floor(Number(selectedReturnQuantities[line.id])),
    }));
    if (selections.some(({ quantity }) => !Number.isFinite(quantity) || quantity < 1)) return setError("Every selected return quantity must be at least 1.");
    if (selections.some(({ line, quantity }) => quantity > line.remainingEligible)) return setError("A return quantity cannot exceed the remaining eligible quantity.");
    if (!reason) return setError("Select a return reason.");
    if (reason === "Other" && !description.trim()) return setError("Please provide a description for the selected return reason.");
    if (refundMethod === "Card" && settlementStatus === "Completed" && !refundReference.trim()) return setError("Enter the card refund reference before marking the refund completed.");
    if (refundMethod === "Cash" && settlementStatus === "Completed" && parseMoneyValue(cashAmount) < refundAmount) return setError("Cash amount handed back must cover the refund amount.");
    if (summarySource === "local") return setError("This order is only available in this browser's local cache. Sync it to live order storage before recording a real return.");
    const itemCount = selections.reduce((total, selection) => total + selection.quantity, 0);
    const confirmMessage = `Confirm ${itemCount} item return${itemCount === 1 ? "" : "s"} across ${selections.length} selected product${selections.length === 1 ? "" : "s"} for ${summary.order.id} and record ${formatAdminCurrency(refundAmount)} ${settlementStatus === "Completed" ? "refund paid" : "refund pending"}?`;
    if (!window.confirm(confirmMessage)) return;
    setSaving(true);
    setError("");
    setMessage("");
    const recordedReturns: WalkInReturnRecord[] = [];
    let latestSummary: ReturnOrderSummary | null = summary;
    try {
      for (const [index, selection] of selections.entries()) {
        const response = await adminApiFetch("/admin/returns", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            orderId: summary.order.id,
            orderItemId: selection.line.id,
            quantity: selection.quantity,
            reason,
            description,
            damaged,
            refundMethod,
            refundReference,
            settlementStatus,
            cashAmount: parseMoneyValue(cashAmount),
            staffMember,
            clientRequestId: createWalkInReturnRequestId(summary.order.id, selection.line.id, index),
          }),
        });
        const result = await response.json() as { record?: WalkInReturnRecord; summary?: ReturnOrderSummary; error?: string };
        if (!response.ok || !result.record || !result.summary) throw new Error(result.error || "Could not process the selected returns.");
        recordedReturns.push(result.record);
        latestSummary = result.summary;
      }
      setSummary(null);
      setSummarySource("");
      setOrderId("");
      setSelectedReturnQuantities({});
      setReason("");
      setDescription("");
      setDamaged(false);
      setRefundMethod("Cash");
      setSettlementStatus("Completed");
      setRefundReference("");
      setCashAmount("");
      setStaffMember("Admin staff");
      setAllReturnHistory((current) => [...recordedReturns, ...current.filter((record) => !recordedReturns.some((saved) => saved.id === record.id))]);
      setMessage(`${recordedReturns.length} return${recordedReturns.length === 1 ? "" : "s"} recorded. Refund status: ${recordedReturns[0]?.refundStatus || "updated"}.`);
      onNotify(`${recordedReturns.length} return${recordedReturns.length === 1 ? "" : "s"} recorded`);
      window.dispatchEvent(new Event("fanzzy-products-updated"));
      window.dispatchEvent(new Event("fanzzy-product-damages-updated"));
      window.dispatchEvent(new Event("fanzzy-orders-updated"));
      window.dispatchEvent(new Event("fanzzy-walk-in-returns-updated"));
    } catch (saveError) {
      if (recordedReturns.length) {
        setSummary(latestSummary);
        setSelectedReturnQuantities({});
        setAllReturnHistory((current) => [...recordedReturns, ...current.filter((record) => !recordedReturns.some((saved) => saved.id === record.id))]);
        setMessage(`${recordedReturns.length} selected return${recordedReturns.length === 1 ? "" : "s"} were recorded before the remaining selection failed.`);
        window.dispatchEvent(new Event("fanzzy-products-updated"));
        window.dispatchEvent(new Event("fanzzy-product-damages-updated"));
        window.dispatchEvent(new Event("fanzzy-orders-updated"));
        window.dispatchEvent(new Event("fanzzy-walk-in-returns-updated"));
      }
      setError(saveError instanceof Error ? saveError.message : "Could not process the return.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={embedded ? "module-workspace walk-in-returns-workspace pos-refunds-embedded" : "panel module-workspace walk-in-returns-workspace"}>
      {!embedded && <div className="module-workspace-head">
        <div>
          <p className="eyebrow">POS REFUNDS</p>
          <h2>POS returns &amp; refunds</h2>
          <p>Enter a POS sale ID, select the exact item or variant, and record the in-store refund.</p>
        </div>
        {summary && <div className="module-summary return-module-summary"><span><i className="status-light" />{summary.lines.filter((line) => line.remainingEligible > 0).length} eligible lines</span><strong>{formatAdminCurrency(summary.returns.reduce((sum, record) => sum + record.refundAmount, 0))}</strong></div>}
      </div>}

      <form className="return-search-panel" onSubmit={(event) => void findOrder(event)}>
        <label>POS sale ID<input value={orderId} onChange={(event) => setOrderId(event.target.value)} placeholder="#FZ-POS-..." autoComplete="off" /></label>
        <button className="module-primary" type="submit" disabled={loading}>{loading ? "Finding…" : "Find POS sale"}</button>
      </form>

      {error && !summary && <p className="return-alert return-alert-error" role="alert">{error}</p>}
      {message && !summary && <p className="return-alert return-alert-success" role="status">{message}</p>}
      {loading && <div className="refund-request-empty">Loading order details…</div>}

      {summary && !loading && <>
        <section className="return-order-card">
          <div className="return-order-heading">
            <div><p className="eyebrow">ORIGINAL ORDER</p><h3>{summary.order.id}</h3><span>{summary.order.date || summary.order.createdAt || "Date unavailable"}</span></div>
            <strong>{summary.order.total || "₹0"}</strong>
          </div>
          <dl className="return-order-details">
            <div><dt>Customer</dt><dd>{summary.order.customerName || "Not provided"}</dd></div>
            <div><dt>Contact</dt><dd>{summary.order.userPhone || summary.order.phone || summary.order.email || summary.order.userEmail || "Not provided"}</dd></div>
            <div><dt>Order status</dt><dd>{summary.order.returnStatus ? "Refunded" : summary.order.status || "Unknown"}</dd></div>
            <div><dt>Payment</dt><dd>{summary.order.paymentStatus || "Unknown"} · {summary.order.posPaymentMethod ? `POS ${summary.order.posPaymentMethod}` : summary.order.paymentMethod || "Online"}</dd></div>
            <div><dt>Discount</dt><dd>{summary.order.coupon ? `${summary.order.coupon} · ${formatAdminCurrency(summary.order.couponDiscount || 0)}` : "No coupon recorded"}</dd></div>
          </dl>
        </section>

        {summary.terminalRefundAmount ? <p className="return-alert return-alert-error" role="status">{summary.terminalRefundIsFullOrder
          ? `This sale was already fully refunded in POS (${formatAdminCurrency(summary.terminalRefundAmount)}). The returned products are marked below and cannot be refunded again.`
          : `A partial POS refund of ${formatAdminCurrency(summary.terminalRefundAmount)} is already recorded for this sale. Product details were not captured on that POS refund, so complete or correct it in POS before returning products from Admin.`}</p> : null}

        <section className="return-products-panel">
          <div className="report-detail-head">
            <div><p className="eyebrow">ORDER PRODUCTS</p><h3>{allProductsRefunded ? "This order is already refunded" : "Select returned products"}</h3><span>{allProductsRefunded ? "No product is eligible for another return." : "Tick every product being returned. Returns cannot exceed the remaining eligible quantity."}</span></div>
          </div>
          {refundedProductCount > 0 && <p className="return-alert return-alert-error" role="status">{allProductsRefunded ? "This order is already refunded. No product can be returned again." : `${refundedProductCount} product${refundedProductCount === 1 ? " is" : "s are"} already refunded and cannot be returned again.`}</p>}
          <div className="return-line-list">
            {summary.lines.length ? summary.lines.map((line) => {
              const selected = Object.prototype.hasOwnProperty.call(selectedReturnQuantities, line.id);
              const eligible = line.remainingEligible > 0;
              const returnedInPos = returnedInPosLineIds.has(line.id);
              return <div className={`return-line-card${selected ? " active" : ""}${eligible ? "" : " is-disabled"}`} key={line.id} aria-disabled={!eligible}>
                {line.image ? <img src={localPreviewImageSource(line.image)} alt="" /> : <span className="admin-order-item-placeholder" aria-hidden="true">✦</span>}
                <span><strong>{line.productName}</strong><small>{line.sku}{line.variantName ? ` · ${line.variantName}` : ""}{line.size ? ` · Size ${line.size}` : ""}</small>{line.promotionLabel && <small>{line.promotionLabel}</small>}<label><input type="checkbox" checked={selected} disabled={!eligible} onChange={(event) => setSelectedReturnQuantities((current) => { const next = { ...current }; if (event.target.checked) next[line.id] = "1"; else delete next[line.id]; return next; })} /> Select for return</label></span>
                <b>{line.quantity} bought</b>
                <em>{line.previouslyReturned > 0 ? (line.remainingEligible > 0 ? `${line.previouslyReturned} refunded · ${line.remainingEligible} still eligible` : returnedInPos ? "Already returned in POS" : "Already refunded") : `${line.remainingEligible} eligible`}</em>
                <strong>{formatAdminCurrency(line.lineTotal)}</strong>
              </div>;
            }) : <p className="refund-request-empty">This order has no saved product lines.</p>}
          </div>
        </section>

        {selectedLines.length > 0 && <section className="return-form-panel">
          <div className="report-detail-head">
            <div><p className="eyebrow">RETURN DETAILS</p><h3>{selectedLines.length} product{selectedLines.length === 1 ? "" : "s"} selected</h3><span>Set the return quantity for every selected product.</span></div>
            <strong>{formatAdminCurrency(refundAmount)}</strong>
          </div>
          <div className="return-form-grid">
            {selectedLines.map((line) => <label key={line.id}>{line.productName} · Return quantity<input type="number" min="1" max={line.remainingEligible} value={selectedReturnQuantities[line.id] || "1"} onChange={(event) => setSelectedReturnQuantities((current) => ({ ...current, [line.id]: event.target.value }))} onWheel={(event) => event.currentTarget.blur()} /></label>)}
            <label>Return reason<select value={reason} onChange={(event) => { const next = event.target.value; setReason(next); setError(""); if (next !== "Other") setDescription(""); }}><option value="">Select reason</option>{returnReasons.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
            {reason && <label className="return-form-wide">{reason === "Other" ? "Description (required for Other)" : "Description (optional)"}<textarea value={description} onChange={(event) => { setDescription(event.target.value); setError(""); }} placeholder={reason === "Other" ? "Describe why this item is being returned" : "Optional notes"} aria-required={reason === "Other"} /></label>}
            <label className="return-check"><input type="checkbox" checked={damaged} onChange={(event) => setDamaged(event.target.checked)} /> Product is damaged<span>{damaged ? "Will not be added to sellable stock." : "Will be restocked after confirmation."}</span></label>
            <label>Refund method<select value={refundMethod} onChange={(event) => { setRefundMethod(event.target.value as "Cash" | "UPI" | "Card"); setError(""); }}><option>Cash</option><option>UPI</option><option>Card</option></select></label>
            <label>Refund status<select value={settlementStatus} onChange={(event) => setSettlementStatus(event.target.value as "Pending" | "Completed")} disabled={refundMethod === "Cash"}><option>Pending</option><option>Completed</option></select></label>
            {refundMethod === "Cash" ? <label>Cash handed back<input value={cashAmount} onChange={(event) => setCashAmount(event.target.value)} placeholder={formatAdminCurrency(refundAmount)} /></label> : <label>{refundMethod === "UPI" ? "UPI refund reference (optional)" : "Card refund reference"}<input value={refundReference} onChange={(event) => { setRefundReference(event.target.value); setError(""); }} placeholder={refundMethod === "UPI" ? "UPI transaction reference" : "Card terminal reference"} /></label>}
            <label>Staff member<input value={staffMember} onChange={(event) => setStaffMember(event.target.value)} /></label>
          </div>
          <div className="return-refund-summary">
            <span><small>Selected products</small><strong>{selectedLines.map((line) => line.productName).join(", ")}</strong></span>
            <span><small>Total quantity</small><strong>{selectedLines.reduce((total, line) => total + Math.max(0, Math.floor(Number(selectedReturnQuantities[line.id]) || 0)), 0)}</strong></span>
            <span><small>Refund amount</small><strong>{formatAdminCurrency(refundAmount)}</strong></span>
            <span><small>Inventory</small><strong>{damaged ? "Damaged record only" : "Restock exact item"}</strong></span>
          </div>
          {error && <p className="return-alert return-alert-error" role="alert">{error}</p>}
          <div className="product-detail-actions">
            <button className="module-primary" type="button" disabled={saving || !selectedLines.length} onClick={() => void submitReturn()}>{saving ? "Approving…" : "Approve POS refund"}</button>
          </div>
        </section>}

        {message && <p className="return-alert return-alert-success" role="status">{message}</p>}
        {error && !selectedLines.length && <p className="return-alert return-alert-error" role="alert">{error}</p>}
        <section className="return-history-panel">
          <div className="report-detail-head"><div><p className="eyebrow">RETURN HISTORY</p><h3>Previous returns for this order</h3><span>{orderReturns.length} record{orderReturns.length === 1 ? "" : "s"}</span></div></div>
          {orderReturns.length ? <div className="return-history-list">{orderReturns.map((record) => <article key={record.id}><span><strong>{record.id.startsWith("POS-RFD-") ? "Returned in POS" : record.id}</strong><small>{record.productName}{record.variantName ? ` · ${record.variantName}` : ""}{record.size ? ` · Size ${record.size}` : ""}</small></span><span>{record.quantity} unit{record.quantity === 1 ? "" : "s"}</span><span>{record.reason}</span><span>{record.id.startsWith("POS-RFD-") ? "POS terminal" : record.damaged ? "Damaged" : "Restocked"}</span><strong>{formatAdminCurrency(record.refundAmount)}</strong><i className={`status-pill ${record.refundStatus.toLowerCase().replace(/\s+/g, "-")}`}>{record.refundStatus}</i></article>)}</div> : <p className="refund-request-empty">No returns have been recorded for this order yet.</p>}
        </section>
      </>}
      <section className="return-history-panel all-return-history-panel">
        <div className="report-detail-head"><div><p className="eyebrow">ALL POS REFUNDS</p><h3>POS refund history</h3><span>{allReturnHistory.length + terminalRefundHistory.length} record{allReturnHistory.length + terminalRefundHistory.length === 1 ? "" : "s"}</span></div></div>
        {historyLoading ? <p className="refund-request-empty">Loading refund history…</p> : allReturnHistory.length || terminalRefundHistory.length ? <div className="return-history-list all-return-history-list">{allReturnHistory.map((record) => <article className="return-history-summary" key={record.id}><div><strong>{record.productName}</strong><small>{record.orderId} · {new Date(record.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small></div><button type="button" className="module-secondary return-history-view" onClick={() => setHistoryDetail({ kind: "return", record })}><Eye size={14} aria-hidden="true" /> View</button></article>)}{terminalRefundHistory.map((record) => <article className="return-history-summary" key={record.id}><div><strong>POS terminal refund</strong><small>{record.orderId} · {new Date(record.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small></div><button type="button" className="module-secondary return-history-view" onClick={() => setHistoryDetail({ kind: "terminal", record })}><Eye size={14} aria-hidden="true" /> View</button></article>)}</div> : <p className="refund-request-empty">No POS refunds have been recorded yet.</p>}
      </section>
      {historyDetail && <div className="product-modal-backdrop return-history-detail-backdrop" onClick={() => setHistoryDetail(null)}><section className="product-detail-card return-history-detail-modal" role="dialog" aria-modal="true" aria-labelledby="return-history-detail-title" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" type="button" onClick={() => setHistoryDetail(null)} aria-label="Close refund details">×</button><p className="eyebrow">{historyDetail.kind === "return" ? "POS RETURN & REFUND" : "POS TERMINAL REFUND"}</p><h3 id="return-history-detail-title">{historyDetail.kind === "return" ? historyDetail.record.productName : "POS terminal refund"}</h3><p className="return-history-detail-order">{historyDetail.record.orderId} · {new Date(historyDetail.record.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>{historyDetail.kind === "return" ? <dl className="return-history-detail-grid"><div><dt>Staff member</dt><dd>{historyDetail.record.staffMember || "Not recorded"}</dd></div><div><dt>Returned quantity</dt><dd>{historyDetail.record.quantity} unit{historyDetail.record.quantity === 1 ? "" : "s"}</dd></div><div><dt>Refund method</dt><dd>{historyDetail.record.refundMethod}{historyDetail.record.refundReference ? ` · ${historyDetail.record.refundReference}` : ""}</dd></div><div><dt>Inventory</dt><dd>{historyDetail.record.damaged ? "Damaged — not restocked" : "Restocked"}</dd></div><div><dt>Refund amount</dt><dd>{formatAdminCurrency(historyDetail.record.refundAmount)}</dd></div><div><dt>Refund status</dt><dd>{historyDetail.record.refundStatus}</dd></div><div><dt>Return reason</dt><dd>{historyDetail.record.reason}</dd></div>{historyDetail.record.description && <div className="return-history-detail-wide"><dt>Description</dt><dd>{historyDetail.record.description}</dd></div>}</dl> : <dl className="return-history-detail-grid"><div><dt>Customer</dt><dd>{historyDetail.record.customerName || "Walk-in customer"}</dd></div><div><dt>Refund method</dt><dd>{historyDetail.record.paymentMethod}</dd></div><div><dt>Refund amount</dt><dd>{formatAdminCurrency(historyDetail.record.amount)}</dd></div><div><dt>Refund status</dt><dd>Refund completed</dd></div><div className="return-history-detail-wide"><dt>Reason</dt><dd>{historyDetail.record.reason}</dd></div></dl>}<div className="product-detail-actions"><button type="button" className="module-secondary" onClick={() => setHistoryDetail(null)}>Close</button></div></section></div>}
    </section>
  );
}

function CancelledOrdersWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  type CancellationQueueItem = {
    order: OrderRecord;
    record?: CustomerCancellationRecord;
  };
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [refundIds, setRefundIds] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const loadCancelledOrders = async () => {
      const remote = await fetchStoreOrders<OrderRecord>();
      if (!active) return;
      if (remote.error || !remote.data) {
        setError("Cancelled orders could not be loaded.");
        setLoading(false);
        return;
      }
      setError("");
      setOrders(
        remote.data
          .map(normalizeOrderRecordForDisplay)
          .filter((order): order is OrderRecord => Boolean(order && hasRecordedCancellation(order))),
      );
      setLoading(false);
    };
    const refresh = () => { void loadCancelledOrders(); };
    void loadCancelledOrders();
    // A cancellation is stored by the customer-facing app, not this page.
    // Keep this in step with the Orders workspace so it shows automatically
    // even when the two pages cannot share a browser event.
    const timer = window.setInterval(refresh, 2_000);
    const unsubscribe = subscribeToStoreSetting("orders", refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("fanzzy-orders-updated", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("fanzzy-orders-updated", refresh);
    };
  }, []);

  const cancellationQueue = useMemo<CancellationQueueItem[]>(
    () =>
      orders
        .flatMap((order) => {
          const records = order.cancellationRecords || [];
          return records.length
            ? records.map<CancellationQueueItem>((record) => ({ order, record }))
            : [{ order, record: undefined }];
        })
        .sort((left, right) =>
          String(right.record?.createdAt || right.order.cancelledAt || right.order.createdAt || right.order.date).localeCompare(
            String(left.record?.createdAt || left.order.cancelledAt || left.order.createdAt || left.order.date),
          ),
        ),
    [orders],
  );
  const refundQueue = useMemo<CancellationQueueItem[]>(
    () =>
      orders
        .filter(needsCancellationRefund)
        .flatMap((order) => {
          const records = (order.cancellationRecords || []).filter(
            (record) => record.refundStatus !== "Not applicable",
          );
          return records.length
            ? records.map<CancellationQueueItem>((record) => ({ order, record }))
            : [{ order, record: undefined }];
        })
        .sort((left, right) =>
          String(right.record?.createdAt || right.order.cancelledAt || right.order.createdAt || right.order.date).localeCompare(
            String(left.record?.createdAt || left.order.cancelledAt || left.order.createdAt || left.order.date),
          ),
        ),
    [orders],
  );
  const pendingRefunds = refundQueue.filter(
    ({ order, record }) =>
      record ? record.refundStatus !== "Completed" : !hasCompletedCancellationRefund(order),
  );
  const formatCancellationDate = (
    order: OrderRecord,
    record?: CustomerCancellationRecord,
  ) => {
    const value = record?.createdAt || order.cancelledAt || order.createdAt || order.date;
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  };
  const renderCancellationCard = ({ order, record }: CancellationQueueItem) => {
    const refundKey = `${order.id}:${record?.id || "legacy"}`;
    const selectedItems = record
      ? record.itemIndexes
          .map((index) => order.items?.[index])
          .filter((item): item is OrderItem => Boolean(item))
          .map((item) => item.productName || item.name)
      : [];
    const fullOrder = record?.fullOrder ?? order.status === "Cancelled";
    const refundStatus = record?.refundStatus || order.refundStatus || (order.paymentMethod === "cod" ? "Not applicable" : "Not recorded");
    const noRefundRequired = refundStatus === "Not applicable";
    const refundCompleted = record
      ? record.refundStatus === "Completed"
      : hasCompletedCancellationRefund(order);
    const refundPending = !noRefundRequired && needsCancellationRefund(order) && !refundCompleted &&
      (!record || record.refundStatus === "Pending");
    const refundAmountLabel = record ? formatAdminCurrency(record.refundAmount) : order.total;
    const refundReference = record?.refundReference || order.refundReference;
    const enteredRefundId = refundReference || refundIds[refundKey] || "";
    return (
      <article className="cancelled-order-card" key={refundKey}>
        <div className="refund-request-card-head">
          <div>
            <strong>{order.id}</strong>
            <small>{formatCancellationDate(order, record)} · {order.customerName}</small>
          </div>
          <span className={`status-pill ${fullOrder ? "cancelled" : "pending"}`}>
            {fullOrder ? "Cancelled" : "Partially cancelled"}
          </span>
        </div>
        <div className="refund-request-details">
          <div>
            <small>Payment &amp; refund</small>
            <strong>{orderPaymentLabel(order)}</strong>
            <span>{noRefundRequired ? "No refund required" : refundCompleted ? "Refund completed" : refundPending ? `${refundReference ? "Refund processing" : "Refund pending"} · ${refundAmountLabel}` : "Refund status not recorded"}</span>
          </div>
          <div>
            <small>Cancellation reason</small>
            <strong>{record?.reason || order.cancellationReason || "Not recorded"}</strong>
            <span>{record?.description || order.cancellationDescription || "Customer cancellation"}</span>
          </div>
        </div>
        <p className="cancelled-order-items">
          {fullOrder ? "Full order cancellation" : "Selected items"}
          {selectedItems.length ? ` · ${selectedItems.join(", ")}` : ""}
        </p>
        {refundPending && order.razorpayPaymentId && (
          <div className="cancelled-order-refund-form">
            <p>{refundReference
              ? "Razorpay has issued this refund and is processing it. Check its status again after Razorpay completes it."
              : <>Open this payment in Razorpay, switch to the payment&apos;s Test or Live mode, and issue a {refundAmountLabel} refund there. Confirm the amount in Razorpay before submitting.</>}</p>
            <label>
              Razorpay payment ID
              <input type="text" readOnly value={order.razorpayPaymentId || ""} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <a className="module-primary" href={razorpayPaymentDashboardUrl(order.razorpayPaymentId)} target="_blank" rel="noopener noreferrer">
              {refundReference ? "View payment in Razorpay ↗" : "Open this payment in Razorpay ↗"}
            </a>
            <label>
              {refundReference ? "Razorpay refund ID" : "Refund ID from Razorpay"}
              <input
                type="text"
                value={enteredRefundId}
                readOnly={Boolean(refundReference)}
                onChange={(event) => setRefundIds((current) => ({ ...current, [refundKey]: event.target.value }))}
                placeholder="rfnd_..."
                autoComplete="off"
              />
            </label>
            <button
              className="module-secondary"
              type="button"
              disabled={busyOrderId !== null || !enteredRefundId.trim()}
              onClick={() => void verifyRazorpayRefund(order, record, enteredRefundId)}
            >
              {busyOrderId === refundKey ? "Checking refund…" : refundReference ? "Check Razorpay status" : "Verify Razorpay refund"}
            </button>
          </div>
        )}
        {refundPending && !order.razorpayPaymentId && (
          <p className="cancelled-order-refund-record">The original Razorpay payment ID is missing. This refund cannot be matched to a payment.</p>
        )}
        {refundCompleted && (
          <p className="cancelled-order-refund-record">
            Refund recorded{refundReference ? ` · ${refundReference}` : ""}
          </p>
        )}
      </article>
    );
  };
  const verifyRazorpayRefund = async (
    order: OrderRecord,
    record?: CustomerCancellationRecord,
    refundReference?: string,
  ) => {
    const refundKey = `${order.id}:${record?.id || "legacy"}`;
    if (busyOrderId || !order.razorpayPaymentId || !refundReference?.trim()) return;
    setBusyOrderId(refundKey);
    try {
      const response = await adminApiFetch("/admin/cancelled-order-refunds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          orderId: order.id,
          cancellationRecordId: record?.id,
          refundReference: refundReference.trim(),
        }),
      });
      const result = await response.json() as {
        order?: OrderRecord;
        refundReference?: string;
        providerStatus?: string;
        error?: string;
      };
      if (!response.ok || !result.order) {
        throw new Error(result.error || "Razorpay refund could not be verified.");
      }
      const updatedOrder = normalizeOrderRecordForDisplay(result.order);
      if (updatedOrder) {
        setOrders((current) => current.map((candidate) =>
          candidate.id === updatedOrder.id ? updatedOrder : candidate,
        ));
      }
      window.dispatchEvent(new Event("fanzzy-orders-updated"));
      if (result.providerStatus === "processed") {
        setRefundIds((current) => ({ ...current, [refundKey]: "" }));
      }
      onNotify(result.providerStatus === "pending"
        ? `${order.id} refund is processing in Razorpay${result.refundReference ? ` · ${result.refundReference}` : ""}. Check its status again later.`
        : `${order.id} Razorpay refund completed${result.refundReference ? ` · ${result.refundReference}` : ""}.`);
    } catch (refundError) {
      onNotify(
        refundError instanceof Error
          ? refundError.message
          : "Razorpay refund could not be verified.",
      );
    } finally {
      setBusyOrderId(null);
    }
  };
  return (
    <section className="panel module-workspace cancelled-orders-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">PAYMENTS &amp; CANCELLATIONS</p>
          <h2>Cancelled orders</h2>
          <p>
            Review each customer cancellation, open its payment in Razorpay, and
            verify the refund here afterward. Customer return requests stay separate.
          </p>
        </div>
        <div className="module-summary refund-request-summary">
          <span>
            <i className="status-light" />
            {cancellationQueue.length} cancellation{cancellationQueue.length === 1 ? "" : "s"}
          </span>
          <span>{pendingRefunds.length} refund{pendingRefunds.length === 1 ? "" : "s"} pending</span>
        </div>
      </div>
      {error && <p className="return-alert return-alert-error">{error}</p>}
      {loading ? (
        <div className="refund-request-empty">Loading cancelled orders…</div>
      ) : !cancellationQueue.length ? (
        <div className="refund-request-empty">
          <strong>No cancelled orders</strong>
          <span>Customer cancellations will appear here automatically.</span>
        </div>
      ) : (
        <>
          <section className="cancelled-order-section">
            <div className="report-detail-head">
              <div>
                <p className="eyebrow">CANCELLATION QUEUE</p>
                <h3>Cancellation and refund status</h3>
                <span>
                  COD cancellations need no refund. Paid online cancellations link to Razorpay for a manual refund.
                </span>
              </div>
            </div>
            <div className="refund-request-list">
              {cancellationQueue.map(renderCancellationCard)}
            </div>
          </section>
          {pendingRefunds.length > 0 && (
            <div className="refund-request-notice">
              <strong>Manual Razorpay refund</strong>
              <span>
                Razorpay issues the refund in its Dashboard. Enter its refund ID here to verify
                the payment and amount. Fanzzy marks it complete when Razorpay reports it processed.
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function RefundRequestsWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [requestType] = useState<ReturnRequestKind>("Return");
  const [requests, setRequests] = useState<RefundRequest[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<OrderRecord[]>([]);
  const [walkInReturns, setWalkInReturns] = useState<WalkInReturnRecord[]>([]);
  const [posRefundHistory, setPosRefundHistory] = useState<PosRefundRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [returnRefundIds, setReturnRefundIds] = useState<Record<string, string>>({});
  const [customerType, setCustomerType] = useState<"online" | "walk-in">("online");
  const [exchangeApprovalRequest, setExchangeApprovalRequest] = useState<RefundRequest | null>(null);
  const [exchangeDeliveryDraft, setExchangeDeliveryDraft] = useState<ExchangeDeliveryDetails>({
    recipientName: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
  });
  const [exchangeApprovalError, setExchangeApprovalError] = useState("");
  const [exchangeShipmentRequest, setExchangeShipmentRequest] = useState<RefundRequest | null>(null);
  const [exchangeShipmentDraft, setExchangeShipmentDraft] = useState({ weightGrams: "500", pickupLocation: "", pickupTime: "11:00" });
  const [exchangeShipmentError, setExchangeShipmentError] = useState("");
  const [exchangePickupLocations, setExchangePickupLocations] = useState<string[]>([]);
  const [exchangePickupDefaultTime, setExchangePickupDefaultTime] = useState("11:00");
  const [exchangePickupConfigError, setExchangePickupConfigError] = useState("");
  const [exchangePickupLoading, setExchangePickupLoading] = useState(false);
  const [codRefundPreview, setCodRefundPreview] = useState<{ request: RefundRequest; amount: number } | null>(null);
  const [codDestination, setCodDestination] = useState<{ maskedDestination: string; payoutId: string; status: string; destination: { method: "UPI"; upiId: string } | { method: "Bank"; holderName: string; accountNumber: string; ifsc: string } } | null>(null);
  const [codDestinationLoading, setCodDestinationLoading] = useState(false);
  const [codPayoutId, setCodPayoutId] = useState("");
  const [codProcessedConfirmed, setCodProcessedConfirmed] = useState(false);
  const [codRefundError, setCodRefundError] = useState("");
  const isExchangeWorkspace = requestType === "Exchange";
  const visibleRequests = requests.filter((request) => request.requestType === requestType);
  const requestedRequestCount = visibleRequests.filter((request) => request.status === "Requested").length;
  const refundHistory = useMemo(() => {
    type HistoryItem = { id: string; orderId: string; customerName: string; amount: number; method: string; reference: string; createdAt: string; source: string };
    const items: HistoryItem[] = [];
    for (const request of requests) {
      if (request.requestType !== "Return" || request.status !== "Refunded") continue;
      items.push({ id: `return-${request.id}`, orderId: request.orderId, customerName: request.customerName || "Online customer", amount: parseMoneyValue(request.amount), method: request.codPayout ? "COD payout" : "Online", reference: request.refundReference || request.codPayout?.id || "", createdAt: request.updatedAt || request.createdAt, source: "Online return" });
    }
    for (const order of onlineOrders) {
      const completedCancellations = (order.cancellationRecords || []).filter((record) => record.refundStatus === "Completed");
      for (const record of completedCancellations) {
        items.push({ id: `cancel-${order.id}-${record.id}`, orderId: order.id, customerName: order.customerName || "Customer", amount: record.refundAmount, method: "Online cancellation", reference: record.refundReference || "", createdAt: record.createdAt, source: "Cancellation refund" });
      }
      if (!completedCancellations.length && (order.refundStatus === "Completed" || order.refundStatus === "Refunded")) {
        items.push({ id: `order-refund-${order.id}`, orderId: order.id, customerName: order.customerName || "Customer", amount: parseMoneyValue(order.total), method: order.paymentMethod === "cod" ? "COD" : "Online", reference: order.refundReference || "", createdAt: order.cancelledAt || order.date, source: "Order refund" });
      }
    }
    for (const record of walkInReturns) {
      if (record.refundStatus !== "Refund Completed" || record.returnMode === "Exchange" || record.returnMode === "Replacement") continue;
      items.push({ id: `walk-in-${record.id}`, orderId: record.orderId, customerName: "Walk-in customer", amount: record.refundAmount, method: record.refundMethod, reference: record.refundReference || "", createdAt: record.completedAt || record.createdAt, source: "POS return" });
    }
    for (const record of posRefundHistory) {
      items.push({ id: `pos-${record.id}`, orderId: record.orderId, customerName: record.customerName || "Walk-in customer", amount: record.amount, method: record.paymentMethod, reference: "", createdAt: record.createdAt, source: "POS refund" });
    }
    return items.filter((item) => item.amount > 0).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  }, [onlineOrders, posRefundHistory, requests, walkInReturns]);
  const closeCodRefund = () => {
    if (busyId === codRefundPreview?.request.id) return;
    setCodRefundPreview(null);
    setCodRefundError("");
  };
  const openCodRefund = async (request: RefundRequest, amount: number) => {
    if (busyId || !Number.isFinite(amount) || amount < 1) return;
    setCodRefundPreview({ request, amount });
    setCodDestination(null);
    setCodDestinationLoading(true);
    setCodPayoutId("");
    setCodProcessedConfirmed(false);
    setCodRefundError("");
    try {
      const response = await adminApiFetch(`/admin/cod-return-refunds?requestId=${encodeURIComponent(request.id)}`);
      const result = await response.json() as { destination?: typeof codDestination; error?: string };
      if (!response.ok) throw new Error(result.error || "Payout details could not be loaded.");
      setCodDestination(result.destination || null);
    } catch (error) {
      setCodRefundError(error instanceof Error ? error.message : "Payout details could not be loaded.");
    } finally { setCodDestinationLoading(false); }
  };
  const refundItemQuantities = (
    request: RefundRequest,
    choices: ReturnType<typeof onlineRefundChoices>,
  ) => {
    const customerSelections = Object.fromEntries(
      (request.requestedItems?.length
        ? request.requestedItems
        : (request.requestedItemIds || []).map((orderItemId) => ({
            orderItemId,
            quantity: 1,
          }))
      )
        .flatMap((item) => {
          const choice = choices.find(
            (candidate) => candidate.id === item.orderItemId,
          );
          const quantity = Math.floor(Number(item.quantity));
          return choice && quantity >= 1 && quantity <= choice.quantity
            ? [[choice.id, String(quantity)] as const]
            : [];
        }),
    );
    if (Object.keys(customerSelections).length) return customerSelections;
    return Object.fromEntries(
      choices.map((choice) => [choice.id, String(choice.quantity)]),
    );
  };

  const openExchangeApproval = (request: RefundRequest) => {
    const order = onlineOrders.find((candidate) => candidate.id === request.orderId);
    const savedDetails = request.exchangeDelivery;
    setExchangeDeliveryDraft({
      recipientName: savedDetails?.recipientName || order?.customerName || request.customerName,
      phone: savedDetails?.phone || order?.userPhone || order?.phone || request.phone,
      email: savedDetails?.email || order?.userEmail || order?.email || "",
      address: savedDetails?.address || order?.address || "",
      notes: savedDetails?.notes || "",
    });
    setExchangeApprovalError("");
    setExchangeApprovalRequest(request);
  };

  const closeExchangeApproval = () => {
    if (busyId === exchangeApprovalRequest?.id) return;
    setExchangeApprovalRequest(null);
    setExchangeApprovalError("");
  };

  const openExchangeShipment = (request: RefundRequest) => {
    const shipment = request.exchangeShipment;
    const pickupLocation = shipment?.pickupLocation || exchangePickupLocations[0] || "";
    setExchangeShipmentDraft({
      weightGrams: String(shipment?.weightGrams || 500),
      pickupLocation,
      pickupTime: shipment?.pickupRequestTime || exchangePickupDefaultTime,
    });
    setExchangeShipmentError("");
    setExchangeShipmentRequest(request);
  };

  const closeExchangeShipment = () => {
    if (busyId === exchangeShipmentRequest?.id) return;
    setExchangeShipmentRequest(null);
    setExchangeShipmentError("");
  };

  useEffect(() => {
    let active = true;
    const updateRequestsIfChanged = (next: RefundRequest[]) => {
      setRequests((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    const updateOnlineOrdersIfChanged = (next: OrderRecord[]) => {
      setOnlineOrders((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    const loadRequests = async () => {
      const [remote, ordersRemote, returnsRemote, terminalResponse] = await Promise.all([
        fetchStoreSetting("refundRequests"),
        fetchStoreOrders<OrderRecord>(),
        fetchStoreSetting("walkInReturns"),
        adminApiFetch("/admin/pos-refunds").catch(() => null),
      ]);
      if (!active) return;
      const localRequests = parseRefundRequests(browserLocalStorage.getItem("fanzzy-refund-requests"));
      const remoteRequests = parseRefundRequests(remote.value);
      updateRequestsIfChanged(remote.error ? localRequests : remoteRequests);
      updateOnlineOrdersIfChanged(ordersRemote.data?.filter((order) => !order.posSale) || []);
      try {
        const parsed = JSON.parse(returnsRemote.value || "[]") as unknown;
        const next = Array.isArray(parsed) ? parsed as WalkInReturnRecord[] : [];
        setWalkInReturns((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      } catch { setWalkInReturns((current) => current.length ? [] : current); }
      const terminalResult = terminalResponse ? await terminalResponse.json().catch(() => null) as { refunds?: unknown } | null : null;
      const nextPosRefundHistory = Array.isArray(terminalResult?.refunds) ? readPosRefundRecords(JSON.stringify(terminalResult.refunds)) : [];
      setPosRefundHistory((current) => JSON.stringify(current) === JSON.stringify(nextPosRefundHistory) ? current : nextPosRefundHistory);
      if (!active) return;
      setLoading(false);
    };
    // The server is authoritative. Re-applying a stale local cache before
    // each one-second poll changed the number of cards for a moment, which
    // visibly pushed the page up and down while an operator was scrolling.
    const refresh = () => { void loadRequests().catch(() => { if (active) setLoading(false); }); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "fanzzy-refund-requests") refresh();
    };
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("fanzzy-refund-requests")
      : null;
    channel?.addEventListener("message", (event) => {
      const incoming = event.data && typeof event.data === "object" && Array.isArray(event.data.requests)
        ? parseRefundRequests(JSON.stringify(event.data.requests))
        : [];
      if (incoming.length) updateRequestsIfChanged(incoming);
      refresh();
    });
    void loadRequests().catch(() => { if (active) setLoading(false); });
    // The local preview has no Supabase realtime server. Keep a short fallback
    // so a request created in another browser tab or device appears without a
    // manual reload even if BroadcastChannel is unavailable.
    const timer = window.setInterval(refresh, 1000);
    const unsubscribe = subscribeToStoreSetting("refundRequests", refresh);
    window.addEventListener("storage", onStorage);
    window.addEventListener("fanzzy-refund-requests-updated", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
      channel?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("fanzzy-refund-requests-updated", refresh);
    };
  }, []);

  useEffect(() => {
    if (isExchangeWorkspace) setCustomerType("online");
  }, [isExchangeWorkspace]);

  useEffect(() => {
    if (!isExchangeWorkspace) return;
    let active = true;
    setExchangePickupLoading(true);
    void adminApiFetch("/admin/delhivery/config", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { pickupLocations?: string[]; defaultPickupTime?: string; configurationError?: string; error?: string };
        if (!response.ok) throw new Error(result.error || "Could not load Delhivery pickup settings");
        if (!active) return;
        const locations = Array.isArray(result.pickupLocations) ? result.pickupLocations.filter(Boolean) : [];
        setExchangePickupLocations(locations);
        setExchangePickupDefaultTime(result.defaultPickupTime || "11:00");
        setExchangePickupConfigError(result.configurationError || (locations.length ? "" : "No Delhivery pickup warehouse is configured."));
      })
      .catch((error) => {
        if (active) setExchangePickupConfigError(error instanceof Error ? error.message : "Could not load Delhivery pickup settings");
      })
      .finally(() => { if (active) setExchangePickupLoading(false); });
    return () => { active = false; };
  }, [isExchangeWorkspace]);

  const exchangeShipmentKey = useMemo(
    () =>
      requests
        .filter(
          (request) =>
            request.requestType === "Exchange" &&
            request.status === "Approved" &&
            request.exchangeShipment?.awb,
        )
        .map((request) => `${request.id}::${request.exchangeShipment?.awb}`)
        .sort()
        .join("|"),
    [requests],
  );

  useEffect(() => {
    if (!isExchangeWorkspace || !exchangeShipmentKey) return;
    let active = true;
    const shipments = exchangeShipmentKey.split("|").map((value) => {
      const [requestId, waybill] = value.split("::");
      return { requestId, waybill };
    });
    const refreshExchangeTracking = async () => {
      const updates = await Promise.all(shipments.map(async ({ requestId, waybill }) => {
        try {
          const response = await adminApiFetch("/exchanges/delhivery/track", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ requestId, waybill }),
            cache: "no-store",
          });
          if (!response.ok) return null;
          const body = await response.json() as { status?: RefundRequestStatus; exchangeShipment?: ExchangeShipment };
          return body.status && body.exchangeShipment ? { requestId, status: body.status, exchangeShipment: body.exchangeShipment } : null;
        } catch {
          return null;
        }
      }));
      if (!active) return;
      const byRequest = new Map(updates.filter((update): update is NonNullable<typeof update> => Boolean(update)).map((update) => [update.requestId, update]));
      if (!byRequest.size) return;
      setRequests((current) => current.map((request) => {
        const update = byRequest.get(request.id);
        return update ? { ...request, status: update.status, exchangeShipment: update.exchangeShipment } : request;
      }));
    };
    void refreshExchangeTracking();
    const timer = window.setInterval(() => { void refreshExchangeTracking(); }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [exchangeShipmentKey, isExchangeWorkspace]);

  const verifyReturnRefund = async (request: RefundRequest, refundReference: string) => {
    if (busyId || !refundReference.trim()) return;
    setBusyId(request.id);
    try {
      const response = await adminApiFetch("/admin/online-return-refunds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: request.id, refundReference: refundReference.trim() }),
      });
      const result = await response.json() as {
        error?: string; requests?: RefundRequest[]; orders?: OrderRecord[];
        refundReference?: string; providerStatus?: string;
      };
      if (!response.ok) throw new Error(result.error || "Razorpay refund could not be verified.");
      const next = Array.isArray(result.requests) ? parseRefundRequests(JSON.stringify(result.requests)) : [];
      if (!next.length) throw new Error("Verified refund data could not be loaded.");
      setRequests(next);
      browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      if (Array.isArray(result.orders)) {
        setOnlineOrders(result.orders.filter((order) => !order.posSale));
        browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(result.orders));
        window.dispatchEvent(new Event("fanzzy-orders-updated"));
        window.dispatchEvent(new Event("fanzzy-products-updated"));
      }
      if (result.providerStatus === "processed") setReturnRefundIds((current) => ({ ...current, [request.id]: "" }));
      onNotify(result.providerStatus === "pending"
        ? `${request.id} refund is processing in Razorpay. Check its status again later.`
        : `${request.id} Razorpay refund verified${result.refundReference ? ` · ${result.refundReference}` : ""}; stock restored.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Razorpay refund could not be verified.");
    } finally {
      setBusyId(null);
    }
  };

  const updateStatus = async (request: RefundRequest, status: RefundRequestStatus) => {
    if (busyId) return;
    if (status === "Approved" && request.requestType === "Return") {
      const order = onlineOrders.find((candidate) => candidate.id === request.orderId);
      const eligibility = order && getOnlineReturnEligibility(order, new Date(request.createdAt));
      if (!eligibility?.eligible) {
        onNotify(eligibility?.message || "The original delivered order could not be verified.");
        return;
      }
    }
    if (status === "Refunded" && request.requestType === "Return" && !returnReadyForResolution(request.returnJourney)) {
      onNotify("Verify shipment and record a passed warehouse inspection before issuing the refund.");
      return;
    }
    const refundOrder = onlineOrders.find((order) => order.id === request.orderId);
    const localTestRefundSimulation = refundOrder?.localTestOrder === true &&
      refundOrder.paymentMethod === "online" && refundOrder.paymentStatus === "paid" &&
      !refundOrder.razorpayPaymentId;
    if (status === "Refunded" && !localTestRefundSimulation) {
      onNotify("Open the payment in Razorpay, issue the refund there, then verify its refund ID here.");
      return;
    }
    if (
      status === "Refunded" &&
      !window.confirm(localTestRefundSimulation
        ? `Complete the local test refund for ${request.orderId}? This simulates the app status and stock update only; Razorpay will not be contacted.`
        : `Issue the calculated refund for ${request.orderId} through Razorpay? This cannot be reversed.`)
    ) {
      return;
    }
    setBusyId(request.id);
    try {
      if (status === "Refunded") {
        const response = await adminApiFetch("/admin/online-refunds", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestId: request.id }),
        });
        const result = await response.json() as {
          error?: string;
          requests?: RefundRequest[];
          orders?: OrderRecord[];
          refundReference?: string;
        };
        if (!response.ok) throw new Error(result.error || "Refund request could not be completed.");
        const next = Array.isArray(result.requests)
          ? parseRefundRequests(JSON.stringify(result.requests))
          : [];
        const updatedOrders = Array.isArray(result.orders) ? result.orders : [];
        if (!next.length || !updatedOrders.length) throw new Error("Refund was completed, but the updated data could not be loaded.");

        browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
        browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(updatedOrders));
        setRequests(next);
        setOnlineOrders(updatedOrders.filter((order) => !order.posSale));
        window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
        window.dispatchEvent(new Event("fanzzy-orders-updated"));
        window.dispatchEvent(new Event("fanzzy-products-updated"));
        onNotify(localTestRefundSimulation
          ? `${request.id} completed as a local test refund; stock restored`
          : `${request.id} refunded through Razorpay${result.refundReference ? ` · ${result.refundReference}` : ""}; stock restored`);
        return;
      }
      const remote = await fetchStoreSetting("refundRequests");
      const current = parseRefundRequests(remote.value || browserLocalStorage.getItem("fanzzy-refund-requests"));
      const next = current.map((item) => item.id === request.id
        ? {
          ...item,
          status,
          returnJourney: status === "Approved" && item.requestType === "Return"
            ? item.returnJourney || approveReturn(item.id) : item.returnJourney,
          updatedAt: new Date().toISOString(),
        }
        : item);
      const error = await saveStoreSetting("refundRequests", JSON.stringify(next));
      if (error) throw new Error("Refund request could not be updated.");
      browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
      setRequests(next);
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      onNotify(`${request.id} marked ${status.toLowerCase()}`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Refund request could not be updated.");
    } finally {
      setBusyId(null);
    }
  };

  const recordCodRefund = async () => {
    if (!codRefundPreview || busyId) return;
    const { request } = codRefundPreview;
    if (!codProcessedConfirmed || !codDestination || !codPayoutId.trim()) {
      setCodRefundError(`Enter the RazorpayX payout ID and confirm it is processed in ${codPayoutModeLabel}.`);
      return;
    }
    setBusyId(request.id);
    setCodRefundError("");
    try {
      const response = await adminApiFetch("/admin/cod-return-refunds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: request.id, payoutId: codPayoutId.trim(), processedConfirmed: true }),
      });
      const result = await response.json() as { error?: string; completed?: boolean; status?: string; payoutId?: string; requests?: RefundRequest[]; orders?: OrderRecord[] };
      if (!response.ok) throw new Error(result.error || "COD refund could not be processed.");
      if (!result.completed) throw new Error("The manual payout was not recorded.");
      const next = Array.isArray(result.requests) ? parseRefundRequests(JSON.stringify(result.requests)) : [];
      const updatedOrders = Array.isArray(result.orders) ? result.orders : [];
      if (!next.length || !updatedOrders.length) throw new Error("Payout processed, but the updated data could not be loaded.");
      browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
      browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(updatedOrders));
      setRequests(next);
      setOnlineOrders(updatedOrders.filter((order) => !order.posSale));
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      window.dispatchEvent(new Event("fanzzy-orders-updated"));
      window.dispatchEvent(new Event("fanzzy-products-updated"));
      setCodRefundPreview(null);
      onNotify(`${request.id} ${codPayoutModeLabel} payout recorded manually; return stock restored`);
    } catch (error) {
      setCodRefundError(error instanceof Error ? error.message : "COD refund could not be processed.");
    } finally {
      setBusyId(null);
    }
  };

  const advanceReturn = async (request: RefundRequest, action: "verify" | "receive" | "accept" | "reject") => {
    if (busyId || request.requestType !== "Return" || request.status !== "Approved") return;
    setBusyId(request.id);
    try {
      const remote = await fetchStoreSetting("refundRequests");
      if (remote.error) throw new Error("Return records could not be loaded.");
      const current = parseRefundRequests(remote.value);
      const saved = current.find((item) => item.id === request.id);
      if (!saved?.returnJourney) throw new Error("Approve this return first.");
      const journey = action === "verify" ? verifyReturnShipment(saved.returnJourney)
        : action === "receive" ? receiveReturn(saved.returnJourney)
          : inspectReturn(saved.returnJourney, action === "accept" ? "accepted" : "rejected");
      const next = current.map((item) => item.id === request.id
        ? { ...item, status: action === "reject" ? "Rejected" as const : item.status,
          returnJourney: journey, updatedAt: new Date().toISOString() } : item);
      const error = await saveStoreSetting("refundRequests", JSON.stringify(next));
      if (error) throw new Error("Return progress could not be saved.");
      setRequests(next);
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      onNotify(`${journey.returnId} updated`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Return progress could not be saved.");
    } finally {
      setBusyId(null);
    }
  };

  const approveExchange = async () => {
    const request = exchangeApprovalRequest;
    if (!request || busyId || (request.requestType === "Return" && !returnReadyForResolution(request.returnJourney))) return;
    const originalOrder = onlineOrders.find((order) => order.id === request.orderId);
    let returnedLines: OnlineRefundSelection[] = [];
    try {
      returnedLines = originalOrder ? selectOnlineRefundItems(originalOrder,
        request.requestedItems?.length ? request.requestedItems : (request.requestedItemIds || []).map((orderItemId) => ({ orderItemId, quantity: 1 }))) : [];
    } catch {
      setExchangeApprovalError("The returned product could not be matched to the order.");
      return;
    }
    if (request.requestType === "Return" && (returnedLines.length !== 1 || returnedLines[0].quantity !== 1)) {
      setExchangeApprovalError("An exchange can replace one returned unit. Use a refund for a multi-item return.");
      return;
    }
    const replacementChoice = originalOrder && returnedLines[0]
      ? onlineRefundChoices(originalOrder).find((choice) => choice.id === returnedLines[0].orderItemId)
      : undefined;
    const delivery = {
      recipientName: exchangeDeliveryDraft.recipientName.trim(),
      phone: exchangeDeliveryDraft.phone.trim(),
      email: exchangeDeliveryDraft.email.trim(),
      address: exchangeDeliveryDraft.address.trim(),
      notes: exchangeDeliveryDraft.notes.trim(),
    };
    if (!delivery.recipientName || !delivery.phone) {
      setExchangeApprovalError("Recipient name and phone number are required to approve this exchange.");
      return;
    }
    setBusyId(request.id);
    setExchangeApprovalError("");
    try {
      const remote = await fetchStoreSetting("refundRequests");
      const current = parseRefundRequests(remote.value || browserLocalStorage.getItem("fanzzy-refund-requests"));
      if (!current.some((item) => item.id === request.id &&
        (item.requestType === "Exchange" || (item.requestType === "Return" && returnReadyForResolution(item.returnJourney))))) {
        throw new Error("This exchange request is no longer available. Refresh the list and try again.");
      }
      const next = current.map((item) => item.id === request.id
        ? { ...item, status: "Approved" as const, requestType: "Exchange" as const,
          returnJourney: item.returnJourney ? { ...item.returnJourney, resolution: "exchange" as const } : undefined,
          exchangeDetails: item.exchangeDetails || (returnedLines[0] ? {
            reason: "Approved return converted to exchange",
            replacement: { key: returnedLines[0].orderItemId, productId: replacementChoice?.productId || "",
              productName: returnedLines[0].productName, variantName: returnedLines[0].variantName,
              size: returnedLines[0].size, image: "", stock: 0 },
          } : undefined),
          exchangeDelivery: delivery, updatedAt: new Date().toISOString() }
        : item);
      const error = await saveStoreSetting("refundRequests", JSON.stringify(next));
      if (error) throw new Error("Exchange request could not be approved.");
      browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
      setRequests(next);
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      setExchangeApprovalRequest(null);
      onNotify(`${request.id} approved with replacement delivery details`);
    } catch (error) {
      setExchangeApprovalError(error instanceof Error ? error.message : "Exchange request could not be approved.");
    } finally {
      setBusyId(null);
    }
  };

  const createExchangeShipment = async () => {
    const request = exchangeShipmentRequest;
    if (!request || request.requestType !== "Exchange" || busyId) return;
    const weightGrams = Math.round(Number(exchangeShipmentDraft.weightGrams));
    if (!Number.isFinite(weightGrams) || weightGrams < 500 || weightGrams > 30_000) {
      setExchangeShipmentError("Enter a packed parcel weight between 500 and 30,000 grams.");
      return;
    }
    if (!exchangePickupLocations.includes(exchangeShipmentDraft.pickupLocation)) {
      setExchangeShipmentError("Select the configured Delhivery pickup location.");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(exchangeShipmentDraft.pickupTime)) {
      setExchangeShipmentError("Enter a valid Delhivery pickup time.");
      return;
    }
    setBusyId(request.id);
    setExchangeShipmentError("");
    try {
      const response = await adminApiFetch("/admin/exchanges/delhivery/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: request.id,
          weightGrams,
          pickupLocation: exchangeShipmentDraft.pickupLocation,
          pickupTime: exchangeShipmentDraft.pickupTime,
        }),
      });
      const result = await response.json() as { request?: unknown; error?: string };
      if (!response.ok || !result.request) throw new Error(result.error || "Could not create the replacement shipment.");
      const parsed = parseRefundRequests(JSON.stringify([result.request]))[0];
      if (!parsed) throw new Error("The replacement shipment could not be read.");
      setRequests((current) => {
        const next = current.map((item) => item.id === parsed.id ? parsed : item);
        browserLocalStorage.setItem("fanzzy-refund-requests", JSON.stringify(next));
        return next;
      });
      window.dispatchEvent(new Event("fanzzy-refund-requests-updated"));
      setExchangeShipmentRequest(null);
      onNotify(parsed.exchangeShipment?.awb ? `Replacement shipment created · AWB ${parsed.exchangeShipment.awb}` : "Replacement shipment created.");
    } catch (error) {
      setExchangeShipmentError(error instanceof Error ? error.message : "Could not create the replacement shipment.");
    } finally {
      setBusyId(null);
    }
  };

  const renderOnlineRequest = (request: RefundRequest) => {
    const isExchange = request.requestType === "Exchange";
    const order = onlineOrders.find((candidate) => candidate.id === request.orderId);
    const razorpayPaymentId = order?.razorpayPaymentId?.trim() || "";
    const localTestRefundSimulation = order?.localTestOrder === true &&
      order.paymentMethod === "online" && order.paymentStatus === "paid" &&
      !razorpayPaymentId;
    const codOrder = order?.paymentMethod === "cod";
    const choices = order ? onlineRefundChoices(order) : [];
    const quantities = refundItemQuantities(request, choices);
    const requestedChoices = choices.filter((choice) => Boolean(quantities[choice.id]));
    let preview: OnlineRefundSelection[] | null = [];
    if (order && Object.keys(quantities).length) {
      try { preview = selectOnlineRefundItems(order, Object.entries(quantities).map(([orderItemId, quantity]) => ({ orderItemId, quantity: Number(quantity) }))); } catch { preview = null; }
    }
    const previewAmount = preview?.reduce((total, selection) => total + selection.refundAmount, 0) || 0;
    const savedSelections = request.selections?.length ? request.selections : request.selection ? [request.selection] : [];
    const exchangeDetails = request.exchangeDetails;

    return <article className="refund-request-card" key={request.id}>
      <div className="refund-request-card-head"><div><strong>{request.orderId}</strong><small>{request.id} · {isExchange ? "EXCHANGE" : "RETURN"} · {new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(request.createdAt))}</small></div><span className={`status-pill ${request.status.toLowerCase()}`}>{request.status}</span></div>
      <div className="refund-request-details">
        <div><small>Customer</small><strong>{request.customerName}</strong><span>{request.phone || "Phone not provided"}</span></div>
        <div><small>{savedSelections.length ? `Selected ${isExchange ? "exchange" : "return"}` : "Original order total"}</small><strong>{request.amount}</strong><span>{request.reason}</span></div>
      </div>
      {request.status === "Requested" && <div className="online-refund-item-picker">
        <p>{isExchange ? "Customer-selected products and quantities are shown below. Approve the exchange only after arranging the replacement." : "Customer-selected products and quantities are shown below. Review the request, then record the refund."}</p>
        {order && requestedChoices.length ? <div className="online-refund-line-picker">{requestedChoices.map((choice) => {
          const quantity = quantities[choice.id] || "";
          return <div className="online-refund-line" key={choice.id}>
            <span>{choice.productName}{choice.variantName ? ` · ${choice.variantName}` : ""}{choice.size ? ` · Size ${choice.size}` : ""} · {choice.quantity} bought</span>
            <strong>{quantity} requested</strong>
          </div>;
        })}</div> : <p className="return-alert return-alert-error">Customer-selected products could not be loaded. Approval is unavailable.</p>}
        {!isExchange && preview?.length ? <p className="online-refund-preview">Refund for {preview.map((selection) => `${selection.quantity} × ${selection.productName}`).join(", ")}: <strong>{formatAdminCurrency(preview.reduce((total, selection) => total + selection.refundAmount, 0))}</strong></p> : null}
        {!isExchange && (codOrder ? <p className="online-refund-preview">Cash on delivery return. After inspection, make the payout manually in RazorpayX {codPayoutModeLabel} and record its ID here.</p> : razorpayPaymentId ? <p className="online-refund-payment-id">Razorpay payment ID: <code>{razorpayPaymentId}</code></p> : localTestRefundSimulation ? <p className="online-refund-preview">Local test order: complete a simulated refund to verify return status and stock. Razorpay will not be contacted.</p> : <p className="return-alert return-alert-error">The original Razorpay payment ID is missing, so this refund cannot be sent through Razorpay.</p>)}
      </div>}
      {savedSelections.length > 0 && <p className="online-refund-preview">Selected {isExchange ? "exchange" : "return"}: {savedSelections.map((selection) => `${selection.quantity} × ${selection.productName}${selection.variantName ? ` · ${selection.variantName}` : ""}${selection.size ? ` · Size ${selection.size}` : ""}`).join(", ")}{isExchange ? "" : ` · ${formatAdminCurrency(savedSelections.reduce((total, selection) => total + selection.refundAmount, 0))}`}</p>}
      {isExchange && exchangeDetails && <section className="exchange-request-details">
        <div><small>Customer reason</small><strong>{exchangeDetails.reason}</strong>{exchangeDetails.reasonNote && <span>{exchangeDetails.reasonNote}</span>}</div>
        <div><small>Requested replacement</small><strong>{exchangeDetails.replacement ? [exchangeDetails.replacement.productName, exchangeDetails.replacement.variantName, exchangeDetails.replacement.size ? `Size ${exchangeDetails.replacement.size}` : ""].filter(Boolean).join(" · ") : "To be confirmed"}</strong>{exchangeDetails.replacement && <span>{exchangeDetails.replacement.stock} available when requested</span>}</div>
        {exchangeDetails.evidenceImages?.length ? <div className="exchange-evidence"><small>Customer images</small><span>{exchangeDetails.evidenceImages.map((image, index) => <a href={image} key={image} target="_blank" rel="noreferrer"><img src={localPreviewImageSource(image)} alt={`Customer exchange evidence ${index + 1}`} /></a>)}</span></div> : null}
      </section>}
      {isExchange && request.exchangeShipment && <section className="exchange-request-details">
        <div><small>Replacement shipment</small><strong>{request.exchangeShipment.awb || (request.exchangeShipment.status === "pending" ? "Creating shipment" : "Shipment needs attention")}</strong><span>{request.exchangeShipment.awb ? `Delhivery AWB · ${request.exchangeShipment.awb}` : request.exchangeShipment.error || "Awaiting a Delhivery AWB"}</span></div>
        <div><small>Live delivery status</small><strong>{request.exchangeShipment.liveStatus || (request.exchangeShipment.status === "created" ? "Manifested" : "Waiting")}</strong><span>{request.exchangeShipment.liveLocation || (request.exchangeShipment.pickupRequestStatus === "created" ? "Pickup scheduled" : request.exchangeShipment.pickupRequestError || "Tracking will update from Delhivery")}</span></div>
      </section>}
      {!isExchange && request.returnJourney && <section className="exchange-request-details" aria-label="Return progress">
        <div><small>Return ID</small><strong>{request.returnJourney.returnId}</strong><span>Dispatch deadline: {new Date(request.returnJourney.dispatchDeadline).toLocaleDateString("en-IN")}</span></div>
        <div><small>Courier</small><strong>{request.returnJourney.courierName || "Awaiting customer dispatch"}</strong><span>{request.returnJourney.trackingNumber || "Tracking number not submitted"}{request.returnJourney.dispatchedOn ? ` · Dispatched ${request.returnJourney.dispatchedOn}` : ""}</span></div>
        <div><small>Warehouse</small><strong>{request.returnJourney.inspectionResult === "accepted" ? "Inspection passed" : request.returnJourney.inspectionResult === "rejected" ? "Inspection failed" : request.returnJourney.receivedAt ? "Received, awaiting inspection" : request.returnJourney.shipmentVerifiedAt ? "Shipment verified" : "Awaiting shipment verification"}</strong></div>
      </section>}
      {!isExchange && request.status === "Approved" && <p className="online-refund-preview">
        {returnReadyForResolution(request.returnJourney)
          ? codOrder ? `Product received and checked. Make the payout manually in RazorpayX ${codPayoutModeLabel}, then record its ID.`
            : razorpayPaymentId ? "Product received and checked. Open the original payment in Razorpay, issue the refund there, then verify its refund ID here."
              : localTestRefundSimulation ? "Product received and checked. Complete the local simulated refund; Razorpay will not be contacted."
                : "Product received and checked, but the original Razorpay payment ID is missing."
          : request.returnJourney?.shipmentVerifiedAt
            ? "Tracking verified. Receive and inspect the returned product before issuing a refund."
            : "Approve the return and verify the customer's courier tracking before receiving the product."}
      </p>}
      {!isExchange && request.status === "Approved" && returnReadyForResolution(request.returnJourney) && !codOrder && Boolean(razorpayPaymentId) && (
        <form className="cancelled-order-refund-form" onSubmit={(event) => {
          event.preventDefault();
          void verifyReturnRefund(request, request.refundReference || returnRefundIds[request.id] || "");
        }}>
          <p>{request.refundReference
            ? "Razorpay has this refund. Check its status again after it finishes processing."
            : `Refund ${formatAdminCurrency(previewAmount)} to the original payment in Razorpay Dashboard, then enter its refund ID below.`}</p>
          <label>Razorpay payment ID<input type="text" readOnly value={razorpayPaymentId} onFocus={(event) => event.currentTarget.select()} /></label>
          <a className="module-primary" href={razorpayPaymentDashboardUrl(razorpayPaymentId)} target="_blank" rel="noopener noreferrer">Open payment in Razorpay ↗</a>
          <label>{request.refundReference ? "Razorpay refund ID" : "Refund ID from Razorpay"}
            <input type="text" autoComplete="off" placeholder="rfnd_..." value={request.refundReference || returnRefundIds[request.id] || ""}
              readOnly={Boolean(request.refundReference)}
              onChange={(event) => setReturnRefundIds((current) => ({ ...current, [request.id]: event.target.value }))} />
          </label>
          <button className="module-secondary" type="submit" disabled={busyId !== null || !(request.refundReference || returnRefundIds[request.id] || "").trim()}>
            {busyId === request.id ? "Checking refund…" : request.refundReference ? "Check Razorpay status" : "Verify Razorpay refund"}
          </button>
        </form>
      )}
      <div className="refund-request-actions">
        {request.status === "Requested" && (isExchange ? <><button className="module-primary" type="button" disabled={busyId !== null || !requestedChoices.length} onClick={() => openExchangeApproval(request)}>Review &amp; approve</button><button className="module-secondary" type="button" disabled={busyId !== null} onClick={() => void updateStatus(request, "Rejected")}>Reject</button></> : <><button className="module-primary" type="button" disabled={busyId !== null || !preview?.length} onClick={() => void updateStatus(request, "Approved")}>Approve return</button><button className="module-secondary" type="button" disabled={busyId !== null} onClick={() => void updateStatus(request, "Rejected")}>Reject</button></>)}
        {request.status === "Approved" && (isExchange ? request.exchangeShipment?.awb ? <span className="refund-request-closed">Replacement shipment created · Delhivery will update delivery automatically</span> : <><span className="refund-request-closed">Exchange approved · create the replacement shipment</span><button className="module-primary" type="button" disabled={busyId !== null || exchangePickupLoading || Boolean(exchangePickupConfigError)} onClick={() => openExchangeShipment(request)}>Create Delhivery replacement</button></> : !request.returnJourney ? <button className="module-primary" type="button" disabled={busyId !== null} onClick={() => void updateStatus(request, "Approved")}>Start return shipment</button> : request.returnJourney.inspectionResult === "rejected" ? <span className="refund-request-closed">Warehouse inspection failed · contact customer</span> : !request.returnJourney.trackingNumber ? <span className="refund-request-closed">Waiting for customer courier tracking</span> : !request.returnJourney.shipmentVerifiedAt ? <button className="module-primary" type="button" disabled={busyId !== null} onClick={() => void advanceReturn(request, "verify")}>Verify shipment and dispatch date</button> : !request.returnJourney.receivedAt ? <button className="module-primary" type="button" disabled={busyId !== null} onClick={() => void advanceReturn(request, "receive")}>Mark received by warehouse</button> : !request.returnJourney.inspectedAt ? <><button className="module-primary" type="button" disabled={busyId !== null} onClick={() => void advanceReturn(request, "accept")}>Inspection passed</button><button className="module-secondary" type="button" disabled={busyId !== null} onClick={() => void advanceReturn(request, "reject")}>Inspection failed</button></> : <>{(codOrder || localTestRefundSimulation) && <button className="module-primary" type="button" disabled={busyId !== null || (codOrder && !preview?.length)} onClick={() => codOrder ? void openCodRefund(request, previewAmount) : void updateStatus(request, "Refunded")}>{busyId === request.id ? "Processing…" : codOrder ? "Record manual payout" : "Complete local test refund"}</button>}</>)}
        {request.status === "Rejected" && <span className="refund-request-closed">No further action</span>}
        {request.status === "Delivered" && isExchange && <span className="refund-request-closed">Replacement delivered by Delhivery</span>}
        {request.status === "Refunded" && <span className="refund-request-closed">{isExchange ? "Exchange completed" : request.codPayout?.status === "manual_test_recorded" ? `Manual Test Mode payout recorded · ${request.codPayout.id}` : request.codPayout?.status === "manual_recorded" ? `Manual Live Mode payout recorded · ${request.codPayout.id}` : request.codPayout ? `RazorpayX payout processed · ${request.codPayout.id}` : "Refund completed"}</span>}
      </div>
    </article>;
  };

  return (
    <section className="panel module-workspace refund-requests-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">CUSTOMER CARE</p>
          <h2>Return &amp; refund requests</h2>
          <p>Review customer returns, issue online refunds, or process an in-store POS refund.</p>
        </div>
        <div className="module-summary refund-request-summary"><span><i className="status-light" />{requestedRequestCount} awaiting review</span><span>{visibleRequests.length} total request{visibleRequests.length === 1 ? "" : "s"}</span></div>
      </div>
      {!isExchangeWorkspace && <div className="refund-customer-options" role="tablist" aria-label="Customer type">
        <button className={customerType === "online" ? "module-primary" : "module-secondary"} type="button" role="tab" aria-selected={customerType === "online"} onClick={() => setCustomerType("online")}>Online customer{requestedRequestCount ? ` · ${requestedRequestCount} pending` : ""}</button>
        <button className={customerType === "walk-in" ? "module-primary" : "module-secondary"} type="button" role="tab" aria-selected={customerType === "walk-in"} onClick={() => setCustomerType("walk-in")}>Walk-in customer</button>
      </div>}
      {!isExchangeWorkspace && customerType === "walk-in" ? <>
        <div className="refund-request-notice"><strong>POS refund</strong><span>Search for the original POS sale, then record the returned item, inventory outcome, and refund payment details.</span></div>
        <PosRefundsWorkspace onNotify={onNotify} embedded />
      </> : <>
        <div className="refund-request-notice"><strong>Online returns</strong><span>After inspection, refund online payments in Razorpay Dashboard and verify the refund ID here. Make COD payouts manually in RazorpayX {codPayoutModeLabel}, then record the payout ID.</span></div>
        {loading ? <div className="refund-request-empty">Loading refund requests…</div> : visibleRequests.length ? <div className="refund-request-list">{visibleRequests.map(renderOnlineRequest)}</div> : <div className="refund-request-empty"><strong>No refund requests yet</strong><span>Requests from delivered customer orders will appear here.</span></div>}
      </>}
      {!loading && <section className="admin-refund-history refund-workspace-history" aria-labelledby="refund-workspace-history-title">
        <div className="report-detail-head"><div><p className="eyebrow">COMPLETED PAYMENTS</p><h3 id="refund-workspace-history-title">Refund history</h3><span>{refundHistory.length} Fanzzy-recorded refund{refundHistory.length === 1 ? "" : "s"} across online returns, cancellations, and POS</span></div></div>
        {refundHistory.length ? <div>{refundHistory.map((item) => <article key={item.id}>
          <div><strong>{item.orderId}</strong><small>{item.customerName} · {item.source} · {new Date(item.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small><span>{item.method}{item.reference ? ` · ${item.reference}` : ""}</span></div>
          <strong>{formatAdminCurrency(item.amount)}</strong>
        </article>)}</div> : <p className="admin-refund-history-empty">No completed refunds have been recorded.</p>}
      </section>}
      {codRefundPreview && (
        <div className="product-modal-backdrop exchange-approval-backdrop" onClick={closeCodRefund}>
          <section className="product-detail-card exchange-approval-modal" role="dialog" aria-modal="true" aria-labelledby="cod-refund-title" onClick={(event) => event.stopPropagation()}>
            <button className="product-modal-close" type="button" onClick={closeCodRefund} disabled={busyId === codRefundPreview.request.id} aria-label="Close COD refund">×</button>
            <div className="product-detail-copy">
              <p className="eyebrow">MANUAL RAZORPAYX {codPayoutModeLabel.toUpperCase()} PAYOUT</p>
              <h3 id="cod-refund-title">Record manual COD refund</h3>
              <p className="exchange-approval-intro">Open RazorpayX in {codPayoutModeLabel} and make the payout there. When its status is processed, enter the payout ID below. Fanzzy does not initiate the payout.</p>
              <div className="exchange-approval-reference">
                <span><small>Return request</small><strong>{codRefundPreview.request.id}</strong></span>
                <span><small>Original order</small><strong>{codRefundPreview.request.orderId}</strong></span>
                <span><small>Amount to return</small><strong>{formatAdminCurrency(codRefundPreview.amount)}</strong></span>
              </div>
              <a className="module-secondary manual-cod-dashboard-link" href="https://x.razorpay.com/auth" target="_blank" rel="noopener noreferrer">Open RazorpayX {codPayoutModeLabel} ↗</a>
              <form className="exchange-approval-form" onSubmit={(event) => { event.preventDefault(); void recordCodRefund(); }}>
                {codDestinationLoading ? <p className="exchange-approval-wide">Loading customer&apos;s payout destination…</p> : codDestination ? <div className="manual-cod-destination exchange-approval-wide">
                  <strong>Customer payout destination</strong>
                  {codDestination.destination.method === "UPI"
                    ? <CopyablePayoutDetail label="UPI ID" value={codDestination.destination.upiId} />
                    : <><CopyablePayoutDetail label="Account holder" value={codDestination.destination.holderName} /><CopyablePayoutDetail label="Account number" value={codDestination.destination.accountNumber} /><CopyablePayoutDetail label="IFSC" value={codDestination.destination.ifsc} /></>}
                  {codDestination.payoutId && <p>Recorded payout: <code>{codDestination.payoutId}</code> · {codDestination.status}</p>}
                </div> : <p className="exchange-approval-wide">Waiting for the customer to save a UPI ID or bank account in My orders.</p>}
                <label className="exchange-approval-wide">Processed payout ID
                  <input required pattern="pout_[A-Za-z0-9]{6,}" autoComplete="off" placeholder="pout_..." value={codPayoutId} onChange={(event) => setCodPayoutId(event.target.value)} />
                </label>
                <label className="cod-refund-check exchange-approval-wide"><input type="checkbox" checked={codProcessedConfirmed} onChange={(event) => setCodProcessedConfirmed(event.target.checked)} /><span>I verified this payout is processed in RazorpayX {codPayoutModeLabel}.</span></label>
                {codRefundError && <p className="exchange-approval-error" role="alert">{codRefundError}</p>}
                <div className="product-detail-actions exchange-approval-actions">
                  <button className="module-secondary" type="button" disabled={busyId === codRefundPreview.request.id} onClick={closeCodRefund}>Cancel</button>
                  <button className="module-primary" type="submit" disabled={busyId === codRefundPreview.request.id || !codProcessedConfirmed || !codDestination || !codPayoutId.trim()}>{busyId === codRefundPreview.request.id ? "Recording…" : "Record manual refund"}</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
      {exchangeApprovalRequest && (
        <div className="product-modal-backdrop exchange-approval-backdrop" onClick={closeExchangeApproval}>
          <section
            className="product-detail-card exchange-approval-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="exchange-approval-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              type="button"
              onClick={closeExchangeApproval}
              disabled={busyId === exchangeApprovalRequest.id}
              aria-label="Close exchange approval"
            >
              ×
            </button>
            <div className="product-detail-copy">
              <p className="eyebrow">EXCHANGE APPROVAL</p>
              <h3 id="exchange-approval-title">Confirm replacement details</h3>
              <p className="exchange-approval-intro">Check or update the recipient details before approving this exchange. These changes apply only to the replacement fulfilment and do not alter the original order.</p>
              <div className="exchange-approval-reference">
                <span><small>Exchange request</small><strong>{exchangeApprovalRequest.id}</strong></span>
                <span><small>Original order</small><strong>{exchangeApprovalRequest.orderId}</strong></span>
                <span><small>Customer reason</small><strong>{exchangeApprovalRequest.reason}</strong></span>
              </div>
              {exchangeApprovalRequest.exchangeDetails?.replacement && <p className="exchange-approval-replacement">Requested replacement: <strong>{[exchangeApprovalRequest.exchangeDetails.replacement.productName, exchangeApprovalRequest.exchangeDetails.replacement.variantName, exchangeApprovalRequest.exchangeDetails.replacement.size ? `Size ${exchangeApprovalRequest.exchangeDetails.replacement.size}` : ""].filter(Boolean).join(" · ")}</strong></p>}
              <form
                className="exchange-approval-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void approveExchange();
                }}
              >
                <label>
                  Recipient name <span>*</span>
                  <input value={exchangeDeliveryDraft.recipientName} onChange={(event) => setExchangeDeliveryDraft((current) => ({ ...current, recipientName: event.target.value }))} autoComplete="name" />
                </label>
                <label>
                  Mobile number <span>*</span>
                  <input value={exchangeDeliveryDraft.phone} onChange={(event) => setExchangeDeliveryDraft((current) => ({ ...current, phone: event.target.value }))} autoComplete="tel" inputMode="tel" />
                </label>
                <label>
                  Email address
                  <input value={exchangeDeliveryDraft.email} onChange={(event) => setExchangeDeliveryDraft((current) => ({ ...current, email: event.target.value }))} autoComplete="email" type="email" />
                </label>
                <label className="exchange-approval-wide">
                  Replacement delivery address
                  <textarea value={exchangeDeliveryDraft.address} onChange={(event) => setExchangeDeliveryDraft((current) => ({ ...current, address: event.target.value }))} rows={3} />
                </label>
                <label className="exchange-approval-wide">
                  Fulfilment notes
                  <textarea value={exchangeDeliveryDraft.notes} onChange={(event) => setExchangeDeliveryDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Optional instructions for pickup or replacement delivery" rows={2} />
                </label>
                {exchangeApprovalError && <p className="exchange-approval-error" role="alert">{exchangeApprovalError}</p>}
                <div className="product-detail-actions exchange-approval-actions">
                  <button className="module-secondary" type="button" disabled={busyId === exchangeApprovalRequest.id} onClick={closeExchangeApproval}>Cancel</button>
                  <button className="module-primary" type="submit" disabled={busyId === exchangeApprovalRequest.id}>{busyId === exchangeApprovalRequest.id ? "Approving…" : "Approve exchange"}</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
      {exchangeShipmentRequest && (
        <div className="product-modal-backdrop exchange-approval-backdrop" onClick={closeExchangeShipment}>
          <section
            className="product-detail-card exchange-approval-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="exchange-shipment-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button className="product-modal-close" type="button" onClick={closeExchangeShipment} disabled={busyId === exchangeShipmentRequest.id} aria-label="Close replacement shipment">
              ×
            </button>
            <div className="product-detail-copy">
              <p className="eyebrow">DELHIVERY REPLACEMENT</p>
              <h3 id="exchange-shipment-title">Create replacement shipment</h3>
              <p className="exchange-approval-intro">This creates a separate Delhivery AWB for the replacement. Its live courier status will automatically complete the exchange when Delhivery marks it delivered.</p>
              <div className="exchange-approval-reference">
                <span><small>Exchange request</small><strong>{exchangeShipmentRequest.id}</strong></span>
                <span><small>Original order</small><strong>{exchangeShipmentRequest.orderId}</strong></span>
                <span><small>Replacement</small><strong>{exchangeShipmentRequest.exchangeDetails?.replacement?.size ? `Size ${exchangeShipmentRequest.exchangeDetails.replacement.size}` : exchangeShipmentRequest.exchangeDetails?.replacement?.productName || "To be confirmed"}</strong></span>
              </div>
              <form className="exchange-approval-form" onSubmit={(event) => { event.preventDefault(); void createExchangeShipment(); }}>
                <label>
                  Packed parcel weight <span>*</span>
                  <input type="number" min="500" max="30000" step="1" inputMode="numeric" value={exchangeShipmentDraft.weightGrams} onChange={(event) => setExchangeShipmentDraft((current) => ({ ...current, weightGrams: event.target.value }))} />
                </label>
                <label>
                  Delhivery pickup location <span>*</span>
                  <select value={exchangeShipmentDraft.pickupLocation} onChange={(event) => setExchangeShipmentDraft((current) => ({ ...current, pickupLocation: event.target.value }))} disabled={exchangePickupLoading}>
                    <option value="">{exchangePickupLoading ? "Loading locations…" : "Select pickup location"}</option>
                    {exchangePickupLocations.map((location) => <option key={location} value={location}>{location}</option>)}
                  </select>
                </label>
                <label>
                  Pickup time <span>*</span>
                  <input type="time" step="60" value={exchangeShipmentDraft.pickupTime} onChange={(event) => setExchangeShipmentDraft((current) => ({ ...current, pickupTime: event.target.value }))} />
                </label>
                {exchangePickupConfigError && <p className="exchange-approval-error" role="alert">{exchangePickupConfigError}</p>}
                {exchangeShipmentError && <p className="exchange-approval-error" role="alert">{exchangeShipmentError}</p>}
                <div className="product-detail-actions exchange-approval-actions">
                  <button className="module-secondary" type="button" disabled={busyId === exchangeShipmentRequest.id} onClick={closeExchangeShipment}>Cancel</button>
                  <button className="module-primary" type="submit" disabled={busyId === exchangeShipmentRequest.id || exchangePickupLoading || Boolean(exchangePickupConfigError)}>{busyId === exchangeShipmentRequest.id ? "Creating…" : "Create Delhivery shipment"}</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function OrdersWorkspace({
  onNotify,
  searchQuery = "",
}: {
  onNotify: (message: string) => void;
  searchQuery?: string;
}) {
  const [orders, setOrders] = useState<OrderRecord[]>(adminOrders);
  const localOrderView = resolveLocalOrderView({ environment: process.env.NEXT_PUBLIC_FANZZY_ENV,
    mode: process.env.NEXT_PUBLIC_FANZZY_DATA_MODE, view: process.env.NEXT_PUBLIC_FANZZY_LOCAL_ORDER_VIEW,
    pathname: typeof window === "undefined" ? "" : window.location.pathname,
    search: typeof window === "undefined" ? "" : window.location.search });
  const copiedLiveOrdersOnly = isLocalTestPreview && localOrderView === "copied-live-only";
  const includesLocalTestOrders = isLocalTestPreview && localOrderView === "all-local-orders";
  const [filter, setFilter] = useState<OrderDateFilter>(copiedLiveOrdersOnly || includesLocalTestOrders ? "all-time" : "this-month");
  const [statusFilter, setStatusFilter] = useState<OrderStatusFilter>("all");
  const [fromDate, setFromDate] = useState(() => `${reportDateKey(new Date()).slice(0, 8)}01`);
  const [toDate, setToDate] = useState(() => reportDateKey(new Date()));
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);
  const [deliveryDateDraft, setDeliveryDateDraft] = useState("");
  const [deliveryDateMax, setDeliveryDateMax] = useState("");
  const [printingBillId, setPrintingBillId] = useState<string | null>(null);
  const [enlargedOrderImage, setEnlargedOrderImage] = useState<{ src: string; alt: string } | null>(null);
  const [phone, setPhone] = useState("");
  const [lastOrdersSync, setLastOrdersSync] = useState<Date | null>(null);
  const [ordersSyncError, setOrdersSyncError] = useState("");
  const [refundRequests, setRefundRequests] = useState<RefundRequest[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<Array<{ id: string; name: string; sku: string; category: string; stock: number; price: number; cost: number; status: string; image: string; variants: ProductVariant[] }>>([]);
  const [orderItemDraft, setOrderItemDraft] = useState({ productId: "", variantName: "", quantity: "1", price: "" });
  const [shipmentWeight, setShipmentWeight] = useState("");
  const [shipmentWeightError, setShipmentWeightError] = useState("");
  const [shipmentCreating, setShipmentCreating] = useState(false);
  const [delhiveryPickupLocations, setDelhiveryPickupLocations] = useState<string[]>([]);
  const [delhiveryConfigError, setDelhiveryConfigError] = useState("");
  const [delhiveryLocationLabels, setDelhiveryLocationLabels] = useState<Record<string, string>>({});
  const [delhiveryLocationsLoading, setDelhiveryLocationsLoading] = useState(true);
  const [delhiveryConfigRevision, setDelhiveryConfigRevision] = useState(0);
  const [shipmentPickupLocation, setShipmentPickupLocation] = useState("");
  const [shipmentPickupTime, setShipmentPickupTime] = useState("");
  const selectedOrderRefunds = selectedOrder ? refundRequests.filter((request) => request.orderId === selectedOrder.id && request.status === "Refunded") : [];

  useEffect(() => {
    let active = true;
    const loadRefundHistory = async () => {
      const remote = await fetchStoreSetting("refundRequests");
      const stored = remote.value || browserLocalStorage.getItem("fanzzy-refund-requests");
      if (active) setRefundRequests(parseRefundRequests(stored));
    };
    const refresh = () => { void loadRefundHistory().catch(() => undefined); };
    void loadRefundHistory().catch(() => undefined);
    const unsubscribe = subscribeToStoreSetting("refundRequests", refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("fanzzy-refund-requests-updated", refresh);
    return () => { active = false; unsubscribe(); window.removeEventListener("storage", refresh); window.removeEventListener("fanzzy-refund-requests-updated", refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    setDelhiveryLocationsLoading(true);
    void adminApiFetch("/admin/delhivery/config", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { pickupLocations?: string[]; pickupLocationDetails?: Array<{ name: string; address: string; city: string; state: string; pincode: string }>; defaultPickupTime?: string; configurationError?: string; error?: string };
        if (!response.ok) throw new Error(result.error || "Could not load Delhivery pickup settings");
        if (!active) return;
        const locations = Array.isArray(result.pickupLocations) ? result.pickupLocations.filter(Boolean) : [];
        setDelhiveryPickupLocations(locations);
        setDelhiveryLocationLabels(Object.fromEntries((result.pickupLocationDetails || []).map(location => [location.name, [location.name, [location.address, location.city, location.state, location.pincode].filter(Boolean).join(", ")].filter(Boolean).join(" — ")])));
        setDelhiveryConfigError(result.configurationError || (locations.length ? "" : "No Delhivery pickup warehouse is configured. Add the registered warehouse in the server shipping settings."));
        setShipmentPickupLocation((current) => locations.includes(current) ? current : locations[0] || "");
        setShipmentPickupTime((current) => current || result.defaultPickupTime || "11:00");
      })
      .catch((error) => {
        if (active) setDelhiveryConfigError(error instanceof Error ? error.message : "Could not load Delhivery pickup settings");
      })
      .finally(() => { if (active) setDelhiveryLocationsLoading(false); });
    return () => { active = false; };
  }, [delhiveryConfigRevision]);

  useEffect(() => {
    let syncInFlight = false;
    const syncOrders = async (recoverCapturedPayments = false) => {
      if (syncInFlight) return;
      syncInFlight = true;
      try {
      // Recover captured payments even when the customer's browser callback was interrupted.
      if (recoverCapturedPayments) {
        await adminApiFetch("/razorpay/sync-payments", { method: "POST" }).catch(() => undefined);
      }
      const localOrders: OrderRecord[] = [];
      if (!isLocalTestPreview) {
        try {
          const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-orders"));
          const parsed = stored ? JSON.parse(stored) as OrderRecord[] : [];
          if (Array.isArray(parsed)) parsed.forEach((order) => {
            const normalized = normalizeOrderRecordForDisplay(order);
            if (normalized && !isDemoOrder(normalized) && hasConfirmedPayment(normalized)) localOrders.push(normalized);
          });
        } catch {
          browserLocalStorage.removeItem(dataCacheKey("fanzzy-orders"));
        }
      }
      // Show locally cached orders only while the first live request is loading.
      // Do not replace an already rendered list on every polling cycle.
      if (localOrders.length) setOrders((current) => current.length ? current : localOrders);
      const remote = await fetchStoreOrders<OrderRecord>();
      if (remote.error) {
        setOrdersSyncError("Live order storage is unavailable. Records may be incomplete.");
      } else {
        setOrdersSyncError("");
      }
      // The shared record is written newest-first. Keep that order as the
      // primary ordering and append only local records not yet synced.
      const merged = new Map<string, OrderRecord>();
      remote.data?.forEach((order) => {
        const normalized = normalizeOrderRecordForDisplay(order);
        if (normalized && !isDemoOrder(normalized) && hasConfirmedPayment(normalized)) merged.set(normalized.id, normalized);
      });
      if (remote.error || remote.data === null) localOrders.forEach((order) => { if (!merged.has(order.id)) merged.set(order.id, order); });
      const nextOrders = Array.from(merged.values());
      setOrders((current) => orderListsEqual(current, nextOrders) ? current : nextOrders);
      const [catalog, variantsRemote] = await Promise.all([fetchCatalogProducts(), fetchStoreSetting("productVariants")]);
      let variantsMap: Record<string, ProductVariant[]> = {};
      if (variantsRemote.value) {
        try {
          const parsed = JSON.parse(variantsRemote.value) as Record<string, ProductVariant[]>;
          if (parsed && typeof parsed === "object") variantsMap = parsed;
        } catch {
          variantsMap = {};
        }
      }
      if (!catalog.error && catalog.data) {
        const nextCatalogProducts = catalog.data.filter((product) => !isDemoProduct(product)).map((product) => ({
          id: product.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          name: product.name,
          sku: product.sku,
          category: product.category,
          stock: product.stock,
          price: product.price,
          cost: Number(product.cost) || 0,
          status: product.status,
          image: product.image || adminPlaceholderImage,
          variants: Array.isArray(variantsMap[product.sku]) ? variantsMap[product.sku].map((variant, index) => ({ ...variant, name: variant.name || `Option ${index + 1}` })) : [],
        }));
        setCatalogProducts((current) => JSON.stringify(current) === JSON.stringify(nextCatalogProducts) ? current : nextCatalogProducts);
      }
      if (!remote.error) setLastOrdersSync((current) => current && Date.now() - current.getTime() < 30_000 ? current : new Date());
      } catch {
        setOrdersSyncError("Live order storage is unavailable. Records may be incomplete.");
      } finally {
        syncInFlight = false;
      }
    };
    const syncLiveOrders = () => { void syncOrders(false); };
    // Render the current orders immediately. Payment recovery is useful, but
    // it should not block the order workspace from opening.
    void syncOrders(false);
    void adminApiFetch("/razorpay/sync-payments", { method: "POST" })
      .then(() => syncOrders(false))
      .catch(() => undefined);
    // Realtime is the fast path; poll every two seconds as a reliable fallback
    // so a successful payment appears even if replication notifications lag.
    const liveOrderTimer = window.setInterval(syncLiveOrders, 2000);
    const unsubscribeFromLiveOrders = subscribeToStoreSetting("orders", syncLiveOrders);
    window.addEventListener("storage", syncLiveOrders);
    window.addEventListener("fanzzy-orders-updated", syncLiveOrders);
    return () => {
      window.clearInterval(liveOrderTimer);
      unsubscribeFromLiveOrders();
      window.removeEventListener("storage", syncLiveOrders);
      window.removeEventListener("fanzzy-orders-updated", syncLiveOrders);
    };
  }, []);

  const delhiveryOrderKey = useMemo(() => orders.filter((order) => orderNeedsDelivery(order) && order.delhiveryAwb).map((order) => `${order.id}::${order.delhiveryAwb}`).sort().join("|"), [orders]);

  useEffect(() => {
    if (!delhiveryOrderKey) return;
    let active = true;
    const orderWaybills = delhiveryOrderKey.split("|").map((value) => {
      const [id, waybill] = value.split("::");
      return { id, waybill };
    });
    const refreshTracking = async () => {
      const updates = await Promise.all(orderWaybills.map(async ({ id, waybill }) => {
        try {
          const response = await adminApiFetch("/delhivery/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId: id, waybill }), cache: "no-store" });
          if (!response.ok) return null;
          const body = await response.json() as { tracking?: { status?: string; statusType?: string; statusDate?: string; location?: string; scans?: DelhiveryScan[] } };
          return body.tracking ? { id, tracking: body.tracking } : null;
        } catch {
          return null;
        }
      }));
      if (!active) return;
      const byOrder = new Map(updates.filter((update): update is NonNullable<typeof update> => Boolean(update)).map((update) => [update.id, update.tracking]));
      if (!byOrder.size) return;
      const trackedAt = new Date().toISOString();
      setOrders((current) => current.map((order) => {
        const tracking = byOrder.get(order.id);
        if (!tracking) return order;
        return { ...order, delhiveryLiveStatus: tracking.status || order.delhiveryLiveStatus, delhiveryLiveStatusType: tracking.statusType || order.delhiveryLiveStatusType, delhiveryLiveStatusDate: tracking.statusDate || order.delhiveryLiveStatusDate, delhiveryLiveLocation: tracking.location || order.delhiveryLiveLocation, delhiveryScans: tracking.scans?.length ? tracking.scans : order.delhiveryScans, delhiveryLastTrackedAt: trackedAt };
      }));
    };
    void refreshTracking();
    const trackingTimer = window.setInterval(() => { void refreshTracking(); }, 60_000);
    return () => {
      active = false;
      window.clearInterval(trackingTimer);
    };
  }, [delhiveryOrderKey]);

  useEffect(() => {
    if (!selectedOrder) return;
    const refreshed = orders.find((order) => order.id === selectedOrder.id);
    if (!refreshed) return;
    const selectedTracking = [selectedOrder.status, selectedOrder.cancelledAt, selectedOrder.cancellationReason, selectedOrder.cancellationDescription, JSON.stringify(selectedOrder.cancellationRecords), selectedOrder.refundStatus, selectedOrder.delhiveryAwb, selectedOrder.delhiveryShipmentStatus, selectedOrder.delhiveryWeightGrams, selectedOrder.delhiveryLiveStatus, selectedOrder.delhiveryLastTrackedAt].join("|");
    const refreshedTracking = [refreshed.status, refreshed.cancelledAt, refreshed.cancellationReason, refreshed.cancellationDescription, JSON.stringify(refreshed.cancellationRecords), refreshed.refundStatus, refreshed.delhiveryAwb, refreshed.delhiveryShipmentStatus, refreshed.delhiveryWeightGrams, refreshed.delhiveryLiveStatus, refreshed.delhiveryLastTrackedAt].join("|");
    if (selectedTracking !== refreshedTracking) setSelectedOrder(refreshed);
  }, [orders, selectedOrder?.id]);

  const persistOrders = async (next: OrderRecord[]) => {
    setOrders(next);
    browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(next));
    // Retain pending payments while an admin updates an order.
    const remote = await fetchStoreOrders<OrderRecord>();
    if (remote.error) return remote.error;
    const allOrders = new Map<string, OrderRecord>();
    remote.data?.forEach((order) => { if (order?.id) allOrders.set(order.id, order); });
    next.forEach((order) => allOrders.set(order.id, order));
    return saveStoreOrders(Array.from(allOrders.values()));
  };

  const filteredOrders = useMemo(() => {
    const current = new Date();
    const latestDate = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`;
    const latest = new Date(`${latestDate}T00:00:00`);
    let from = "0000-01-01";
    let to = latestDate;
    if (filter === "today") from = latestDate;
    if (filter === "this-week") {
      const weekStart = new Date(latest);
      const day = weekStart.getDay();
      weekStart.setDate(weekStart.getDate() - (day === 0 ? 6 : day - 1));
      from = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, "0")}-${String(weekStart.getDate()).padStart(2, "0")}`;
    }
    if (filter === "this-month") from = latestDate.slice(0, 8) + "01";
    if (filter === "custom") {
      from = fromDate || "0000-01-01";
      to = toDate || latestDate;
    }
    if (from > to) [from, to] = [to, from];
    return orders
      .filter((order) => {
        const orderDate = String(order.date || "").slice(0, 10);
        const matchesDate = orderDate >= from && orderDate <= to;
        const matchesStatus = statusFilter === "all" || orderListStatus(order) === statusFilter;
        return matchesDate && matchesStatus && matchesAdminOrderSearch(order, searchQuery);
      })
      // Keep a deterministic newest-first order so polling cannot reshuffle
      // same-day rows when the remote array arrives in a different order.
      .sort((left, right) => {
        const dateOrder = String(right.date || "").slice(0, 10).localeCompare(String(left.date || "").slice(0, 10));
        if (dateOrder) return dateOrder;
        const createdOrder = String(right.createdAt || "").localeCompare(String(left.createdAt || ""));
        return createdOrder || String(right.id || "").localeCompare(String(left.id || ""));
      });
  }, [orders, filter, fromDate, searchQuery, statusFilter, toDate]);

  const formatOrderDate = (value: string) => {
    const date = new Date(`${String(value || "").slice(0, 10)}T00:00:00`);
    if (Number.isNaN(date.getTime())) return "Date unavailable";
    return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
  };
  const formatOrderTime = (value?: string) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(date);
  };
  const openOrder = (order: OrderRecord, today: string) => {
    setSelectedOrder(order);
    setDeliveryDateDraft(today);
    setDeliveryDateMax(today);
    setPhone(typeof order.phone === "string" ? order.phone : "");
    setShipmentWeight(order.delhiveryWeightGrams ? String(order.delhiveryWeightGrams) : "");
    setShipmentPickupLocation(order.delhiveryPickupLocation || delhiveryPickupLocations[0] || "");
    setShipmentPickupTime(order.delhiveryPickupRequestTime?.slice(0, 5) || shipmentPickupTime || "11:00");
    setShipmentWeightError("");
    setOrderItemDraft({ productId: "", variantName: "", quantity: "1", price: "" });
  };
  const getOrderedProduct = (item: NonNullable<OrderRecord["items"]>[number]) => {
    const itemName = (item.productName || item.name.split(" · ")[0]).trim().toLowerCase();
    return catalogProducts.find((product) => product.id === item.productId || product.sku === item.productId || product.name.trim().toLowerCase() === itemName);
  };
  const getOrderedItemDisplayName = (item: NonNullable<OrderRecord["items"]>[number], product?: { name: string }) => {
    const productName = item.productName?.trim() || product?.name.trim() || item.name.split(" · ")[0].trim();
    const size = item.size || item.name.match(/(?:^| · )Size (.+)$/i)?.[1] || "";
    const variant = item.variantName || (item.name.includes(" · ") ? item.name.split(" · ").slice(1).filter((part) => !/^Size /i.test(part)).join(" · ") : "");
    return [productName, variant, size ? `Size ${size}` : ""].filter(Boolean).join(" · ");
  };
  const draftProduct = catalogProducts.find((product) => product.id === orderItemDraft.productId);
  const addMissingOrderItem = () => {
    if (!selectedOrder || !draftProduct) return onNotify("Choose the ordered product first");
    const quantity = Math.max(1, Math.floor(Number(orderItemDraft.quantity) || 1));
    const variant = draftProduct.variants.find((candidate) => candidate.name === orderItemDraft.variantName);
    const price = orderItemDraft.price.trim() || `₹${draftProduct.price.toLocaleString("en-IN")}`;
    const item = {
      productId: draftProduct.id,
      productName: draftProduct.name,
      name: `${draftProduct.name}${variant?.name ? ` · ${variant.name}` : ""}`,
      quantity,
      price,
      image: draftProduct.image,
      variantName: variant?.name,
      variantImage: variant?.image,
    };
    const updated = { ...selectedOrder, items: [...(selectedOrder.items || []), item] };
    setSelectedOrder(updated);
    void persistOrders(orders.map((order) => order.id === updated.id ? updated : order));
    setOrderItemDraft({ productId: "", variantName: "", quantity: "1", price: "" });
    onNotify(`${item.name} added to ${updated.id}`);
  };
  const restoreOrderDetailsFromRazorpay = async () => {
    if (!selectedOrder?.razorpayPaymentId) return onNotify("No Razorpay payment is linked to this order");
    try {
      const response = await adminApiFetch("/razorpay/restore-order-details", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ razorpayPaymentId: selectedOrder.razorpayPaymentId }),
      });
      const result = await response.json() as { error?: string; address?: string | null; phone?: string | null; email?: string | null };
      if (!response.ok) throw new Error(result.error || "Could not restore the payment details");
      const updated = {
        ...selectedOrder,
        address: result.address || selectedOrder.address,
        phone: result.phone || selectedOrder.phone,
        email: result.email || selectedOrder.email,
      };
      setSelectedOrder(updated);
      setPhone(updated.phone);
      await persistOrders(orders.map((order) => order.id === updated.id ? updated : order));
      onNotify(`Delivery details restored for ${updated.id}`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Could not restore the payment details");
    }
  };
  const createDelhiveryShipment = async () => {
    if (!selectedOrder || !orderNeedsDelivery(selectedOrder) || shipmentCreating) return;
    const weightGrams = Math.round(Number(shipmentWeight));
    if (!Number.isFinite(weightGrams) || weightGrams < 500 || weightGrams > 30_000) {
      setShipmentWeightError("Enter a packed parcel weight between 500 and 30,000 grams.");
      return;
    }
    if (!delhiveryPickupLocations.includes(shipmentPickupLocation)) {
      setShipmentWeightError("Select the configured Delhivery pickup location.");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(shipmentPickupTime)) {
      setShipmentWeightError("Enter a valid Delhivery pickup time.");
      return;
    }
    setShipmentWeightError("");
    setShipmentCreating(true);
    try {
      const response = await adminApiFetch("/admin/delhivery/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: selectedOrder.id, weightGrams, pickupLocation: shipmentPickupLocation, pickupTime: shipmentPickupTime }),
      });
      const result = await response.json() as { order?: OrderRecord; error?: string };
      if (!response.ok || !result.order) throw new Error(result.error || "Could not create the Delhivery shipment");
      const normalized = normalizeOrderRecordForDisplay(result.order);
      if (!normalized) throw new Error("The updated shipment could not be read");
      setSelectedOrder(normalized);
      setOrders((current) => current.map((order) => order.id === normalized.id ? normalized : order));
      onNotify(normalized.delhiveryAwb ? `Delhivery AWB ${normalized.delhiveryAwb} created` : normalized.delhiveryShipmentError || "Delhivery shipment creation needs attention");
    } catch (error) {
      setShipmentWeightError(error instanceof Error ? error.message : "Could not create the Delhivery shipment");
    } finally {
      setShipmentCreating(false);
    }
  };
  const downloadBill = async (order: OrderRecord) => {
    if (printingBillId) return;
    setPrintingBillId(order.id);
    onNotify(`Opening print options for ${order.id}…`);
    try {
      const printed = await printOrderBill(order);
      onNotify(printed ? `Print window opened for bill ${order.id}` : "Printing failed: allow popups and try again");
    } catch {
      onNotify("Printing failed: allow popups and try again");
    } finally {
      setPrintingBillId(null);
    }
  };
  const saveOrder = () => {
    if (!selectedOrder) return;
    const normalizedPhone = sanitizePhoneInput(phone);
    if (normalizedPhone && !isValidPhoneNumber(normalizedPhone)) {
      onNotify("Enter a valid customer WhatsApp number with 7 to 15 digits");
      return false;
    }
    const updated = { ...selectedOrder, phone: normalizedPhone };
    persistOrders(
      orders.map((order) => (order.id === updated.id ? updated : order)),
    );
    setSelectedOrder(null);
    onNotify(`${updated.id} saved`);
    return true;
  };
  const updateOrderStatus = async (status: OrderStatus) => {
    if (!selectedOrder || statusSaving) return;
    const previousOrders = orders;
    const previousOrder = orders.find((order) => order.id === selectedOrder.id) || selectedOrder;
    const updated = { ...selectedOrder, status,
      deliveredAt: status === "Delivered" ? selectedOrder.deliveredAt || new Date().toISOString() : selectedOrder.deliveredAt };
    setSelectedOrder(updated);
    setStatusSaving(true);
    try {
      const error = await persistOrders(
        orders.map((order) => (order.id === updated.id ? updated : order)),
      );
      if (error) {
        setOrders(previousOrders);
        browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(previousOrders));
        setSelectedOrder(previousOrder);
        onNotify(`Could not save status: ${error.message}`);
        return;
      }
      onNotify(`${updated.id} marked ${status}`);
    } catch (error) {
      setOrders(previousOrders);
      browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(previousOrders));
      setSelectedOrder(previousOrder);
      onNotify(`Could not save status: ${error instanceof Error ? error.message : "Please try again."}`);
    } finally {
      setStatusSaving(false);
    }
  };
  const recordDeliveryDate = async () => {
    if (!selectedOrder || selectedOrder.status !== "Delivered" || selectedOrder.deliveredAt) return;
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const created = selectedOrder.createdAt || selectedOrder.date;
    const createdDay = created && Number.isFinite(Date.parse(created))
      ? new Date(Date.parse(created) + 330 * 60_000).toISOString().slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDateDraft) || deliveryDateDraft > today ||
        (createdDay && deliveryDateDraft < createdDay)) {
      onNotify("Choose the actual delivery date between the order date and today.");
      return;
    }
    const updated = { ...selectedOrder, deliveredAt: new Date(`${deliveryDateDraft}T12:00:00+05:30`).toISOString() };
    const next = orders.map((order) => order.id === updated.id ? updated : order);
    const error = await saveStoreOrders(next);
    if (error) {
      onNotify(error.message);
      return;
    }
    setOrders(next);
    setSelectedOrder(updated);
    browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(next));
    onNotify(`${updated.id} delivery date recorded`);
  };
  const sendWhatsApp = () => {
    if (!selectedOrder) return;
    if (!isValidPhoneNumber(phone)) {
      onNotify("Enter a valid customer WhatsApp number before sending");
      return;
    }
    const digits = phone.replace(/\D/g, "");
    if (!saveOrder()) return;
    const message = `Hello ${selectedOrder.customerName}, this is fanZZy regarding order ${selectedOrder.id}. Current status: ${selectedOrder.status}. Order total: ${selectedOrder.total}.`;
    window.open(
      `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  return (
    <section className="panel module-workspace orders-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">OPERATIONS</p>
          <h2>Orders</h2>
          <p>
            Review orders, update their status, and message customers manually.
          </p>
        </div>
        <div className="module-actions">
          <button
            className="module-primary"
            onClick={() => onNotify("Orders export started")}
          >
            Export orders
          </button>
        </div>
      </div>
      <div className="order-filter-bar">
        <div>
          <p className="eyebrow">DATE FILTER</p>
          <div
            className="order-date-presets"
            role="group"
            aria-label="Order date presets"
          >
            <button
              className={filter === "today" ? "active" : ""}
              onClick={() => setFilter("today")}
            >
              Today
            </button>
            <button
              className={filter === "this-week" ? "active" : ""}
              onClick={() => setFilter("this-week")}
            >
              This week
            </button>
            <button
              className={filter === "this-month" ? "active" : ""}
              onClick={() => setFilter("this-month")}
            >
              This month
            </button>
            <button
              className={filter === "all-time" ? "active" : ""}
              onClick={() => setFilter("all-time")}
            >
              All dates
            </button>
            <button
              className={filter === "custom" ? "active" : ""}
              onClick={() => setFilter("custom")}
            >
              Custom
            </button>
          </div>
        </div>
        {filter === "custom" && (
          <div className="order-date-fields">
            <label>
              From
              <input
                type="date"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
              />
            </label>
          </div>
        )}
        <label className="order-status-filter">
          Status
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as OrderStatusFilter)}>
            <option value="all">All statuses</option>
            <option value="Processing">Processing</option>
            <option value="Packed">Packed</option>
            <option value="Shipped">Shipped</option>
            <option value="Delivered">Delivered</option>
            <option value="Refunded">Refunded</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </label>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          {filteredOrders.length} orders found
          {copiedLiveOrdersOnly && " · Copied live orders only"}
          {includesLocalTestOrders && " · Includes local test orders"}
          {copiedLiveOrdersOnly && <a href="/admin?local-orders=all"> · Include local test orders</a>}
        </span>
        <span className={`orders-live-status${ordersSyncError ? " is-error" : ""}`} role={ordersSyncError ? "alert" : "status"}>
          <i className="status-light" />
          {ordersSyncError || `Live sync${lastOrdersSync ? ` · ${lastOrdersSync.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : " · connecting…"}`}
        </span>
        <span>
          {filter === "custom"
            ? `${fromDate || "Any date"} → ${toDate || "Any date"}`
            : filter
                .replace("this-", "This ")
                .replace("all-time", "All dates")
                .replace("today", "Today")}
        </span>
        {statusFilter !== "all" && <span>Status: {statusFilter}</span>}
      </div>
      <div className="order-list">
        {filteredOrders.map((order) => (
          <button key={order.id} onClick={() => openOrder(order, new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10))}>
            <span>
              <strong>{order.id}</strong>
              <small>{formatOrderDate(order.date)}{formatOrderTime(order.createdAt) ? ` · ${formatOrderTime(order.createdAt)}` : ""}</small>
              <small className="order-list-products">Customer ID: {order.userId || "Legacy / guest"} · {order.customerName}</small>
              <small className="order-list-products">{Array.isArray(order.items) ? order.items.map((rawItem, itemIndex) => { const item = normalizeOrderItemForDisplay(rawItem, itemIndex); return getOrderedItemDisplayName(item, getOrderedProduct(item)); }).join(", ") || "No saved item details" : "No saved item details"}</small>
               <small className="order-list-products">Payment: {orderPaymentLabel(order)}{order.paymentMethod === "cod" ? " · Pay on delivery" : order.paymentStatus === "paid" ? " · Paid" : " · Pending"} · Inventory: {order.inventoryAdjusted === true ? "Updated" : "Pending"}</small>
               <small className="order-list-products">Fulfilment: {orderFulfillmentLabel(order)}</small>
              {orderNeedsDelivery(order) && <small className="order-list-products">Delhivery: {order.delhiveryLiveStatus || (order.delhiveryAwb ? "Shipment created" : "Awaiting shipment")}</small>}
              {orderNeedsDelivery(order) && order.delhiveryAwb && <small className="order-list-products">Pickup: {order.delhiveryPickupRequestStatus === "created" ? `Scheduled${order.delhiveryPickupRequestId ? ` · ${order.delhiveryPickupRequestId}` : ""}` : order.delhiveryPickupRequestStatus === "covered" ? "Covered by an existing pickup" : order.delhiveryPickupRequestStatus === "pending" ? "Request in progress" : order.delhiveryPickupRequestStatus === "failed" ? "Pickup request failed" : "Waiting to schedule"}</small>}
            </span>
            <i className={`status-pill ${orderListStatus(order).toLowerCase().replaceAll(" ", "-")}`}>
              {orderListStatus(order)}
            </i>
            <b>{order.total}</b>
            <em>↗</em>
          </button>
        ))}
      </div>
      {filteredOrders.length === 0 && (
        <p className="empty-filter" role="status">{searchQuery.trim() ? "No orders match your search and selected filters." : "No orders found for these dates."}</p>
      )}
      {selectedOrder && (
        <div
          className="product-modal-backdrop"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="product-detail-card order-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-detail-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close order details"
              onClick={() => setSelectedOrder(null)}
            >
              ×
            </button>
            <div className="product-detail-copy">
              <p className="eyebrow">ORDER DETAILS</p>
              <h3 id="order-detail-title">{selectedOrder.id}</h3>
              <p className="product-detail-meta">
                {selectedOrder.customerName} ·{" "}
                {formatOrderDate(selectedOrder.date)}{formatOrderTime(selectedOrder.createdAt) ? ` · ${formatOrderTime(selectedOrder.createdAt)}` : ""} · {selectedOrder.total}
              </p>
              <section className="admin-refund-history">
                <p className="eyebrow">REFUND HISTORY</p>
                {selectedOrderRefunds.length ? <div>{selectedOrderRefunds.map((request) => {
                  const selections = request.selections?.length ? request.selections : request.selection ? [request.selection] : [];
                  return <article key={request.id}><div><strong>{request.amount}</strong><span>{selections.length ? selections.map((selection) => `${selection.quantity} × ${selection.productName}${selection.variantName ? ` · ${selection.variantName}` : ""}${selection.size ? ` · Size ${selection.size}` : ""}`).join(", ") : "Refund recorded"}</span><small>{request.id} · {formatOrderDate(request.updatedAt || request.createdAt)}</small></div><p>{request.reason}</p></article>;
                })}</div> : <p className="admin-refund-history-empty">No refunds have been recorded for this order.</p>}
              </section>
              <section className="admin-order-payment-summary" aria-label="Payment method used">
                <div>
                  <p className="eyebrow">PAYMENT METHOD USED</p>
                  <strong>{orderPaymentMethodDetail(selectedOrder)}</strong>
                </div>
                <div>
                  <p className="eyebrow">PAYMENT STATUS</p>
                  <span>{orderPaymentStatusDetail(selectedOrder)}{selectedOrder.codCharge ? ` · COD charge ${formatAdminCurrency(selectedOrder.codCharge)}` : ""}</span>
                </div>
                {(selectedOrder.razorpayPaymentId || selectedOrder.razorpayOrderId) && <div>
                  <p className="eyebrow">PAYMENT REFERENCE</p>
                  <span>{selectedOrder.razorpayPaymentId || selectedOrder.razorpayOrderId}</span>
                </div>}
              </section>
              {orderNeedsDelivery(selectedOrder) && <section className="admin-customer-details admin-delhivery-details">
                <p className="eyebrow">DELHIVERY SHIPMENT</p>
                {!selectedOrder.delhiveryAwb && delhiveryConfigError && <p className="admin-delhivery-weight-error" role="alert">{delhiveryConfigError}</p>}
                {selectedOrder.delhiveryAwb ? <>
                  <dl>
                    <div><dt>AWB</dt><dd>{selectedOrder.delhiveryAwb}</dd></div>
                    <div><dt>Packed weight</dt><dd>{selectedOrder.delhiveryWeightGrams ? `${selectedOrder.delhiveryWeightGrams.toLocaleString("en-IN")} g` : "Default weight used"}</dd></div>
                    <div><dt>Pickup location</dt><dd>{selectedOrder.delhiveryPickupLocation || "Configured Delhivery warehouse"}</dd></div>
                    <div><dt>Live status</dt><dd>{selectedOrder.delhiveryLiveStatus || (selectedOrder.delhiveryShipmentStatus === "created" ? "Manifested" : "Available")}</dd></div>
                    <div><dt>Pickup request</dt><dd>{selectedOrder.delhiveryPickupRequestStatus === "created" ? `Scheduled${selectedOrder.delhiveryPickupRequestId ? ` · ${selectedOrder.delhiveryPickupRequestId}` : ""}` : selectedOrder.delhiveryPickupRequestStatus === "covered" ? "Covered by an existing pickup" : selectedOrder.delhiveryPickupRequestStatus === "pending" ? "Request in progress" : selectedOrder.delhiveryPickupRequestStatus === "failed" ? "Pickup request failed" : "Waiting to schedule"}{selectedOrder.delhiveryPickupRequestDate && <small>{selectedOrder.delhiveryPickupRequestDate}{selectedOrder.delhiveryPickupRequestTime ? ` · ${selectedOrder.delhiveryPickupRequestTime}` : ""}</small>}{selectedOrder.delhiveryPickupRequestError && <small>{selectedOrder.delhiveryPickupRequestError}</small>}</dd></div>
                    {selectedOrder.delhiveryLiveLocation && <div><dt>Location</dt><dd>{selectedOrder.delhiveryLiveLocation}</dd></div>}
                    {selectedOrder.delhiveryLastTrackedAt && <div><dt>Last checked</dt><dd>{formatOrderTime(selectedOrder.delhiveryLastTrackedAt)}</dd></div>}
                  </dl>
                  <a className="module-secondary admin-delhivery-link" href={selectedOrder.delhiveryTrackingUrl || `https://www.delhivery.com/tracking?uniqueIdentifier=${encodeURIComponent(selectedOrder.delhiveryAwb)}`} target="_blank" rel="noreferrer">Open Delhivery tracking ↗</a>
                </> : <>
                  <p className="product-detail-meta">{selectedOrder.delhiveryShipmentStatus === "pending" ? "Shipment creation is in progress." : selectedOrder.delhiveryShipmentStatus === "failed" ? selectedOrder.delhiveryShipmentError || "Shipment creation needs attention before tracking can be shown." : "Pack the complete order, weigh the parcel, then create its Delhivery shipment."}</p>
                  <div className="admin-delhivery-weight-form">
                    <label htmlFor="delhivery-packed-weight">Packed parcel weight <span>grams · allowed range 500–30,000</span></label>
                    <input id="delhivery-packed-weight" type="number" min="500" max="30000" step="1" inputMode="numeric" value={shipmentWeight} onChange={(event) => { setShipmentWeight(event.target.value); if (shipmentWeightError) setShipmentWeightError(""); }} placeholder="e.g. 650" aria-describedby="delhivery-weight-range delhivery-weight-error" aria-invalid={Boolean(shipmentWeightError)} disabled={shipmentCreating || selectedOrder.delhiveryShipmentStatus === "pending"} />
                    <label htmlFor="delhivery-pickup-location">Delhivery pickup location <span>Existing registered warehouse</span></label>
                    <DelhiveryPickupSelect value={shipmentPickupLocation} locations={delhiveryPickupLocations} labels={delhiveryLocationLabels} loading={delhiveryLocationsLoading} onRefresh={() => setDelhiveryConfigRevision(value => value + 1)} onChange={(value) => { setShipmentPickupLocation(value); if (shipmentWeightError) setShipmentWeightError(""); }} disabled={shipmentCreating || selectedOrder.delhiveryShipmentStatus === "pending"} />
                    <label htmlFor="delhivery-pickup-time">Pickup time <span>India time</span></label>
                    <input id="delhivery-pickup-time" type="time" step="60" value={shipmentPickupTime} onChange={(event) => { setShipmentPickupTime(event.target.value); if (shipmentWeightError) setShipmentWeightError(""); }} disabled={shipmentCreating || selectedOrder.delhiveryShipmentStatus === "pending"} />
                    <button className="module-primary admin-delhivery-create-button" type="button" onClick={() => void createDelhiveryShipment()} disabled={shipmentCreating || delhiveryLocationsLoading || selectedOrder.delhiveryShipmentStatus === "pending" || !delhiveryPickupLocations.length || Boolean(delhiveryConfigError)}>{shipmentCreating || selectedOrder.delhiveryShipmentStatus === "pending" ? "Creating shipment…" : "Create Delhivery shipment"}</button>
                    <small id="delhivery-weight-range" className="admin-delhivery-weight-range">Use the total packed weight, including the product and packaging.</small>
                    <p id="delhivery-weight-error" className="admin-delhivery-weight-error" role="alert">{shipmentWeightError}</p>
                  </div>
                </>}
              </section>}
              {orderNeedsDelivery(selectedOrder) && selectedOrder.delhiveryAwb && (() => {
                const liveStatus = selectedOrder.delhiveryLiveStatus || (selectedOrder.delhiveryShipmentStatus === "created" ? "Ready to ship" : "Order received");
                const currentStage = delhiveryTimelineStageIndex(liveStatus);
                const scans = selectedOrder.delhiveryScans || [];
                return <section className="admin-customer-details admin-delhivery-timeline-card"><p className="eyebrow">LIVE DELIVERY TIMELINE</p><ol className="tracking-stage-list" aria-label="Delhivery delivery progress">{delhiveryTimelineStages.map((stage, index) => { const current = index === currentStage; const completed = index < currentStage; const scan = scans.find((candidate) => stage.match.test(`${candidate.status} ${candidate.instructions || ""}`)); const date = scan?.date || (current ? selectedOrder.delhiveryLiveStatusDate : index === 0 ? selectedOrder.delhiveryShipmentCreatedAt || selectedOrder.createdAt : index === 1 ? selectedOrder.delhiveryPickupRequestDate : ""); const detail = current ? index === 2 && selectedOrder.delhiveryLiveLocation ? `Moving through ${selectedOrder.delhiveryLiveLocation}.` : index === 3 ? "Your parcel is out for delivery today." : index === 4 ? "Your order has been delivered." : index === 1 ? "Pickup has been scheduled with Delhivery." : "Your parcel is being prepared." : completed ? "Completed" : "Waiting for update"; return <li className={`${completed ? "completed " : ""}${current ? "current" : "upcoming"}`} aria-current={current ? "step" : undefined} key={stage.key}><span className="tracking-stage-dot" /><div><strong>{stage.label}</strong><small>{detail}</small>{date && <time>{delhiveryTimelineDate(date)}</time>}</div></li>; })}</ol>{scans.length > 0 && <div className="tracking-scan-summary"><strong>Latest courier scan</strong><span>{scans[0].status}{scans[0].location ? ` · ${scans[0].location}` : ""}</span>{scans[0].date && <time>{delhiveryTimelineDate(scans[0].date)}</time>}</div>}</section>;
              })()}
              <section className="admin-customer-details"><p className="eyebrow">CUSTOMER &amp; ORDER IDS</p><dl><div><dt>Order ID</dt><dd>{selectedOrder.id}</dd></div><div className="admin-customer-account"><dt>Customer Account ID</dt><dd>{selectedOrder.userId || "Legacy / guest order"}</dd></div><div><dt>Name</dt><dd>{selectedOrder.customerName || "Not provided"}</dd></div><div><dt>Login mobile</dt><dd>{selectedOrder.userPhone || selectedOrder.phone || "Not provided"}</dd></div><div><dt>Email</dt><dd>{selectedOrder.email || selectedOrder.userEmail || "Not provided"}</dd></div><div><dt>WhatsApp</dt><dd>{selectedOrder.phone || "Not provided"}</dd></div><div><dt>Fulfilment</dt><dd>{selectedOrder.fulfillmentMethod === "pickup" ? `Pickup from ${selectedOrder.pickupHubName || "hub"}` : "Delivery"}</dd></div><div className="admin-customer-address"><dt>{selectedOrder.fulfillmentMethod === "pickup" ? "Pickup hub / place" : "Delivery address"}</dt><dd>{selectedOrder.fulfillmentMethod === "pickup" ? `${selectedOrder.pickupHubName || "Hub"} · ${selectedOrder.pickupHubPlace || selectedOrder.address || "Place not saved"}` : selectedOrder.address || "Not provided"}</dd></div></dl>{selectedOrder.razorpayPaymentId && <button className="module-secondary admin-restore-payment-details" type="button" onClick={() => void restoreOrderDetailsFromRazorpay()}>Restore delivery details from Razorpay</button>}</section>
              {Array.isArray(selectedOrder.items) && selectedOrder.items.length ? <section className="admin-order-items"><p className="eyebrow">ITEMS IN THIS ORDER · {selectedOrder.items.length} LINES</p><div>{selectedOrder.items.map((rawItem, itemIndex) => { const item = normalizeOrderItemForDisplay(rawItem, itemIndex); const product = getOrderedProduct(item); const displayName = getOrderedItemDisplayName(item, product); const size = item.size || item.name.match(/(?:^| · )Size (.+)$/i)?.[1] || ""; const variant = item.variantName || (item.name.includes(" · ") ? item.name.split(" · ").slice(1).filter((part) => !/^Size /i.test(part)).join(" · ") : ""); const promotion = item.promotion; const promotionRole = promotion?.role === "free" ? "FREE ITEM" : promotion?.role === "bundle" ? "BUNDLE ITEM" : "PAID ITEM"; const selectedVariant = size ? product?.variants.find((candidate) => String(candidate.size || candidate.name).trim().replace(/^size\s+/i, "").toLowerCase() === size.trim().replace(/^size\s+/i, "").toLowerCase()) : variant ? product?.variants.find((candidate) => candidate.name.trim().toLowerCase() === variant.trim().toLowerCase()) : undefined; const selectionStock = selectedVariant?.stock ?? product?.stock; const displayImage = item.variantImage || selectedVariant?.image || item.image || product?.image; const imageAlt = variant ? `${displayName} variant` : displayName; return <article key={`${selectedOrder.id}-${item.productId || item.name}-${variant}-${size}-${promotion?.groupId || "legacy"}-${itemIndex}`}><>{displayImage ? <button className="admin-order-image-button" type="button" onClick={() => setEnlargedOrderImage({ src: displayImage, alt: imageAlt })} aria-label={`Enlarge ${imageAlt}`}><img src={localPreviewImageSource(displayImage)} alt={imageAlt} /></button> : <span className="admin-order-item-placeholder" aria-hidden="true">✦</span>}</><span><strong>{displayName}</strong>{promotion && <small className={`admin-order-promotion ${promotion.role === "free" ? "is-free" : ""}`}>{promotionRole} · {promotion.label}</small>}{product ? <><small>{product.category} · SKU {product.sku}</small><small>Current {size ? `size ${size}` : variant ? "variant" : "product"} stock: {selectionStock} · {product.status}</small></> : <small>Product no longer in the catalog</small>}{variant && <small>Selected variant: {variant}{displayImage ? " · Variant image shown" : ""}</small>}{size && <small>Selected size: {size}</small>}{promotion && promotion.regularPrice !== promotion.linePrice && <small>Regular value: {formatAdminCurrency(promotion.regularPrice)} · Allocated price: {item.price}</small>}<em>Quantity ordered: {item.quantity}</em></span><b>{item.price}</b></article>; })}</div></section> : <section className="admin-order-items admin-order-item-repair"><p className="eyebrow">ADD MISSING ORDER DETAILS</p><p>This older paid order has no saved product information. Select the product and variant to restore its order record.</p><div className="admin-order-item-repair-fields"><label>Product<select value={orderItemDraft.productId} onChange={(event) => { const product = catalogProducts.find((candidate) => candidate.id === event.target.value); setOrderItemDraft({ productId: event.target.value, variantName: "", quantity: "1", price: product ? `₹${product.price.toLocaleString("en-IN")}` : "" }); }}><option value="">Select product</option>{catalogProducts.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}</select></label>{draftProduct?.variants.length ? <label>Variant<select value={orderItemDraft.variantName} onChange={(event) => setOrderItemDraft((current) => ({ ...current, variantName: event.target.value }))}><option value="">Select variant</option>{draftProduct.variants.map((variant, index) => <option key={`${variant.name}-${index}`} value={variant.name}>{variant.name || `Option ${index + 1}`}</option>)}</select></label> : null}<label>Quantity<input type="number" min="1" value={orderItemDraft.quantity} onChange={(event) => setOrderItemDraft((current) => ({ ...current, quantity: event.target.value }))} /></label><label>Price<input value={orderItemDraft.price} onChange={(event) => setOrderItemDraft((current) => ({ ...current, price: event.target.value }))} placeholder="₹0" /></label></div>{draftProduct && <div className="admin-order-item-repair-preview">{orderItemDraft.variantName && draftProduct.variants.find((variant) => variant.name === orderItemDraft.variantName)?.image ? <img src={localPreviewImageSource(draftProduct.variants.find((variant) => variant.name === orderItemDraft.variantName)?.image)} alt="Selected variant preview" /> : draftProduct.image ? <img src={localPreviewImageSource(draftProduct.image)} alt="Selected product preview" /> : null}<span>{orderItemDraft.variantName ? `Selected variant: ${orderItemDraft.variantName}` : "Select a variant if applicable"}</span></div>}<button className="module-primary" type="button" onClick={addMissingOrderItem}>Add to this order</button></section>}
              {(selectedOrder.status === "Cancelled" || selectedOrder.cancellationRecords?.length) && (
                <section className="admin-customer-details admin-cancellation-details">
                  <p className="eyebrow">CANCELLATION DETAILS</p>
                  <dl>
                    <div>
                      <dt>Reason</dt>
                      <dd>{selectedOrder.cancellationReason || "Not recorded"}</dd>
                    </div>
                    <div>
                      <dt>Requested by</dt>
                      <dd>
                        {selectedOrder.cancelledBy === "customer"
                          ? "Customer"
                          : selectedOrder.cancelledBy === "admin"
                            ? "Admin"
                            : "Not recorded"}
                      </dd>
                    </div>
                    <div>
                      <dt>Cancelled on</dt>
                      <dd>
                        {selectedOrder.cancelledAt
                          ? delhiveryTimelineDate(selectedOrder.cancelledAt)
                          : "Not recorded"}
                      </dd>
                    </div>
                    <div>
                      <dt>Refund status</dt>
                      <dd>{selectedOrder.refundStatus || "Not applicable"}</dd>
                    </div>
                    {selectedOrder.cancellationDescription && (
                      <div className="admin-customer-address">
                        <dt>Customer description</dt>
                        <dd>{selectedOrder.cancellationDescription}</dd>
                      </div>
                    )}
                    {selectedOrder.cancellationRecords?.length ? (
                      <div className="admin-customer-address">
                        <dt>Cancelled items</dt>
                        <dd>
                          {selectedOrder.cancellationRecords.map((record) => {
                            const itemNames = record.itemIndexes
                              .map((index) => selectedOrder.items?.[index])
                              .filter((item): item is OrderItem => Boolean(item))
                              .map((item) => item.productName || item.name);
                            return `${record.fullOrder ? "Full order" : itemNames.join(", ") || "Selected items"} · ${formatAdminCurrency(record.refundAmount)} · ${record.refundStatus}`;
                          }).join(" | ")}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </section>
              )}
              <div className="order-status-editor">
                <label>
                  Status
                  <select
                    value={selectedOrder.status}
                    disabled={statusSaving}
                    onChange={(event) => void updateOrderStatus(event.target.value as OrderStatus)}
                  >
                    <option>Processing</option>
                    <option>Packed</option>
                    <option>Shipped</option>
                    <option>Delivered</option>
                    <option>Cancelled</option>
                  </select>
                </label>
                {selectedOrder.status === "Delivered" && !selectedOrder.deliveredAt && (
                  <div className="admin-delivery-date-repair">
                    <label>Actual delivery date
                      <input type="date" value={deliveryDateDraft}
                        max={deliveryDateMax}
                        onChange={(event) => setDeliveryDateDraft(event.target.value)} />
                    </label>
                    <button className="module-secondary" type="button" onClick={() => void recordDeliveryDate()}>
                      Record delivery date
                    </button>
                  </div>
                )}
              </div>
              <label className="order-whatsapp-field">
                Customer WhatsApp number
                <input
                  type="tel"
                  value={phone}
                  inputMode="tel"
                  autoComplete="tel"
                  aria-invalid={phone.length > 0 && !isValidPhoneNumber(phone)}
                  onChange={(event) => setPhone(sanitizePhoneInput(event.target.value))}
                  placeholder="e.g. +91 98765 43210"
                />
              </label>
              <p className="order-whatsapp-help">
                Save the number, then open WhatsApp to send the message
                manually.
              </p>
              <div className="product-detail-actions">
                <button
                  className="module-secondary order-detail-bill"
                  type="button"
                  disabled={printingBillId !== null}
                  aria-busy={printingBillId === selectedOrder.id}
                  onClick={() => void downloadBill(selectedOrder)}
                >
                  {printingBillId === selectedOrder.id ? "Printing…" : "Print bill ↗"}
                </button>
                <button className="module-primary" onClick={saveOrder}>
                  Save order
                </button>
                <button className="whatsapp-action" onClick={sendWhatsApp}>
                  Send WhatsApp ↗
                </button>
                <button
                  className="module-secondary"
                  onClick={() => setSelectedOrder(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {enlargedOrderImage && <div className="product-modal-backdrop admin-order-image-lightbox" onClick={() => setEnlargedOrderImage(null)}><div className="admin-order-image-lightbox-card" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" type="button" aria-label="Close enlarged product image" onClick={() => setEnlargedOrderImage(null)}>×</button><img src={localPreviewImageSource(enlargedOrderImage.src)} alt={enlargedOrderImage.alt} /></div></div>}
    </section>
  );
}

function OrdersRecoveryWorkspace({
  onNotify,
  onRetry,
  searchQuery = "",
}: {
  onNotify: (message: string) => void;
  onRetry: () => void;
  searchQuery?: string;
}) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const loadOrders = async () => {
      const remote = await fetchStoreOrders<unknown>();
      if (!active) return;
      const nextOrders = (remote.data || [])
        .map(normalizeOrderRecordForDisplay)
        .filter((order): order is OrderRecord => Boolean(order && !isDemoOrder(order) && hasConfirmedPayment(order)));
      setOrders(nextOrders);
      setError(remote.error ? "Live order storage is temporarily unavailable." : "");
      setLoading(false);
    };
    void loadOrders().catch(() => {
      if (!active) return;
      setError("Live order storage is temporarily unavailable.");
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const visibleOrders = orders.filter((order) => matchesAdminOrderSearch(order, searchQuery));

  return (
    <section className="panel module-workspace orders-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">OPERATIONS</p>
          <h2>Orders</h2>
          <p>Your orders are shown in safe recovery view while the detailed workspace reloads.</p>
        </div>
        <div className="module-actions">
          <button className="module-primary" type="button" onClick={onRetry}>Retry full workspace</button>
        </div>
      </div>
      <div className="orders-recovery-notice" role="status">
        <span>{error || "The detailed Orders view hit a display problem, so this safe list was opened instead."}</span>
        <button className="module-secondary" type="button" onClick={() => onNotify("Use Retry full workspace to return to the detailed order controls")}>About this view</button>
      </div>
      {loading ? <p className="empty-filter">Loading orders…</p> : visibleOrders.length ? <div className="order-list orders-recovery-list">
        {visibleOrders.map((order) => <div key={order.id}>
           <span>
             <strong>{order.id}</strong>
             <small>{order.date} · {order.customerName}</small>
             <small className="order-list-products">{order.items?.map((item) => item.name).join(", ") || "No saved item details"}</small>
             <small className="order-list-products">Payment: {orderPaymentLabel(order)}</small>
             <small className="order-list-products">Fulfilment: {orderFulfillmentLabel(order)}</small>
           </span>
          <i className={`status-pill ${orderListStatus(order).toLowerCase().replaceAll(" ", "-")}`}>{orderListStatus(order)}</i>
          <b>{order.total}</b>
        </div>)}
      </div> : <p className="empty-filter" role="status">{searchQuery.trim() ? "No orders match your search." : "No confirmed orders found."}</p>}
    </section>
  );
}

function HubWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [hubs, setHubs] = useState<PickupHub[]>(defaultPickupHubs);
  const [name, setName] = useState("");
  const [place, setPlace] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadHubs = async () => {
      const remote = await fetchStoreSetting("pickupHubs");
      const remoteHubs = remote.value ? parseAdminPickupHubs(remote.value) : [];
      const localHubs = parseAdminPickupHubs(browserLocalStorage.getItem("fanzzy-pickup-hubs"));
      const storedHubs = remoteHubs.length ? remoteHubs : localHubs;
      if (active && storedHubs.length) setHubs(storedHubs);
    };
    void loadHubs();
    return () => {
      active = false;
    };
  }, []);

  const persistHubs = async (next: PickupHub[]) => {
    const remoteError = await saveStoreSetting("pickupHubs", JSON.stringify(next));
    browserLocalStorage.setItem("fanzzy-pickup-hubs", JSON.stringify(next));
    window.dispatchEvent(new Event("fanzzy-pickup-hubs-updated"));
    onNotify(remoteError ? "Hubs saved locally; Supabase needs its tables" : "Pickup hubs updated on storefront");
  };

  const saveHub = () => {
    const trimmedName = name.trim();
    const trimmedPlace = place.trim();
    if (!trimmedName || !trimmedPlace) {
      onNotify("Enter the hub name and place");
      return;
    }
    const hub: PickupHub = {
      id: editingId || `hub-${Date.now()}`,
      name: trimmedName,
      place: trimmedPlace,
    };
    const next = editingId ? hubs.map((item) => item.id === editingId ? hub : item) : [...hubs, hub];
    setHubs(next);
    setName("");
    setPlace("");
    setEditingId(null);
    void persistHubs(next);
  };

  const editHub = (hub: PickupHub) => {
    setEditingId(hub.id);
    setName(hub.name);
    setPlace(hub.place);
  };

  const removeHub = (hub: PickupHub) => {
    if (!window.confirm(`Remove ${hub.name} as a pickup hub?`)) return;
    const next = hubs.filter((item) => item.id !== hub.id);
    setHubs(next);
    if (editingId === hub.id) {
      setEditingId(null);
      setName("");
      setPlace("");
    }
    void persistHubs(next);
  };

  return (
    <section className="panel module-workspace hub-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">ORDER FULFILMENT</p>
          <h2>Pickup hubs</h2>
          <p>Manage the locations customers can choose for free order pickup.</p>
        </div>
      </div>
      <div className="hub-form-card">
        <p className="eyebrow">{editingId ? "EDIT PICKUP HUB" : "ADD PICKUP HUB"}</p>
        <div className="hub-form">
          <label>Hub name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Fanzzy Koramangala Hub" /></label>
          <label>Place / address<input value={place} onChange={(event) => setPlace(event.target.value)} placeholder="e.g. 12th Main, Bengaluru" /></label>
          <div className="hub-form-actions">
            <button className="module-primary" type="button" onClick={saveHub}>{editingId ? "Save hub" : "Add hub"}</button>
            {editingId && <button className="module-secondary" type="button" onClick={() => { setEditingId(null); setName(""); setPlace(""); }}>Cancel</button>}
          </div>
        </div>
      </div>
      <div className="hub-list">
        {hubs.map((hub) => (
          <article className="hub-card" key={hub.id}>
            <div><p className="eyebrow">PICKUP LOCATION</p><h3>{hub.name}</h3><p>{hub.place}</p></div>
            <div className="hub-card-actions"><button className="module-secondary" type="button" onClick={() => editHub(hub)}>Edit</button><button className="module-secondary delete-action" type="button" onClick={() => removeHub(hub)}>Remove</button></div>
          </article>
        ))}
      </div>
      {!hubs.length && <div className="hub-empty">No pickup hubs added yet. Add one above to make pickup available at checkout.</div>}
      <div className="module-summary"><span><i className="status-light" />Pickup option</span><span>{hubs.length ? `${hubs.length} hub${hubs.length === 1 ? "" : "s"} available` : "Not available"}</span></div>
    </section>
  );
}

function DeliveryChargeWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [enabled, setEnabled] = useState(defaultDeliveryCharge.enabled);
  const [amount, setAmount] = useState(String(defaultDeliveryCharge.amount));
  const [freeAboveEnabled, setFreeAboveEnabled] = useState(false);
  const [freeAbove, setFreeAbove] = useState("999");

  useEffect(() => {
    let active = true;
    const loadDeliveryCharge = async () => {
      const remote = await fetchStoreSetting("deliveryCharge");
      const stored =
        remote.value || browserLocalStorage.getItem("fanzzy-delivery-charge");
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as {
          enabled?: boolean;
          amount?: number;
          freeAboveEnabled?: boolean;
          freeAbove?: number;
        };
        if (active) {
          setEnabled(parsed.enabled === true);
          setAmount(
            String(
              Number.isFinite(parsed.amount)
                ? parsed.amount
                : defaultDeliveryCharge.amount,
            ),
          );
          setFreeAboveEnabled(parsed.freeAboveEnabled === true);
          setFreeAbove(String(Number.isFinite(parsed.freeAbove) ? parsed.freeAbove : 999));
        }
      } catch {
        browserLocalStorage.removeItem("fanzzy-delivery-charge");
      }
    };
    void loadDeliveryCharge();
    return () => {
      active = false;
    };
  }, []);

  const saveDeliveryCharge = async () => {
    const nextAmount = Math.max(0, Number(amount) || 0);
    const nextFreeAbove = Math.max(0, Number(freeAbove) || 0);
    const value = JSON.stringify({ enabled, amount: nextAmount, freeAboveEnabled, freeAbove: nextFreeAbove });
    const remoteError = await saveStoreSetting("deliveryCharge", value);
    browserLocalStorage.setItem("fanzzy-delivery-charge", value);
    window.dispatchEvent(new Event("fanzzy-delivery-charge-updated"));
    onNotify(
      remoteError
        ? "Delivery charge saved locally; Supabase needs its tables"
        : "Delivery charge updated on storefront",
    );
  };

  return (
    <section className="panel module-workspace delivery-charge-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">CHECKOUT SETTINGS</p>
          <h2>Delivery charge</h2>
          <p>
            Choose whether a delivery fee appears in the customer’s bag and
            checkout summary.
          </p>
        </div>
        <div className="module-actions">
          <button className="module-primary" onClick={saveDeliveryCharge}>
            Save changes
          </button>
        </div>
      </div>
      <div className="delivery-charge-card">
        <div>
          <p className="eyebrow">DELIVERY FEE</p>
          <h3>
            {enabled
              ? "Delivery charge is enabled"
              : "Delivery is currently free"}
          </h3>
          <p>
            {enabled
              ? "Customers will see this fee added to their order total."
              : "No delivery fee will be added to customer orders."}
          </p>
        </div>
        <button
          className={`delivery-toggle ${enabled ? "enabled" : ""}`}
          role="switch"
          aria-checked={enabled}
          onClick={() => setEnabled((current) => !current)}
        >
          <span />
          {enabled ? "Enabled" : "Disabled"}
        </button>
      </div>
      <label className="delivery-amount-field">
        Charge amount
        <input
          type="number"
          min="0"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-label="Delivery charge amount"
        />
        <small>Displayed in INR on the storefront.</small>
      </label>
      <label className="settings-check delivery-threshold-toggle">
        <input type="checkbox" checked={freeAboveEnabled} onChange={(event) => setFreeAboveEnabled(event.target.checked)} />
        <span>Free delivery above an amount</span>
        <small>Orders at or above this amount will not be charged delivery.</small>
      </label>
      {freeAboveEnabled && <label className="delivery-amount-field">
        Free delivery above (₹)
        <input type="number" min="0" value={freeAbove} onChange={(event) => setFreeAbove(event.target.value)} aria-label="Free delivery threshold" />
        <small>Example: ₹999 means ₹999 and above get free delivery.</small>
      </label>}
      <div className="module-summary">
        <span>
          <i
            className={`status-light ${enabled ? "" : "delivery-off-light"}`}
          />
          {enabled ? "Live fee" : "No fee active"}
        </span>
        <span>
          {enabled
            ? `₹${(Number(amount) || 0).toLocaleString("en-IN")} per order`
            : "Free delivery"}
        </span>
      </div>
    </section>
  );
}

function HomepageWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [heroImages, setHeroImages] = useState(defaultHeroSlides);
  const [pendingImages, setPendingImages] = useState(defaultHeroSlides);
  const [pendingFiles, setPendingFiles] = useState<Array<File | null>>([
    null,
    null,
    null,
    null,
  ]);
  const [slideDuration, setSlideDuration] = useState(
    String(defaultHeroSlideDuration),
  );
  const [storeLogo, setStoreLogo] = useState("");
  const [pendingLogo, setPendingLogo] = useState("");
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);

  useEffect(() => {
    let active = true;
    const loadHeroImages = async () => {
      const remoteLogo = await fetchStoreSetting("storeLogo");
      const savedLogo = remoteLogo.error
        ? browserLocalStorage.getItem("fanzzy-store-logo")
        : remoteLogo.value;
      if (active) {
        setStoreLogo(savedLogo || "");
        setPendingLogo(savedLogo || "");
      }
      const remoteDuration = await fetchStoreSetting("heroSlideDuration");
      const storedDuration =
        remoteDuration.value ||
        browserLocalStorage.getItem("fanzzy-hero-slide-duration");
      if (active && storedDuration) {
        const parsedDuration = Number(storedDuration);
        if (Number.isFinite(parsedDuration))
          setSlideDuration(String(Math.min(30, Math.max(2, parsedDuration))));
      }
      const remoteSlides = await fetchStoreSetting("heroSlides");
      const storedSlides =
        remoteSlides.value || browserLocalStorage.getItem("fanzzy-hero-slides");
      if (storedSlides) {
        try {
          const parsed = JSON.parse(storedSlides);
          if (Array.isArray(parsed) && parsed.length) {
            const next = parsed
              .slice(0, 4)
              .map((value) => (typeof value === "string" ? value : ""));
            while (next.length < 4) next.push("");
            if (active) {
              setHeroImages(next);
              setPendingImages(next);
            }
            return;
          }
        } catch {
          browserLocalStorage.removeItem("fanzzy-hero-slides");
        }
      }
      const legacy = await fetchStoreSetting("heroImage");
      const storedLegacy =
        legacy.value || browserLocalStorage.getItem("fanzzy-hero-image");
      if (active && storedLegacy) {
        const next = [storedLegacy, ...defaultHeroSlides.slice(1)];
        setHeroImages(next);
        setPendingImages(next);
      }
    };
    void loadHeroImages();
    return () => {
      active = false;
    };
  }, []);

  const uploadHeroImage = (
    event: React.ChangeEvent<HTMLInputElement>,
    index: number,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setPendingFiles((current) =>
      current.map((value, fileIndex) => (fileIndex === index ? file : value)),
    );
    const reader = new FileReader();
    reader.onload = () =>
      setPendingImages((current) =>
        current.map((value, imageIndex) =>
          imageIndex === index ? String(reader.result) : value,
        ),
      );
    reader.readAsDataURL(file);
  };

  const removeHeroImage = (index: number) => {
    if (!pendingImages[index])
      return onNotify("There is no image in this slide");
    if (pendingImages.filter((image) => image.trim()).length <= 1)
      return onNotify("Keep at least one homepage image");
    setPendingImages((current) =>
      current.map((image, imageIndex) => (imageIndex === index ? "" : image)),
    );
    setPendingFiles((current) =>
      current.map((file, fileIndex) => (fileIndex === index ? null : file)),
    );
    onNotify(
      `Slide ${index + 1} image removed. Save changes to update the homepage.`,
    );
  };

  const uploadLogo = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    setPendingLogoFile(file);
    const reader = new FileReader();
    reader.onload = () => setPendingLogo(String(reader.result || ""));
    reader.readAsDataURL(file);
  };

  const saveLogo = async () => {
    let nextLogo = pendingLogo;
    if (pendingLogoFile) {
      const upload = await uploadStoreImage(pendingLogoFile, "homepage");
      if (upload.error || !upload.url) {
        onNotify("Could not upload the store logo. Choose a PNG, JPG or WebP image and try again.");
        return;
      }
      nextLogo = upload.url;
    }
    const logoError = await saveStoreSetting("storeLogo", nextLogo);
    if (logoError) {
      onNotify("Could not save the store logo. Please try again.");
      return;
    }
    if (nextLogo) browserLocalStorage.setItem("fanzzy-store-logo", nextLogo);
    else browserLocalStorage.removeItem("fanzzy-store-logo");
    window.dispatchEvent(new Event("fanzzy-store-logo-updated"));
    setStoreLogo(nextLogo);
    setPendingLogo(nextLogo);
    setPendingLogoFile(null);
    onNotify(nextLogo ? "Store logo updated" : "Default Fanzzy logo restored");
  };

  const saveHeroImage = async () => {
    const nextImages = [...pendingImages];
    let imageSavedLocally = false;
    for (let index = 0; index < pendingFiles.length; index += 1) {
      const file = pendingFiles[index];
      if (!file) continue;
      if (file) {
        try {
          nextImages[index] = await makeLocalImage(file);
        } catch {
          /* keep the preview */
        }
        if (isSupabaseReady) {
          const upload = await uploadStoreImage(file, "homepage");
          if (upload.error || !upload.url) {
            imageSavedLocally = true;
          } else {
            nextImages[index] = upload.url;
          }
        }
      }
    }
    const activeImages = nextImages.filter((image) => image.trim());
    if (!activeImages.length)
      return onNotify("Keep at least one homepage image");
    const remoteSlidesError = await saveStoreSetting(
      "heroSlides",
      JSON.stringify(nextImages),
    );
    const legacyError = await saveStoreSetting("heroImage", activeImages[0]);
    const nextDuration = Math.min(
      30,
      Math.max(2, Number(slideDuration) || defaultHeroSlideDuration),
    );
    const durationError = await saveStoreSetting(
      "heroSlideDuration",
      String(nextDuration),
    );
    browserLocalStorage.setItem(
      "fanzzy-hero-slides",
      JSON.stringify(nextImages),
    );
    browserLocalStorage.setItem("fanzzy-hero-image", activeImages[0]);
    browserLocalStorage.setItem(
      "fanzzy-hero-slide-duration",
      String(nextDuration),
    );
    window.dispatchEvent(new Event("fanzzy-hero-updated"));
    window.dispatchEvent(new Event("fanzzy-hero-slides-updated"));
    setHeroImages(nextImages);
    setPendingImages(nextImages);
    setPendingFiles([null, null, null, null]);
    setSlideDuration(String(nextDuration));
    onNotify(
      remoteSlidesError || legacyError || durationError
        ? "Slider saved locally; Supabase needs setup"
        : imageSavedLocally
          ? "Slider saved locally until storage is connected"
          : "Homepage slider updated",
    );
  };

  return (
    <section className="panel module-workspace homepage-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">CONTENT</p>
          <h2>Homepage builder</h2>
          <p>Manage the four full-screen images used by the hero slider.</p>
        </div>
        <div className="module-actions">
          <button
            className="module-secondary"
            onClick={() => window.location.assign("/")}
          >
            Preview homepage ↗
          </button>
          <button className="module-primary" onClick={saveHeroImage}>
            Save changes
          </button>
        </div>
      </div>
      <div className="homepage-logo-editor">
        <div>
          <p className="eyebrow">BRANDING</p>
          <h3>Store logo</h3>
          <p>The logo beside fanZZy in the customer storefront header.</p>
        </div>
        <div className="homepage-logo-controls">
          <div className="homepage-logo-preview">
            <img src={pendingLogo || "/fanzzy-mark.png"} alt="Store logo preview" />
          </div>
          <div className="homepage-logo-actions">
            <label className="hero-upload-button">
              Choose logo
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadLogo} />
            </label>
            <button type="button" className="hero-remove-button" disabled={!pendingLogo && !pendingLogoFile} onClick={() => {
              setPendingLogo("");
              setPendingLogoFile(null);
            }}>Use default logo</button>
            <button type="button" className="module-primary" onClick={saveLogo} disabled={!pendingLogoFile && pendingLogo === storeLogo}>Save logo</button>
            <small>{pendingLogoFile || pendingLogo !== storeLogo ? "Unsaved logo change" : pendingLogo ? "Current logo" : "Default Fanzzy logo"}</small>
          </div>
        </div>
      </div>
      <div className="homepage-slider-editor">
        {pendingImages.map((image, index) => (
          <div className="homepage-slide-editor" key={index}>
            <div className="homepage-hero-preview">
              {image ? (
                <img src={localPreviewImageSource(image)} alt={`Homepage slider image ${index + 1}`} />
              ) : (
                <span className="empty-hero-preview">No image selected</span>
              )}
            </div>
            <div className="homepage-hero-copy">
              <p className="eyebrow">SLIDE 0{index + 1}</p>
              <h3>Hero image {index + 1}</h3>
              <label className="hero-upload-button">
                Choose image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => uploadHeroImage(event, index)}
                />
              </label>
              <button
                className="hero-remove-button"
                onClick={() => removeHeroImage(index)}
                disabled={!image}
              >
                Remove image
              </button>
              <small>
                {!image
                  ? "No image selected"
                  : heroImages[index] === image
                    ? "Current image"
                    : "Unsaved image change"}
              </small>
            </div>
          </div>
        ))}
      </div>
      <div className="homepage-slider-duration">
        <label>
          Slide duration (seconds)
          <input
            type="number"
            min="2"
            max="30"
            step="0.1"
            value={slideDuration}
            onChange={(event) => setSlideDuration(event.target.value)}
            aria-label="Slide duration in seconds"
          />
          <small>Each image stays visible for this many seconds.</small>
        </label>
      </div>
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live storefront sync
        </span>
        <span>
          {pendingImages.filter((image) => image.trim()).length} active slides ·
          Right-sliding hero
        </span>
      </div>
    </section>
  );
}

type CategorySection = "normal" | "luxury";
type AdminCategory = {
  name: string;
  pieces: number;
  image: string;
  section: CategorySection;
};

const isLuxuryProductCategory = (category: string) => /\s*·\s*lx\s*$/i.test(category.trim());
const baseProductCategory = (category: string) => category.replace(/\s*·\s*lx\s*$/i, "").trim();
const productCategorySection = (
  productCategory: string,
  categories: Array<{ name: string; section?: CategorySection }>,
) => {
  if (isLuxuryProductCategory(productCategory)) return "luxury" as const;
  const categoryName = baseProductCategory(productCategory).toLowerCase();
  const matchingSections = new Set(
    categories
      .filter((category) => baseProductCategory(category.name).toLowerCase() === categoryName)
      .map((category) => category.section),
  );
  return matchingSections.size === 1 && matchingSections.has("luxury") ? "luxury" as const : "normal" as const;
};

const mergeCategoriesFromProducts = (
  categories: AdminCategory[],
  products: Array<{ category: string }>,
) => {
  const nextCategories = mergeCatalogCategories(categories);
  const identities = new Set(
    nextCategories.map((category) => `${baseProductCategory(category.name).toLowerCase()}::${category.section}`),
  );

  products.forEach((product) => {
    const productCategory = String(product.category || "").trim();
    const name = baseProductCategory(productCategory);
    if (!name) return;
    const section = productCategorySection(productCategory, nextCategories);
    const identity = `${name.toLowerCase()}::${section}`;
    if (identities.has(identity)) return;
    nextCategories.push({
      name,
      pieces: 0,
      image: defaultCategoryImages[name] || "",
      section,
    });
    identities.add(identity);
  });

  return inferLegacyCategorySections(nextCategories);
};

const categorySectionDetails: Array<{
  key: CategorySection;
  label: string;
  description: string;
}> = [
  {
    key: "normal",
    label: "Normal Category",
    description: "Everyday collections and core jewellery categories.",
  },
  {
    key: "luxury",
    label: "Luxury",
    description: "Premium collections with a more elevated edit.",
  },
];

// Older catalog snapshots may not contain this standalone luxury category,
// even though the storefront still exposes it as a supported filter.
const legacyLuxuryCategory: AdminCategory = {
  name: "Luxurious",
  pieces: 0,
  image: "",
  section: "luxury",
};
const legacyNormalNecklacesLCategory: AdminCategory = {
  name: "Necklaces L",
  pieces: 0,
  image: "",
  section: "normal",
};

const renamedProductCategory = (
  value: string,
  previousName: string,
  nextName: string,
  previousSection: CategorySection,
  nextSection: CategorySection,
) => {
  const previousBase = baseProductCategory(previousName);
  const nextBase = baseProductCategory(nextName);
  const previousValue = previousSection === "luxury" ? `${previousBase} · LX` : previousName.trim();
  const nextValue = nextSection === "luxury" ? `${nextBase} · LX` : nextName.trim();
  return value.trim().toLowerCase() === previousValue.toLowerCase() ? nextValue : value;
};

const updateLocalProductCategories = (
  previousName: string,
  nextName: string,
  previousSection: CategorySection,
  nextSection: CategorySection,
) => {
  const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
  if (!stored) return;
  try {
    const parsed = JSON.parse(stored) as Array<{ category?: unknown }>;
    if (!Array.isArray(parsed)) return;
    browserLocalStorage.setItem(dataCacheKey("fanzzy-products"), JSON.stringify(parsed.map((product) => ({
      ...product,
      category: typeof product.category === "string"
        ? renamedProductCategory(product.category, previousName, nextName, previousSection, nextSection)
        : product.category,
    }))));
  } catch {
    // Ignore an invalid local cache; the shared catalog remains authoritative.
  }
};

function CategoryWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [categoryProducts, setCategoryProducts] = useState<Array<{ category: string; vendorId?: string }> | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [addingSection, setAddingSection] = useState<CategorySection>("normal");
  const [name, setName] = useState("");
  const [categoryImage, setCategoryImage] = useState("");
  const [categoryFile, setCategoryFile] = useState<File | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<AdminCategory | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editImage, setEditImage] = useState("");
  const [editSection, setEditSection] = useState<CategorySection>("normal");
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  useEffect(() => {
    let active = true;
    const loadCategories = async () => {
      const [remote, productsRemote, shared] = await Promise.all([
        fetchCatalogCategories(),
        fetchCatalogProducts(),
        fetchStoreSetting("categoryCatalog"),
      ]);
      const allProducts = productsRemote.data || [];
      const fanzzyProducts = allProducts.filter((product) => !product.vendorId);
      const categoryKey = (name: string, section: CategorySection = "normal") => `${baseProductCategory(name).toLowerCase()}::${section}`;
      const fanzzyCategoryKeys = new Set(fanzzyProducts.map((product) => categoryKey(
        product.category,
        isLuxuryProductCategory(product.category) ? "luxury" : "normal",
      )));
      const vendorOnlyCategoryKeys = new Set(
        allProducts
          .filter((product) => product.vendorId)
          .map((product) => categoryKey(product.category, isLuxuryProductCategory(product.category) ? "luxury" : "normal"))
          .filter((key) => !fanzzyCategoryKeys.has(key)),
      );
      const isVendorOnlyCategory = (category: { name: string; section?: CategorySection }) => vendorOnlyCategoryKeys.has(categoryKey(category.name, category.section || "normal"));
      if (active) setCategoryProducts(fanzzyProducts);
      let localCategories: AdminCategory[] = [];
      let sharedCategories: AdminCategory[] = [];
      const stored = browserLocalStorage.getItem("fanzzy-categories");
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as Array<Partial<AdminCategory>>;
          if (Array.isArray(parsed)) {
            localCategories = parsed
              .filter((category) => typeof category.name === "string" && category.name.trim())
              .map((category): AdminCategory => ({
                name: category.name!.trim(),
                pieces: Number(category.pieces) || 0,
                section: category.section === "luxury" ? "luxury" : "normal",
                image: category.image || "",
              }))
              .filter((category) => !isVendorOnlyCategory(category));
          }
        } catch {
          browserLocalStorage.removeItem("fanzzy-categories");
        }
      }
      if (shared.value) {
        try {
          const parsed = JSON.parse(shared.value) as Array<Partial<AdminCategory>>;
          if (Array.isArray(parsed)) {
            sharedCategories = parsed
              .filter((category) => typeof category.name === "string" && category.name.trim())
              .map((category): AdminCategory => ({
                name: category.name!.trim(),
                pieces: Number(category.pieces) || 0,
                section: category.section === "luxury" ? "luxury" : "normal",
                image: category.image || "",
              }))
              .filter((category) => !isVendorOnlyCategory(category));
          }
        } catch {
          // Ignore an invalid shared snapshot and use the catalog table/local cache.
        }
      }
      if (active && !remote.error && remote.data) {
        const knownCategories = mergeCatalogCategories(sharedCategories, localCategories, [legacyNormalNecklacesLCategory, legacyLuxuryCategory]);
        const categoryIdentity = (name: string, section: CategorySection = "normal") => `${name.trim().toLowerCase()}::${section}`;
        const localCategoryByIdentity = new Map(knownCategories.map((category) => [categoryIdentity(category.name, category.section), category]));
        const localCategoryByExactName = new Map<string, AdminCategory | null>();
        knownCategories.forEach((category) => {
          const key = category.name.trim().toLowerCase();
          const previous = localCategoryByExactName.get(key);
          localCategoryByExactName.set(key, previous && previous.section !== category.section ? null : category);
        });
        const mapped = remote.data
          .map((category) => ({
            name: category.name,
            pieces: category.pieces,
            section: localCategoryByIdentity.get(categoryIdentity(category.name, category.section || "normal"))?.section || localCategoryByExactName.get(category.name.trim().toLowerCase())?.section || category.section || "normal",
            image:
              category.image ||
              defaultCategoryImages[category.name] ||
              "",
          }))
          .filter((category) => !isVendorOnlyCategory(category));
        const remoteIdentities = new Set(mapped.map((category) => categoryIdentity(category.name, category.section)));
        const nextCategories = mergeCategoriesFromProducts(
          inferLegacyCategorySections([...mapped, ...knownCategories.filter((category) => !remoteIdentities.has(categoryIdentity(category.name, category.section)))]),
          fanzzyProducts,
        );
        setCategories(nextCategories);
        persistCategories(nextCategories, false);
        return;
      }
      if (active) {
        const nextCategories = mergeCategoriesFromProducts(
          inferLegacyCategorySections([...sharedCategories, ...localCategories, legacyNormalNecklacesLCategory, legacyLuxuryCategory]),
          fanzzyProducts,
        );
        if (nextCategories.length) setCategories(nextCategories);
      }
    };
    void loadCategories();
    return () => {
      active = false;
      };
  }, []);
  const getCategoryPieceCount = (category: AdminCategory) => {
    if (!categoryProducts) return category.pieces;
    return categoryProducts.filter((product) =>
      baseProductCategory(product.category).toLowerCase() === baseProductCategory(category.name).toLowerCase() &&
      productCategorySection(product.category, categories) === category.section,
    ).length;
  };
  const saveCategory = async () => {
    if (!name.trim()) return onNotify("Category name is required");
    if (!isCategoryNameAvailable(categories, name)) return onNotify(`A category named ${name.trim()} already exists. Use Edit to update it.`);
    let nextImage = categoryImage;
    let imageSavedLocally = false;
    if (categoryFile) {
      try {
        nextImage = await makeLocalImage(categoryFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(categoryFile, "categories");
        if (upload.error || !upload.url) imageSavedLocally = true;
        else nextImage = upload.url;
      }
    }
    const category: AdminCategory = {
      name: name.trim(),
      pieces: 0,
      image: nextImage,
      section: addingSection,
    };
    const remoteError = await saveCatalogCategory(category);
    const nextCategories = [...categories, category];
    setCategories(nextCategories);
    persistCategories(nextCategories);
    setName("");
    setCategoryImage("");
    setCategoryFile(null);
    setIsAdding(false);
    onNotify(
      remoteError
        ? "Category saved locally; Supabase needs setup"
        : imageSavedLocally
          ? `${category.name} added; image saved locally until storage is connected`
          : `${category.name} category added`,
    );
  };
  const startEditingCategory = (category: AdminCategory) => {
    setSelectedCategory(category);
    setEditName(category.name);
    setEditImage(
      category.image ||
        defaultCategoryImages[category.name] ||
        "",
    );
    setEditSection(category.section || "normal");
    setEditImageFile(null);
    setIsEditing(true);
  };
  const saveCategoryEdit = async () => {
    if (!selectedCategory || !editName.trim())
      return onNotify("Category name is required");
    if (!isCategoryNameAvailable(categories, editName, selectedCategory)) return onNotify(`A category named ${editName.trim()} already exists. Use Edit to update it.`);
    let nextImage = editImage;
    let imageSavedLocally = false;
    if (editImageFile) {
      try {
        nextImage = await makeLocalImage(editImageFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(editImageFile, "categories");
        if (upload.error || !upload.url) imageSavedLocally = true;
        else nextImage = upload.url;
      }
    }
    const updatedCategory = {
      ...selectedCategory,
      name: editName.trim(),
      image: nextImage,
      section: editSection,
    };
    const remoteError = await renameCatalogCategory(
      selectedCategory.name,
      updatedCategory,
      selectedCategory.section,
    );
    const nextCategories = categories.map((category) =>
      category.name === selectedCategory.name && category.section === selectedCategory.section ? updatedCategory : category,
    );
    updateLocalProductCategories(selectedCategory.name, updatedCategory.name, selectedCategory.section, updatedCategory.section);
    setCategoryProducts((current) => current?.map((product) => ({
      ...product,
      category: renamedProductCategory(product.category, selectedCategory.name, updatedCategory.name, selectedCategory.section, updatedCategory.section),
    })) || current);
    setCategories(nextCategories);
    persistCategories(nextCategories);
    setSelectedCategory(updatedCategory);
    setEditImageFile(null);
    setIsEditing(false);
    onNotify(
      remoteError
        ? "Category saved locally; Supabase needs setup"
        : imageSavedLocally
          ? `${updatedCategory.name} updated; image saved locally until storage is connected`
          : `${updatedCategory.name} category updated`,
    );
  };
  const deleteCategory = async (category: AdminCategory) => {
    const productCount = getCategoryPieceCount(category);
    if (productCount > 0) return onNotify(`Cannot delete ${category.name} while ${productCount} product${productCount === 1 ? "" : "s"} use it. Move those products first.`);
    if (!window.confirm(`Delete ${category.name}?`)) return;
    const remoteError = await removeCatalogCategory(category.name);
    const nextCategories = categories.filter((item) => item.name !== category.name);
    setCategories(nextCategories);
    persistCategories(nextCategories);
    if (selectedCategory?.name === category.name) setSelectedCategory(null);
    onNotify(
      remoteError
        ? "Category deleted locally; Supabase needs its tables"
        : `${category.name} category deleted`,
    );
  };
  const chooseCategoryImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setCategoryFile(file);
    void makeLocalImage(file)
      .then(setCategoryImage)
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => setCategoryImage(String(reader.result));
        reader.readAsDataURL(file);
      });
  };
  const chooseEditCategoryImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setEditImageFile(file);
    void makeLocalImage(file)
      .then(setEditImage)
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => setEditImage(String(reader.result));
        reader.readAsDataURL(file);
      });
  };
  return (
    <section className="panel module-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">CATALOG</p>
          <h2>Categories</h2>
          <p>Keep collections easy to browse with clear category structure.</p>
        </div>
      </div>
      {isAdding && (
        <div
          className="product-modal-backdrop"
          onClick={() => setIsAdding(false)}
        >
          <div
            className="product-form-card product-modal-card category-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-category-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close add category form"
              onClick={() => setIsAdding(false)}
            >
              ×
            </button>
            <p className="eyebrow">NEW CATEGORY</p>
            <h3 id="add-category-title">Add a category</h3>
            <div className="product-image-upload category-image-upload">
              <img src={localPreviewImageSource(categoryImage)} alt="Category card preview" />
              <label>
                <strong>Upload category card image</strong>
                <small>JPG, PNG or WEBP · click to choose</small>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={chooseCategoryImage}
                />
              </label>
            </div>
            <div className="product-form-grid category-form-grid">
              <label>
                Category name
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Anklets"
                />
              </label>
              <label>
                Category section
                <select
                  value={addingSection}
                  onChange={(event) => setAddingSection(event.target.value as CategorySection)}
                >
                  {categorySectionDetails.map((section) => (
                    <option key={section.key} value={section.key}>{section.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="product-detail-actions">
              <button className="module-primary" onClick={saveCategory}>
                Save category
              </button>
              <button
                className="module-secondary"
                onClick={() => setIsAdding(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{categories.length} active categories</span>
      </div>
      <div className="category-sections">
        {categorySectionDetails.map((section) => {
          const sectionCategories = categories.filter((category) => category.section === section.key && !(section.key === "luxury" && category.name.trim().toLowerCase() === "rings"));
          return (
            <section className="category-section" key={section.key} aria-labelledby={`${section.key}-categories-title`}>
              <div className="category-section-heading">
                <div>
                  <p className="eyebrow">{section.key === "normal" ? "CORE COLLECTION" : "PREMIUM COLLECTION"}</p>
                  <h3 id={`${section.key}-categories-title`}>{section.label}</h3>
                  <p>{section.description}</p>
                </div>
                <button
                  className="module-primary"
                  onClick={() => {
                    setAddingSection(section.key);
                    setIsAdding(true);
                  }}
                >
                  + Add category
                </button>
              </div>
              <div className="module-list">
                {sectionCategories.map((category, index) => (
                  <div
                    key={`${category.name}-${index}`}
                    className={`category-list-row ${selectedCategory?.name === category.name ? "selected" : ""}`}
                  >
                    <div className="category-list-main">
                      <span className="module-row-number">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <strong>{category.name}</strong>
                      <small>{getCategoryPieceCount(category)} pieces</small>
                    </div>
                    <div className="product-row-actions">
                      <button
                        onClick={() => startEditingCategory(category)}
                        aria-label={`Edit ${category.name}`}
                        title="Edit category"
                      >
                        <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                      <button
                        className="delete-action"
                        onClick={() => deleteCategory(category)}
                        aria-label={`Delete ${category.name}`}
                        title="Delete category"
                      >
                        <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
                {!sectionCategories.length && <p className="category-section-empty">No categories yet. Add the first one to this section.</p>}
              </div>
            </section>
          );
        })}
      </div>
      {selectedCategory && isEditing && (
        <div className="product-form-card category-edit-card">
          <p className="eyebrow">EDIT CATEGORY</p>
          <h3>Edit {selectedCategory.name}</h3>
          <div className="product-image-upload category-image-upload">
            <img
              src={
                localPreviewImageSource(editImage ||
                defaultCategoryImages[selectedCategory.name] ||
                "")
              }
              alt="Category card preview"
            />
            <label>
              <strong>Upload category card image</strong>
              <small>JPG, PNG or WEBP · click to choose</small>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={chooseEditCategoryImage}
              />
            </label>
          </div>
          <div className="product-form-grid category-form-grid">
            <label>
              Category name
              <input
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
            </label>
            <label>
              Category section
              <select
                value={editSection}
                onChange={(event) => setEditSection(event.target.value as CategorySection)}
              >
                {categorySectionDetails.map((section) => (
                  <option key={section.key} value={section.key}>{section.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="product-detail-actions">
            <button className="module-primary" onClick={saveCategoryEdit}>
              Save changes
            </button>
            <button
              className="module-secondary"
              onClick={() => setIsEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

class OrdersWorkspaceBoundary extends Component<{
  onNotify: (message: string) => void;
  searchQuery?: string;
}, {
  hasError: boolean;
}> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Orders workspace failed to render", error, info);
  }

  render() {
    if (this.state.hasError) {
      return <OrdersRecoveryWorkspace onNotify={this.props.onNotify} onRetry={() => this.setState({ hasError: false })} searchQuery={this.props.searchQuery} />;
    }
    return <OrdersWorkspace onNotify={this.props.onNotify} searchQuery={this.props.searchQuery} />;
  }
}

const normalizeBarcodeValue = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

type PosCatalogSource = Omit<Partial<AdminProduct>, "price" | "cost" | "status"> & {
  price?: string | number;
  cost?: string | number;
  status?: string;
};
type PosCartSelection = {
  key: string;
  sku: string;
  productName: string;
  category: string;
  barcode?: string;
  image: string;
  price: string;
  stock: number;
  variantName?: string;
  size?: string;
};
type PosHeldBill = {
  id: string;
  heldAt: string;
  cart: Record<string, { selection: PosCartSelection; quantity: number }>;
  customerName: string;
  customerPhone: string;
  discountValue: string;
  posCouponCode: string;
  total: number;
  cartUnits: number;
  posExchange?: PosExchangeReceipt;
};
type PosRefundRecord = {
  id: string;
  orderId: string;
  customerName: string;
  amount: number;
  paymentMethod: PosPaymentMethod;
  reason: string;
  createdAt: string;
};

const posHeldBillsStorageKey = "fanzzy-pos-held-bills";
const posRefundsStorageKey = "fanzzy-pos-refunds";
const posSalesStorageKey = dataCacheKey("fanzzy-pos-sales");
const readPosHeldBills = (): PosHeldBill[] => {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(browserLocalStorage.getItem(posHeldBillsStorageKey) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((bill): bill is PosHeldBill => Boolean(bill) && typeof bill.id === "string" && typeof bill.heldAt === "string" && Boolean(bill.cart) && typeof bill.cart === "object").slice(0, 50)
      : [];
  } catch {
    return [];
  }
};
const persistPosHeldBills = (bills: PosHeldBill[]) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(posHeldBillsStorageKey, JSON.stringify(bills));
  } catch {
    // The counter remains usable when browser storage is unavailable.
  }
};
const readPosSales = (): OrderRecord[] => {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(browserLocalStorage.getItem(posSalesStorageKey) || "[]");
    return Array.isArray(parsed)
      ? parsed.map(normalizeOrderRecordForDisplay).filter((order): order is OrderRecord => Boolean(order && isRecordedPosSale(order))).slice(0, 100)
      : [];
  } catch {
    return [];
  }
};
const persistPosSales = async (orders: OrderRecord[]) => {
  if (typeof window === "undefined") return;
  try {
    browserLocalStorage.setItem(posSalesStorageKey, JSON.stringify(orders.slice(0, 100)));
    await flushBrowserStorage();
  } catch {
    // The shared order store remains the source of truth when browser storage is unavailable.
  }
};
const readPosRefundRecords = (value: string | null | undefined): PosRefundRecord[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.flatMap((record): PosRefundRecord[] => {
        if (!record || typeof record !== "object") return [];
        const candidate = record as Partial<PosRefundRecord>;
        const amount = Number(candidate.amount);
        return typeof candidate.id === "string" && typeof candidate.orderId === "string" && typeof candidate.createdAt === "string" &&
          (candidate.paymentMethod === "Cash" || candidate.paymentMethod === "UPI" || candidate.paymentMethod === "Card") &&
          Number.isFinite(amount) && amount > 0
          ? [{
              id: candidate.id,
              orderId: candidate.orderId,
              customerName: typeof candidate.customerName === "string" ? candidate.customerName : "Walk-in customer",
              amount,
              paymentMethod: candidate.paymentMethod,
              reason: typeof candidate.reason === "string" ? candidate.reason : "Customer refund",
              createdAt: candidate.createdAt,
            }]
          : [];
      }).slice(0, 200)
      : [];
  } catch {
    return [];
  }
};

export function PosWorkspace({
  onNotify,
  request = 0,
}: {
  onNotify: (message: string, durationMs?: number) => void;
  request?: number;
}) {
  const readOnlyPos = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "live-read-only";
  const posProductPlaceholderImage = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/fanzzy-mark.png`;
  const handlePosProductImageError = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    if (image.getAttribute("src") !== posProductPlaceholderImage) {
      image.classList.add("is-placeholder");
      image.setAttribute("src", posProductPlaceholderImage);
    }
  };
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [inputValue, setInputValue] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [posCategoryFilter, setPosCategoryFilter] = useState("All");
  const [cart, setCart] = useState<Record<string, { selection: PosCartSelection; quantity: number }>>({});
  const [lastProduct, setLastProduct] = useState<AdminProduct | null>(null);
  const [variantPickerProduct, setVariantPickerProduct] = useState<AdminProduct | null>(null);
  const [error, setError] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerNameRequired, setCustomerNameRequired] = useState(false);
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerPhoneInvalid, setCustomerPhoneInvalid] = useState(false);
  const [discountValue, setDiscountValue] = useState("");
  const [posPromotions, setPosPromotions] = useState<SalesPromotion[]>([]);
  const [posAgents, setPosAgents] = useState<CatalogAgent[]>([]);
  const [posMarketingRecords, setPosMarketingRecords] = useState<MarketingRecord[]>([]);
  const [posCouponCode, setPosCouponCode] = useState("");
  const [posCouponApplied, setPosCouponApplied] = useState(false);
  const [posPromotionTime, setPosPromotionTime] = useState(() => new Date());
  const [purchaseHistory, setPurchaseHistory] = useState<string[]>([]);
  const [historyAvailable, setHistoryAvailable] = useState(false);
  const [paymentPanelOpen, setPaymentPanelOpen] = useState(false);
  const [localBillPreviewOpen, setLocalBillPreviewOpen] = useState(false);
  const [localCartBarDismissed, setLocalCartBarDismissed] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("Cash");
  const [paymentMethodChosen, setPaymentMethodChosen] = useState(false);
  const [roundOffOverride, setRoundOffOverride] = useState<boolean | null>(null);
  const [splitCashAmount, setSplitCashAmount] = useState("");
  const [splitUpiAmount, setSplitUpiAmount] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const checkoutBusyRef = useRef(false);
  const [lastSale, setLastSale] = useState<OrderRecord | null>(null);
  const [saleCompleteOpen, setSaleCompleteOpen] = useState(false);
  const [pendingPosSale, setPendingPosSale] = useState<OrderRecord | null>(null);
  const [heldBills, setHeldBills] = useState<PosHeldBill[]>([]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [viewedDraft, setViewedDraft] = useState<PosHeldBill | null>(null);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [refundOrders, setRefundOrders] = useState<OrderRecord[]>([]);
  const [refundOrdersLoading, setRefundOrdersLoading] = useState(false);
  const [saleHistoryOpen, setSaleHistoryOpen] = useState(false);
  const [saleHistorySection, setSaleHistorySection] = useState<"Sales" | "Returns" | "Drafts">("Sales");
  const [posSales, setPosSales] = useState<OrderRecord[]>([]);
  const [posRefundHistory, setPosRefundHistory] = useState<PosRefundRecord[]>([]);
  const [posReturnHistory, setPosReturnHistory] = useState<WalkInReturnRecord[]>([]);
  const [posSalesLoading, setPosSalesLoading] = useState(false);
  const [viewedPosSale, setViewedPosSale] = useState<OrderRecord | null>(null);
  const [saleHistoryFilter, setSaleHistoryFilter] = useState("");
  const [saleHistoryDateFrom, setSaleHistoryDateFrom] = useState("");
  const [saleHistoryDateTo, setSaleHistoryDateTo] = useState("");
  const [returnHistoryFilter, setReturnHistoryFilter] = useState("");
  const [returnHistoryDateFrom, setReturnHistoryDateFrom] = useState("");
  const [returnHistoryDateTo, setReturnHistoryDateTo] = useState("");
  const [returnHistoryActionFilter, setReturnHistoryActionFilter] = useState<"All" | "Refund" | "Exchange" | "Replacement">("All");
  const [refundOrderId, setRefundOrderId] = useState("");
  const [refundSummary, setRefundSummary] = useState<ReturnOrderSummary | null>(null);
  const [refundSelectedQuantities, setRefundSelectedQuantities] = useState<Record<string, string>>({});
  const [refundBillFilter, setRefundBillFilter] = useState("");
  const [refundBillSearchOpen, setRefundBillSearchOpen] = useState(false);
  const [refundBillDateFrom, setRefundBillDateFrom] = useState("");
  const [refundBillDateTo, setRefundBillDateTo] = useState("");
  const [refundProductFilter, setRefundProductFilter] = useState("");
  const [refundMode, setRefundMode] = useState<"Refund" | "Exchange" | "Replacement">("Refund");
  const [exchangeProductFilter, setExchangeProductFilter] = useState("");
  const [exchangeProduct, setExchangeProduct] = useState<AdminProduct | null>(null);
  const [exchangeCart, setExchangeCart] = useState<Record<string, { selection: PosCartSelection; quantity: number }>>({});
  const [posExchangeReceipt, setPosExchangeReceipt] = useState<PosExchangeReceipt | null>(null);
  const [refundMethod, setRefundMethod] = useState<PosPaymentMethod | "">("");
  const [refundReason, setRefundReason] = useState("");
  const [refundDescription, setRefundDescription] = useState("");
  const [refundDamaged, setRefundDamaged] = useState(false);
  const [refundSettlementStatus, setRefundSettlementStatus] = useState<"Pending" | "Completed">("Completed");
  const [refundReference, setRefundReference] = useState("");
  const [refundDialogError, setRefundDialogError] = useState("");
  const [refundSaving, setRefundSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const customerNameInputRef = useRef<HTMLInputElement>(null);
  const customerPhoneInputRef = useRef<HTMLInputElement>(null);
  const lookupProductRef = useRef<(value: string) => void>(() => undefined);
  const lastAutoLookupRef = useRef("");
  const saveHeldBills = useCallback((nextBills: PosHeldBill[]) => {
    if (readOnlyPos) return;
    setHeldBills(nextBills);
    persistPosHeldBills(nextBills);
  }, []);

  useEffect(() => {
    const syncHeldBills = () => setHeldBills(readPosHeldBills());
    syncHeldBills();
    window.addEventListener("storage", syncHeldBills);
    return () => window.removeEventListener("storage", syncHeldBills);
  }, []);

  useEffect(() => {
    if (readOnlyPos) return;
    let active = true;
    void prepareBrowserStorage().then(() => {
      if (active) setPendingPosSale(readPendingPosSale<OrderRecord>());
    });
    return () => { active = false; };
  }, [readOnlyPos]);

  const loadRefundOrders = useCallback(async () => {
    setRefundOrdersLoading(true);
    try {
      // POS history is backed up in IndexedDB.  Wait for it alongside the
      // server request so a temporarily unavailable database cannot make the
      // history look empty (or let a subsequent POS save replace the cache).
      const [remote] = await Promise.all([
        fetchStoreOrders<OrderRecord>(),
        prepareBrowserStorage(),
      ]);
      let localOrders: OrderRecord[] = [];
      try {
        const parsed = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]");
        if (Array.isArray(parsed)) localOrders = parsed as OrderRecord[];
      } catch {
        localOrders = [];
      }
      const uniqueOrders = new Map<string, OrderRecord>();
      authoritativeRecords(remote, [...localOrders, ...readPosSales()]).forEach((order) => {
        if (!order?.id) return;
        const current = uniqueOrders.get(order.id);
        uniqueOrders.set(order.id, current ? { ...current, ...order } : order);
      });
      setRefundOrders(Array.from(uniqueOrders.values()).filter((order) => isRecordedPosSale(order) && order.status !== "Cancelled").sort((left, right) => Date.parse(right.createdAt || right.date || "") - Date.parse(left.createdAt || left.date || "")));
    } finally {
      setRefundOrdersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRefundOrders();
    const refresh = () => { void loadRefundOrders(); };
    window.addEventListener("fanzzy-orders-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("fanzzy-orders-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [loadRefundOrders]);

  const loadPosSales = useCallback(async () => {
    setPosSalesLoading(true);
    try {
      // Read the durable POS backup before building the visible history. This
      // keeps existing sales available while the local database reconnects.
      const [remote, , refundResponse, returnsRemote] = await Promise.all([
        fetchStoreOrders<OrderRecord>(),
        prepareBrowserStorage(),
        adminApiFetch("/admin/pos-refunds").catch(() => null),
        fetchStoreSetting("walkInReturns"),
      ]);
      let localOrders: OrderRecord[] = [];
      try {
        const parsed = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-orders")) || "[]");
        if (Array.isArray(parsed)) localOrders = parsed as OrderRecord[];
      } catch {
        localOrders = [];
      }
      const uniqueOrders = new Map<string, OrderRecord>();
      authoritativeRecords(remote, [...localOrders, ...readPosSales()]).forEach((order) => {
        if (!order?.id) return;
        const current = uniqueOrders.get(order.id);
        uniqueOrders.set(order.id, current ? { ...current, ...order } : order);
      });
      setPosSales(Array.from(uniqueOrders.values())
        .filter((order) => isRecordedPosSale(order) && order.status !== "Cancelled")
        .sort((left, right) => Date.parse(right.createdAt || right.date || "") - Date.parse(left.createdAt || left.date || "")));
      const refundResult = refundResponse && typeof refundResponse.json === "function"
        ? await refundResponse.json().catch(() => null) as { refunds?: unknown } | null
        : null;
      setPosRefundHistory(Array.isArray(refundResult?.refunds)
        ? readPosRefundRecords(JSON.stringify(refundResult.refunds))
        : readPosRefundRecords(browserLocalStorage.getItem(posRefundsStorageKey)));
      try {
        const parsed = JSON.parse(returnsRemote.value || browserLocalStorage.getItem("fanzzy-walk-in-returns") || "[]") as unknown;
        setPosReturnHistory(Array.isArray(parsed) ? parsed as WalkInReturnRecord[] : []);
      } catch {
        setPosReturnHistory([]);
      }
    } finally {
      setPosSalesLoading(false);
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void loadPosSales(); };
    void loadPosSales();
    window.addEventListener("fanzzy-orders-updated", refresh);
    window.addEventListener("fanzzy-pos-refunds-updated", refresh);
    window.addEventListener("fanzzy-walk-in-returns-updated", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("fanzzy-orders-updated", refresh);
      window.removeEventListener("fanzzy-pos-refunds-updated", refresh);
      window.removeEventListener("fanzzy-walk-in-returns-updated", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [loadPosSales]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [settings, orders, couponSettings] = await Promise.all([
        loadSalesPromotions(),
        fetchStoreOrders<OrderRecord>(),
        fetchStoreSettings(["agents", "marketingRecords"] as const),
      ]);
      if (!alive) return;
      const parseCouponSettings = <T,>(value: string | null, storageKey: string) => {
        try {
          const parsed = JSON.parse(value || browserLocalStorage.getItem(storageKey) || "[]");
          return Array.isArray(parsed) ? parsed as T[] : [];
        } catch {
          return [];
        }
      };
      setPosPromotions(settings.promotions);
      setPosAgents(parseCouponSettings<CatalogAgent>(couponSettings.agents.value, "fanzzy-agents"));
      setPosMarketingRecords(parseCouponSettings<MarketingRecord>(couponSettings.marketingRecords.value, "fanzzy-marketing-records"));
      setHistoryAvailable(!orders.error);
      setPurchaseHistory((orders.data || []).filter((order) => order.status !== "Cancelled" && (order.status === "Delivered" || order.paymentStatus === "paid" || order.paymentStatus === "cod_collected")).map((order) => order.phone || order.userPhone || ""));
    };
    void load();
    const timer = window.setInterval(() => setPosPromotionTime(new Date()), 30000);
    const sync = () => { void load(); };
    const unsubscribe = subscribeToStoreSetting("salesPromotions", sync);
    const unsubscribeAgents = subscribeToStoreSetting("agents", sync);
    const unsubscribeMarketing = subscribeToStoreSetting("marketingRecords", sync);
    window.addEventListener("fanzzy-sales-promotions-updated", sync);
    window.addEventListener("fanzzy-agents-updated", sync);
    window.addEventListener("fanzzy-marketing-updated", sync);
    window.addEventListener("fanzzy-orders-updated", sync);
    window.addEventListener("storage", sync);
    return () => { alive = false; window.clearInterval(timer); unsubscribe(); unsubscribeAgents(); unsubscribeMarketing(); window.removeEventListener("fanzzy-sales-promotions-updated", sync); window.removeEventListener("fanzzy-agents-updated", sync); window.removeEventListener("fanzzy-marketing-updated", sync); window.removeEventListener("fanzzy-orders-updated", sync); window.removeEventListener("storage", sync); };
  }, []);

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      const [remote, barcodeRemote, productSettings] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productBarcodes"),
        fetchStoreSettings(["productVariants", "productVariantType", "productSizes", "productSizeStock"] as const),
      ]);
      if (!active) return;
      let barcodeMap: Record<string, string> = {};
      try {
        const parsed = JSON.parse(barcodeRemote.value || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          barcodeMap = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
        }
      } catch {
        barcodeMap = {};
      }
      const readSettingMap = <T,>(value: string | null | undefined, fallback: T) => {
        try {
          const parsed = JSON.parse(value || "");
          return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as T : fallback;
        } catch {
          return fallback;
        }
      };
      const variantMap = readSettingMap<Record<string, ProductVariant[]>>(productSettings.productVariants.value, {});
      const variantTypeMap = readSettingMap<Record<string, ProductVariantType>>(productSettings.productVariantType.value, {});
      const sizesMap = readSettingMap<Record<string, string[]>>(productSettings.productSizes.value, {});
      const sizeStockMap = readSettingMap<Record<string, Record<string, number>>>(productSettings.productSizeStock.value, {});
      let localCatalog: PosCatalogSource[] = [];
      try {
        const stored = JSON.parse(browserLocalStorage.getItem(dataCacheKey("fanzzy-products")) || "[]");
        if (Array.isArray(stored)) localCatalog = stored as PosCatalogSource[];
      } catch {
        localCatalog = [];
      }
      const localBarcodeMap = new Map(localCatalog.map((product) => [String(product.sku || ""), String(product.barcode || "")]));
      const catalog = (remote.data?.length ? remote.data : localCatalog) as PosCatalogSource[];
      const usedFallbackBarcodes = new Set<string>();
      const mappedProducts = catalog.filter((product) => !isDemoProduct(product)).map((product) => {
        const sku = String(product.sku || "");
        const barcode = barcodeMap[sku] || localBarcodeMap.get(sku) || String(product.barcode || "") || createProductBarcode(sku || String(product.name || "product"), usedFallbackBarcodes);
        const status: AdminProduct["status"] = product.status === "Published" || product.status === "Low stock" ? product.status : "Draft";
        usedFallbackBarcodes.add(barcode);
        return {
          name: String(product.name || "Unnamed product"),
          sku,
          createdAt: product.createdAt,
          category: String(product.category || "Uncategorised"),
          stock: Math.max(0, Number(product.stock) || 0),
          price: typeof product.price === "string" ? product.price : formatAdminCurrency(Number(product.price) || 0),
          cost: typeof product.cost === "string" ? product.cost : formatAdminCurrency(Number(product.cost) || 0),
          status,
          image: String(product.image || adminPlaceholderImage),
          hoverImage: String(product.hoverImage || product.image || adminPlaceholderImage),
          compareAt: Number(product.compareAt) || undefined,
          barcode,
          variants: Array.isArray(product.variants) && product.variants.length ? product.variants : variantMap[sku] || [],
          sizes: Array.isArray(product.sizes) && product.sizes.length ? product.sizes : sizesMap[sku] || [],
          sizeStock: product.sizeStock || sizeStockMap[sku] || {},
          variantType: product.variantType || variantTypeMap[sku],
        };
      }).filter((product) => product.sku);
      const barcodeResult = ensureProductBarcodes(mappedProducts);
      if (barcodeResult.changed) void saveProductBarcodes(barcodeResult.products);
      setProducts(barcodeResult.products);
      setLoading(false);
    };
    void loadProducts();
    const syncProducts = () => { void loadProducts(); };
    window.addEventListener("fanzzy-products-updated", syncProducts);
    window.addEventListener("storage", syncProducts);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-products-updated", syncProducts);
      window.removeEventListener("storage", syncProducts);
    };
  }, []);

  const posSelectionKey = (product: AdminProduct, variantName?: string, size?: string) =>
    [product.sku, variantName ? `variant:${variantName}` : "", size ? `size:${size}` : ""].filter(Boolean).join("::");
  const baseSelection = (product: AdminProduct): PosCartSelection => ({
    key: posSelectionKey(product),
    sku: product.sku,
    productName: product.name,
    category: product.category,
    barcode: product.barcode,
    image: product.image,
    price: product.price,
    stock: product.stock,
  });
  const variantOptions = (product: AdminProduct): PosCartSelection[] => {
    const variants = product.variants || [];
    if (product.variantType === "size") {
      const sizes = product.sizes?.length
        ? product.sizes
        : variants.map((variant) => variant.size || variant.name).filter(Boolean) as string[];
      return Array.from(new Set(sizes)).map((size) => {
        const variant = variants.find((item) => (item.size || item.name) === size);
        const stock = Number(product.sizeStock?.[size] ?? variant?.stock ?? 0);
        return {
          key: posSelectionKey(product, undefined, size),
          sku: product.sku,
          productName: product.name,
          category: product.category,
          barcode: product.barcode,
          image: variant?.image || product.image,
          price: variant?.price ? formatAdminCurrency(Number(variant.price)) : product.price,
          stock: Math.max(0, Math.floor(Number(stock) || 0)),
          size,
        };
      });
    }
    return variants.map((variant, index) => {
      const variantName = variant.name || `Option ${index + 1}`;
      const stock = variant.stock === undefined ? product.stock : Number(variant.stock);
      return {
        key: posSelectionKey(product, variantName),
        sku: product.sku,
        productName: product.name,
        category: product.category,
        barcode: product.barcode,
        image: variant.image || product.image,
        price: variant.price ? formatAdminCurrency(Number(variant.price)) : product.price,
        stock: Math.max(0, Math.floor(Number(stock) || 0)),
        variantName,
      };
    });
  };
  const productAvailableStock = (product: AdminProduct) => {
    const options = variantOptions(product);
    return options.length ? options.reduce((sum, option) => sum + option.stock, 0) : product.stock;
  };
  const hasPosSalePrice = (selection: Pick<PosCartSelection, "price">) => parseMoney(selection.price) > 0;
  const addSelection = (selection: PosCartSelection, product: AdminProduct) => {
    const currentQuantity = cart[selection.key]?.quantity || 0;
    if (!hasPosSalePrice(selection)) {
      setError(`${product.name} has no sale price. Set a selling price in Admin before adding it to the POS bill.`);
      return;
    }
    if (product.status === "Draft" || selection.stock <= 0) {
      setError(`${product.name} is out of stock and cannot be added.`);
      return;
    }
    if (currentQuantity >= selection.stock) {
      setError(`Only ${selection.stock} ${selection.variantName || selection.size || product.name} available.`);
      return;
    }
    setCart((current) => ({
      ...current,
      [selection.key]: { selection, quantity: (current[selection.key]?.quantity || 0) + 1 },
    }));
    setLastProduct(product);
    setVariantPickerProduct(null);
    setLastSale(null);
    setPaymentPanelOpen(false);
    setError("");
    setInputValue("");
    setProductSearch("");
    lastAutoLookupRef.current = "";
    onNotify(`${product.name}${selection.variantName ? ` · ${selection.variantName}` : selection.size ? ` · Size ${selection.size}` : ""} added to POS cart`);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };
  const closeVariantPicker = () => {
    setVariantPickerProduct(null);
    setInputValue("");
    setProductSearch("");
    lastAutoLookupRef.current = "";
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };
  const addProduct = (product: AdminProduct) => {
    const options = variantOptions(product);
    if (options.length) {
      if (!options.some((option) => option.stock > 0 && hasPosSalePrice(option))) {
        setError(`${product.name} has no available option with a sale price. Set a selling price in Admin before adding it to the POS bill.`);
        return;
      }
      setVariantPickerProduct(product);
      setInputValue("");
      lastAutoLookupRef.current = "";
      setError("");
      return;
    }
    addSelection(baseSelection(product), product);
  };

  const lookupProduct = (value: string) => {
    if (readOnlyPos) { setProductSearch(value.trim()); return; }
    const rawValue = value.trim();
    if (!rawValue) {
      setError("Enter or scan a barcode first.");
      return;
    }
    const normalized = normalizeBarcodeValue(rawValue);
    lastAutoLookupRef.current = normalized;
    const match = products.find((product) => normalizeBarcodeValue(product.barcode || "") === normalized)
      || products.find((product) => normalizeBarcodeValue(product.sku) === normalized)
      || products.find((product) => normalizeBarcodeValue(product.name) === normalized);
    if (!match) {
      setError(`No product found for barcode “${rawValue}”.`);
      return;
    }
    addProduct(match);
  };
  const handleBarcodeInputChange = (value: string) => {
    setInputValue(value);
    setProductSearch(value);
    const normalized = normalizeBarcodeValue(value);
    if (loading || !normalized || lastAutoLookupRef.current === normalized) return;
    const hasExactMatch = products.some((product) => normalizeBarcodeValue(product.barcode || "") === normalized)
      || products.some((product) => normalizeBarcodeValue(product.sku) === normalized);
    if (!hasExactMatch) return;
    lookupProduct(value);
  };
  useEffect(() => {
    lookupProductRef.current = lookupProduct;
  });
  useEffect(() => {
    const normalized = normalizeBarcodeValue(inputValue);
    if (loading || !normalized || lastAutoLookupRef.current === normalized) return;
    const hasExactMatch = products.some((product) => normalizeBarcodeValue(product.barcode || "") === normalized)
      || products.some((product) => normalizeBarcodeValue(product.sku) === normalized);
    if (!hasExactMatch) return;
    lookupProductRef.current(inputValue);
  }, [inputValue, loading, products]);
  useEffect(() => {
    if (request > 0) inputRef.current?.focus();
  }, [request]);

  const cartLines = useMemo(() => Object.values(cart).flatMap(({ selection, quantity }) => {
    const product = products.find((candidate) => candidate.sku === selection.sku);
    return product && quantity > 0 ? [{ product, selection, quantity }] : [];
  }), [cart, products]);
  const hasCartItems = cartLines.length > 0;
  const viewedDraftLines = useMemo(() => viewedDraft
    ? Object.values(viewedDraft.cart).filter((line) => line.quantity > 0)
    : [], [viewedDraft]);
  const viewedDraftSubtotal = viewedDraftLines.reduce((sum, line) => sum + parseMoney(line.selection.price) * line.quantity, 0);
  const viewedDraftDiscount = parseMoney(viewedDraft?.discountValue || "0");
  const cartUnits = cartLines.reduce((total, line) => total + line.quantity, 0);
  const subtotal = cartLines.reduce((total, line) => total + parseMoney(line.selection.price) * line.quantity, 0);
  const posCouponMatch = useMemo(() => {
    const code = normalizeCouponMatch(posCouponCode);
    if (!code || subtotal <= 0) return null;
    const agent = posAgents.find((candidate) => candidate.status === "Active" && normalizeCouponMatch(candidate.couponCode) === code);
    if (agent) {
      const discount = couponDiscountForSubtotal(`${agent.discountPercent}%`, subtotal);
      return discount > 0 ? { discount, label: `${agent.name} agent coupon`, recordedCode: agent.couponCode } : null;
    }
    const marketing = posMarketingRecords.find((candidate) => candidate.kind === "Coupon" && candidate.status === "Active" && normalizeCouponMatch(candidate.code) === code);
    if (!marketing) return null;
    const discount = couponDiscountForSubtotal(marketing.discount, subtotal);
    return discount > 0 ? { discount, label: marketing.name || "Coupon", recordedCode: marketing.code || posCouponCode.trim().toUpperCase() } : null;
  }, [posAgents, posCouponCode, posMarketingRecords, subtotal]);
  const computedPosPromotion = evaluateSalesPromotions(posPromotions, cartLines.map(({ selection, quantity }) => ({ productId: selection.sku, category: selection.category, price: parseMoney(selection.price), quantity })), { couponCode: posCouponCode, customerPhone, previousCustomerPhones: purchaseHistory, historyAvailable, now: websitePromotionClock(posPromotionTime) });
  const posPromotion = computedPosPromotion;
  // A POS sale must always collect a positive amount. Keep at least ₹1 on a
  // whole-rupee-or-higher bill (or the entire value for a smaller bill) after
  // any manual discount, coupon, or automatic promotion.
  const minimumPosPayment = subtotal > 0 ? Math.min(1, subtotal) : 0;
  const maximumPosDiscount = Math.max(0, subtotal - minimumPosPayment);
  const normalizeManualPosDiscount = (value: string) => {
    const next = value.replace(/[^0-9.]/g, "");
    if (!next) return "";
    const parsed = Number(next);
    return Number.isFinite(parsed) ? String(Math.min(maximumPosDiscount, Math.max(0, parsed))) : "";
  };
  const manualPosDiscount = Math.min(maximumPosDiscount, Math.max(0, Number(discountValue) || 0));
  useEffect(() => {
    const normalized = normalizeManualPosDiscount(discountValue);
    if (normalized !== discountValue) setDiscountValue(normalized);
  }, [discountValue, maximumPosDiscount]);
  const appliedPosCoupon = posCouponMatch && posCouponMatch.discount >= Math.max(manualPosDiscount, posPromotion.discount) ? posCouponMatch : null;
  const appliedPosPromotion = !appliedPosCoupon && posPromotion.discount >= manualPosDiscount && posPromotion.discount > 0 ? posPromotion : null;
  const discount = Math.min(maximumPosDiscount, Math.max(manualPosDiscount, posPromotion.discount, posCouponMatch?.discount || 0));
  const posCouponMessage = appliedPosCoupon
    ? `${appliedPosCoupon.label} · −${formatAdminCurrency(discount)}`
    : appliedPosPromotion?.promotion && (!posCouponCode || appliedPosPromotion.promotion.type === "coupon")
      ? `${appliedPosPromotion.promotion.name} · −${formatAdminCurrency(discount)}`
      : posCouponCode
        ? !cartLines.length
          ? "Add an item before applying a coupon."
          : "This coupon is not active or is not eligible for this bill."
        : posCouponApplied
          ? "Enter a coupon code to apply it."
          : "Eligible Fanzzy offers are applied automatically.";
  const total = Math.max(minimumPosPayment, subtotal - discount);
  const roundOffDefault = paymentMethodChosen && paymentMethod === "Cash";
  const roundOffEnabled = roundOffOverride ?? roundOffDefault;
  const paymentTotal = roundOffEnabled ? Math.max(minimumPosPayment, Math.floor(total)) : total;
  const roundOffAmount = Math.max(0, total - paymentTotal);
  const roundOffStatus = roundOffOverride === null && roundOffDefault
    ? "Auto enabled"
    : roundOffEnabled ? "Enabled" : "Disabled";
  const splitPaymentPartInPaise = (value: string) => {
    const normalized = value.trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isSafeInteger(Math.round(parsed * 100)) ? Math.round(parsed * 100) : null;
  };
  const splitCashPaise = splitPaymentPartInPaise(splitCashAmount);
  const splitUpiPaise = splitPaymentPartInPaise(splitUpiAmount);
  const splitTotalPaise = Math.round(paymentTotal * 100);
  const formatSplitPaymentAmount = (paise: number) => {
    const amount = (Math.max(0, paise) / 100).toFixed(2);
    return amount.endsWith(".00") ? amount.slice(0, -3) : amount.endsWith("0") ? amount.slice(0, -1) : amount;
  };
  const updateSplitCashAmount = (value: string) => {
    const nextCashAmount = value.replace(/[^0-9.]/g, "");
    setSplitCashAmount(nextCashAmount);
    if (!nextCashAmount) {
      setSplitUpiAmount("");
      return;
    }
    const nextCashPaise = splitPaymentPartInPaise(nextCashAmount);
    if (nextCashPaise === null) return;
    setSplitUpiAmount(formatSplitPaymentAmount(splitTotalPaise - nextCashPaise));
  };
  const splitPaymentIsComplete = paymentMethod === "Split"
    && splitCashPaise !== null
    && splitUpiPaise !== null
    && splitCashPaise > 0
    && splitUpiPaise > 0
    && splitCashPaise + splitUpiPaise === splitTotalPaise;
  const splitPaymentDifference = splitCashPaise === null || splitUpiPaise === null
    ? null
    : splitTotalPaise - splitCashPaise - splitUpiPaise;
  const posCategories = useMemo(() => Array.from(new Set(
    products.map((product) => product.category.trim()).filter(Boolean),
  )).sort((left, right) => left.localeCompare(right)), [products]);
  const visibleProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    return products.filter((product) =>
      (posCategoryFilter === "All" || product.category.trim() === posCategoryFilter)
      && (!query || `${product.name} ${product.sku} ${product.barcode || ""} ${product.category}`.toLowerCase().includes(query)),
    );
  }, [posCategoryFilter, productSearch, products]);

  const applyPosCoupon = () => {
    const code = posCouponCode.trim().toUpperCase();
    setPosCouponCode(code);
    setPosCouponApplied(true);
    if (!code) {
      setError("Enter a coupon code to apply.");
      return;
    }
    if (!cartLines.length) {
      setError("Add an item before applying a coupon.");
      return;
    }
    setError("");
  };

  const requireCustomerName = () => {
    if (customerName.trim()) return true;
    setCustomerNameRequired(true);
    setError("Customer name is required before completing this sale.");
    window.requestAnimationFrame(() => {
      customerNameInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      customerNameInputRef.current?.focus();
    });
    return false;
  };

  const requireValidCustomerPhone = () => {
    if (!customerPhone) {
      setCustomerPhoneInvalid(false);
      return true;
    }
    const normalizedPhone = normalizeIndianMobileNumber(customerPhone);
    if (isValidIndianMobileNumber(normalizedPhone)) {
      setCustomerPhone(normalizedPhone);
      setCustomerPhoneInvalid(false);
      return true;
    }
    setCustomerPhoneInvalid(true);
    setError("Enter a valid 10-digit Indian mobile number starting with 6–9.");
    window.requestAnimationFrame(() => {
      customerPhoneInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      customerPhoneInputRef.current?.focus();
    });
    return false;
  };

  const updateQuantity = (selection: PosCartSelection, delta: number) => {
    const nextQuantity = Math.max(0, Math.min(selection.stock, (cart[selection.key]?.quantity || 0) + delta));
    setCart((current) => {
      const next = { ...current };
      if (nextQuantity === 0) delete next[selection.key];
      else next[selection.key] = { selection, quantity: nextQuantity };
      return next;
    });
    setPaymentPanelOpen(false);
    if (nextQuantity === 0 && lastProduct?.sku === selection.sku) setLastProduct(null);
    setError("");
  };

  const clearSale = () => {
    setLocalBillPreviewOpen(false);
    setLocalCartBarDismissed(false);
    setCart({});
    setDiscountValue("");
    setPosCouponCode("");
    setPosCouponApplied(false);
    setPaymentPanelOpen(false);
    setSplitCashAmount("");
    setSplitUpiAmount("");
    setCustomerName("");
    setCustomerNameRequired(false);
    setCustomerPhone("");
    setCustomerPhoneInvalid(false);
    setLastProduct(null);
    setError("");
    setLastSale(null);
    setPosExchangeReceipt(null);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const holdSale = () => {
    if (readOnlyPos) { setError("Saving bills is disabled in the read-only preview."); return; }
    if (!cartLines.length) {
      setError("Add an item before putting a bill on hold.");
      return;
    }
    const token = globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(-6).toUpperCase() || String(Date.now()).slice(-6);
    const heldBill: PosHeldBill = {
      id: `HOLD-${token}`,
      heldAt: new Date().toISOString(),
      cart: Object.fromEntries(Object.entries(cart).map(([key, line]) => [key, { selection: { ...line.selection }, quantity: line.quantity }])),
      customerName,
      customerPhone,
      discountValue,
      posCouponCode,
      total,
      cartUnits,
      posExchange: posExchangeReceipt || undefined,
    };
    saveHeldBills([heldBill, ...heldBills]);
    setCart({});
    setInputValue("");
    setProductSearch("");
    setDiscountValue("");
    setPosCouponCode("");
    setPosCouponApplied(false);
    setPaymentPanelOpen(false);
    setPaymentMethod("Cash");
    setPaymentMethodChosen(false);
    setCustomerName("");
    setCustomerNameRequired(false);
    setCustomerPhone("");
    setCustomerPhoneInvalid(false);
    setLastProduct(null);
    setLastSale(null);
    setPosExchangeReceipt(null);
    setError("");
    onNotify(`${heldBill.id} is on hold. You can start the next bill.`);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const resumeHeldBill = (heldBill: PosHeldBill) => {
    if (readOnlyPos) { setError("Saved bills cannot be changed in the preview. Select products to build a temporary bill."); return; }
    if (cartLines.length) {
      setError("Hold or clear the current bill before opening a held bill.");
      return;
    }
    setCart(heldBill.cart);
    setDiscountValue(heldBill.discountValue);
    setPosCouponCode(heldBill.posCouponCode);
    setPosCouponApplied(Boolean(heldBill.posCouponCode));
    setCustomerName(heldBill.customerName);
    setCustomerNameRequired(false);
    setCustomerPhone(heldBill.customerPhone);
    setCustomerPhoneInvalid(false);
    setPaymentPanelOpen(false);
    setPaymentMethod("Cash");
    setPaymentMethodChosen(false);
    setLastProduct(null);
    setLastSale(null);
    setPosExchangeReceipt(heldBill.posExchange || null);
    saveHeldBills(heldBills.filter((bill) => bill.id !== heldBill.id));
    setDraftsOpen(false);
    setViewedDraft(null);
    setError("");
    onNotify(`${heldBill.id} restored. Continue to payment when ready.`);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const openRefundDialog = () => {
    if (readOnlyPos) { setError("Returns and exchanges are disabled in the read-only preview. View existing returns in Sale history."); return; }
    if (cartLines.length) {
      setError("Hold or clear the current bill before starting a return or exchange.");
      return;
    }
    setRefundOrderId("");
    setRefundSummary(null);
    setRefundSelectedQuantities({});
    setRefundBillFilter("");
    setRefundBillSearchOpen(false);
    setRefundBillDateFrom("");
    setRefundBillDateTo("");
    setRefundProductFilter("");
    setRefundMode("Refund");
    setExchangeProductFilter("");
    setExchangeProduct(null);
    setExchangeCart({});
    setRefundMethod("");
    setRefundReason("");
    setRefundDescription("");
    setRefundDamaged(false);
    setRefundSettlementStatus("Completed");
    setRefundReference("");
    setRefundDialogError("");
    setRefundDialogOpen(true);
    void loadRefundOrders();
    void loadPosSales();
  };

  const closeRefundDialog = () => {
    setRefundDialogOpen(false);
    setRefundSummary(null);
    setRefundSelectedQuantities({});
    setRefundBillFilter("");
    setRefundBillSearchOpen(false);
    setRefundBillDateFrom("");
    setRefundBillDateTo("");
    setRefundProductFilter("");
    setExchangeProductFilter("");
    setExchangeProduct(null);
    setExchangeCart({});
    setRefundDialogError("");
  };

  const openSaleHistory = () => {
    setViewedPosSale(null);
    setSaleHistorySection("Sales");
    setSaleHistoryFilter("");
    setSaleHistoryDateFrom("");
    setSaleHistoryDateTo("");
    setReturnHistoryFilter("");
    setReturnHistoryDateFrom("");
    setReturnHistoryDateTo("");
    setReturnHistoryActionFilter("All");
    setSaleHistoryOpen(true);
    void loadPosSales();
  };

  const closeSaleHistory = () => {
    setSaleHistoryOpen(false);
    setViewedPosSale(null);
    setSaleHistoryFilter("");
    setSaleHistoryDateFrom("");
    setSaleHistoryDateTo("");
    setSaleHistorySection("Sales");
    setReturnHistoryFilter("");
    setReturnHistoryDateFrom("");
    setReturnHistoryDateTo("");
    setReturnHistoryActionFilter("All");
  };

  const openDrafts = () => {
    setViewedDraft(null);
    setDraftsOpen(true);
  };

  const closeDrafts = () => {
    setDraftsOpen(false);
    setViewedDraft(null);
  };

  const selectRefundOrder = async (orderId: string) => {
    const order = refundOrders.find((candidate) => candidate.id === orderId);
    setRefundOrderId(orderId);
    setRefundSummary(null);
    setRefundSelectedQuantities({});
    setRefundProductFilter("");
    setExchangeProductFilter("");
    setExchangeProduct(null);
    setExchangeCart({});
    setRefundMethod(order?.posPaymentMethod === "Cash" || order?.posPaymentMethod === "UPI" || order?.posPaymentMethod === "Card" ? order.posPaymentMethod : "Cash");
    setRefundReason("");
    setRefundDescription("");
    setRefundDamaged(false);
    setRefundSettlementStatus("Completed");
    setRefundReference("");
    setRefundDialogError("");
    if (!order) return;
    try {
      const response = await adminApiFetch(`/admin/returns?orderId=${encodeURIComponent(order.id)}`, { cache: "no-store" });
      const result = await response.json() as ReturnOrderSummary & { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not load products for this POS bill.");
      setRefundSummary(result);
    } catch (loadError) {
      setRefundDialogError(loadError instanceof Error ? loadError.message : "Could not load products for this POS bill.");
    }
  };

  useEffect(() => {
    if (!refundDialogOpen || !refundOrderId || !/already been fully returned/i.test(refundDialogError)) return;
    void selectRefundOrder(refundOrderId);
  }, [refundDialogOpen, refundOrderId, refundDialogError]);

  const selectedRefundLines = (refundSummary?.lines || []).filter((line) =>
    Object.prototype.hasOwnProperty.call(refundSelectedQuantities, line.id) && line.remainingEligible > 0,
  );
  const selectedRefundAmount = selectedRefundLines.reduce(
    (total, line) => total + refundAmountForLineQuantity(line, Number(refundSelectedQuantities[line.id])),
    0,
  );
  const filteredRefundLines = (refundSummary?.lines || []).filter((line) => `${line.productName} ${line.sku} ${line.variantName} ${line.size}`.toLowerCase().includes(refundProductFilter.trim().toLowerCase()));
  const hasReturnableRefundLines = (refundSummary?.lines || []).some((line) => line.remainingEligible > 0);
  const exchangeCatalog = products
    .filter((product) => product.status !== "Draft" && productAvailableStock(product) > 0)
    .filter((product) => {
      const options = variantOptions(product);
      return options.length ? options.some((selection) => selection.stock > 0 && hasPosSalePrice(selection)) : hasPosSalePrice(baseSelection(product));
    })
    .filter((product) => `${product.name} ${product.sku} ${product.barcode || ""}`.toLowerCase().includes(exchangeProductFilter.trim().toLowerCase()))
    .slice(0, 8);
  const exchangeProductForBill = exchangeProduct;
  const exchangeOptions = exchangeProductForBill ? variantOptions(exchangeProductForBill).filter((selection) => selection.stock > 0 && hasPosSalePrice(selection)) : [];
  const exchangeItems = Object.values(exchangeCart);
  const exchangeLineTotal = exchangeItems.reduce((sum, item) => sum + parseMoney(item.selection.price) * item.quantity, 0);
  const exchangeLastProduct = exchangeItems.length ? products.find((product) => product.sku === exchangeItems[0].selection.sku) || null : null;
  const exchangeSelectionBelowReturnValue = refundMode === "Exchange" && exchangeItems.length > 0 && exchangeLineTotal < selectedRefundAmount;
  const replacementItems = refundMode === "Replacement" ? selectedRefundLines.map((line) => {
    const product = products.find((candidate) => candidate.sku === line.sku || candidate.sku === line.productId) || null;
    const options = product ? variantOptions(product) : [];
    const selection = options.length
      ? options.find((candidate) => candidate.variantName === (line.variantName || undefined) && candidate.size === (line.size || undefined)) || null
      : product ? baseSelection(product) : null;
    return { line, product, selection, quantity: Math.floor(Number(refundSelectedQuantities[line.id]) || 0) };
  }) : [];
  const unavailableReplacementItem = replacementItems.find(({ product, selection, quantity }) => !product || !selection || !hasPosSalePrice(selection) || quantity < 1 || selection.stock < quantity) || null;
  const unavailableReplacementReason = (() => {
    if (!unavailableReplacementItem) return "";
    const { line, product, selection, quantity } = unavailableReplacementItem;
    const itemLabel = `${line.productName}${line.variantName ? ` · ${line.variantName}` : line.size ? ` · Size ${line.size}` : ""}`;
    if (!product) return `${itemLabel} is no longer available for replacement.`;
    if (!selection) return `${itemLabel} is no longer available for replacement.`;
    if (!hasPosSalePrice(selection)) return `${itemLabel} has no sale price for replacement.`;
    if (quantity < 1) return `Enter a replacement quantity for ${itemLabel}.`;
    if (selection.stock <= 0) return `${itemLabel} is out of stock for replacement.`;
    return `Only ${selection.stock} unit${selection.stock === 1 ? "" : "s"} of ${itemLabel} are in stock for replacement.`;
  })();
  const replacementCart = Object.fromEntries(replacementItems.flatMap(({ selection, quantity }) => selection ? [[selection.key, { selection, quantity }] as const] : []));
  const replacementTotal = replacementItems.reduce((sum, { selection, quantity }) => sum + (selection ? parseMoney(selection.price) * quantity : 0), 0);
  const replacementProduct = replacementItems.find(({ product }) => product)?.product || null;
  const exchangeCreditApplied = refundMode === "Exchange" && exchangeItems.length && !exchangeSelectionBelowReturnValue ? selectedRefundAmount : refundMode === "Replacement" ? selectedRefundAmount : 0;
  const exchangeCashRefund = refundMode === "Refund" ? selectedRefundAmount : 0;
  const exchangeBalanceDue = refundMode === "Exchange" ? Math.max(0, exchangeLineTotal - exchangeCreditApplied) : 0;
  const refundDescriptionMissing = refundReason === "Other" && !refundDescription.trim();
  const refundActionDisabledReason = (() => {
    if (refundSaving) return "The return is being recorded.";
    if (!refundSummary) return "Select the original POS bill first.";
    if (!selectedRefundLines.length) return "Select at least one returned product.";
    if (selectedRefundLines.some((line) => {
      const quantity = Math.floor(Number(refundSelectedQuantities[line.id]));
      return !Number.isFinite(quantity) || quantity < 1 || quantity > line.remainingEligible;
    })) return "Enter a valid return quantity for every selected product.";
    if (!refundReason) return "Select a return reason.";
    if (refundDescriptionMissing) return "Describe the return reason.";
    if (refundMode === "Exchange") {
      if (!exchangeItems.length) return "Add at least one in-stock item for the exchange.";
      if (exchangeItems.some((item) => item.quantity < 1 || item.quantity > item.selection.stock)) return "Choose valid quantities for the new exchange items.";
      if (exchangeSelectionBelowReturnValue) {
        const shortfall = Math.max(0, selectedRefundAmount - exchangeLineTotal);
        return `Add ${formatPosPaymentCurrency(shortfall)} or more. New items must total at least ${formatPosPaymentCurrency(selectedRefundAmount)}.`;
      }
    }
    if (refundMode === "Replacement" && unavailableReplacementItem) return unavailableReplacementReason;
    if (refundMode === "Refund" && !refundMethod) return "Choose a refund payment method.";
    if (refundMode === "Refund" && refundMethod === "Card" && refundSettlementStatus === "Completed" && !refundReference.trim()) return "Enter the completed card refund reference.";
    return "";
  })();
  const chooseExchangeProduct = (product: AdminProduct) => {
    const options = variantOptions(product).filter((selection) => selection.stock > 0 && hasPosSalePrice(selection));
    if (options.length === 1) {
      addExchangeSelection(options[0]);
      return;
    }
    if (!options.length && hasPosSalePrice(baseSelection(product))) {
      addExchangeSelection(baseSelection(product));
      return;
    }
    setExchangeProduct(product);
    setRefundDialogError("");
  };
  const addExchangeSelection = (selection: PosCartSelection) => {
    if (!hasPosSalePrice(selection) || selection.stock < 1) return;
    if ((exchangeCart[selection.key]?.quantity || 0) >= selection.stock) {
      setRefundDialogError(`Only ${selection.stock} ${selection.variantName || selection.size || selection.productName} available.`);
      return;
    }
    setExchangeCart((current) => ({ ...current, [selection.key]: { selection, quantity: (current[selection.key]?.quantity || 0) + 1 } }));
    setExchangeProduct(null);
    setExchangeProductFilter("");
    setRefundDialogError("");
  };
  const updateExchangeQuantity = (selection: PosCartSelection, value: string) => {
    const quantity = Math.max(0, Math.min(selection.stock, Math.floor(Number(value) || 0)));
    setExchangeCart((current) => {
      const next = { ...current };
      if (quantity) next[selection.key] = { selection, quantity };
      else delete next[selection.key];
      return next;
    });
    setRefundDialogError("");
  };

  const saveRefundDetails = async () => {
    if (!refundSummary) return setRefundDialogError("Choose a completed bill first.");
    if (!selectedRefundLines.length) return setRefundDialogError("Select at least one returned product.");
    if (refundMode !== "Replacement" && !refundMethod) return setRefundDialogError("Choose the refund payment method.");
    const selections = selectedRefundLines.map((line) => ({ line, quantity: Math.floor(Number(refundSelectedQuantities[line.id])) }));
    if (selections.some(({ quantity }) => !Number.isFinite(quantity) || quantity < 1)) return setRefundDialogError("Each selected product needs a return quantity of at least 1.");
    if (selections.some(({ line, quantity }) => quantity > line.remainingEligible)) return setRefundDialogError("A return quantity cannot exceed the remaining eligible quantity.");
    if (!refundReason) return setRefundDialogError("Select a reason for the return.");
    if (refundDescriptionMissing) return setRefundDialogError("Describe the return reason.");
    if (refundMode === "Exchange" && !exchangeItems.length) return setRefundDialogError("Add at least one in-stock item to the exchange.");
    if (refundMode === "Exchange" && exchangeItems.some((item) => item.quantity < 1 || item.quantity > item.selection.stock)) return setRefundDialogError("Choose valid quantities for the exchange items.");
    if (refundMode === "Exchange" && exchangeSelectionBelowReturnValue) return setRefundDialogError("Choose a new item with a value equal to or higher than the returned items.");
    if (refundMode === "Replacement" && unavailableReplacementItem) return setRefundDialogError(unavailableReplacementReason);
    if (refundMode === "Refund" && refundMethod === "Card" && refundSettlementStatus === "Completed" && !refundReference.trim()) return setRefundDialogError("Enter the card refund reference before completing the refund.");
    setRefundSaving(true);
    setRefundDialogError("");
    try {
      let latestSummary = refundSummary;
      let remainingExchangeCredit = exchangeCreditApplied;
      for (const [index, selection] of selections.entries()) {
        const fullReturnValue = refundAmountForLineQuantity(selection.line, selection.quantity);
        const creditForLine = refundMode === "Replacement" ? fullReturnValue : refundMode === "Exchange" ? Math.min(fullReturnValue, remainingExchangeCredit) : 0;
        remainingExchangeCredit -= creditForLine;
        const response = await adminApiFetch("/admin/returns", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            orderId: refundSummary.order.id,
            orderItemId: selection.line.id,
            quantity: selection.quantity,
            reason: refundReason,
            description: refundDescription,
            damaged: refundDamaged,
            refundMethod,
            refundReference,
            settlementStatus: refundMode === "Refund" ? refundSettlementStatus : "Completed",
            cashAmount: fullReturnValue - creditForLine,
            returnMode: refundMode,
            exchangeCreditApplied: creditForLine,
            staffMember: "POS terminal",
            clientRequestId: createWalkInReturnRequestId(refundSummary.order.id, selection.line.id, index),
          }),
        });
        const result = await response.json() as { summary?: ReturnOrderSummary; error?: string };
        if (!response.ok || !result.summary) throw new Error(result.error || "Could not record the POS return.");
        latestSummary = result.summary;
      }
      setRefundSummary(latestSummary);
      window.dispatchEvent(new Event("fanzzy-products-updated"));
      window.dispatchEvent(new Event("fanzzy-product-damages-updated"));
      window.dispatchEvent(new Event("fanzzy-orders-updated"));
      window.dispatchEvent(new Event("fanzzy-walk-in-returns-updated"));
      if (refundMode === "Exchange" && exchangeItems.length) {
        setPosExchangeReceipt({
          originalOrderId: refundSummary.order.id,
          returnedItems: selections.map(({ line, quantity }) => ({
            name: line.productName,
            quantity,
            price: formatPosPaymentCurrency(line.unitPrice),
            productId: line.productId,
            variantName: line.variantName || undefined,
            size: line.size || undefined,
          })),
          returnedValue: selectedRefundAmount,
          exchangeCreditApplied,
          reason: refundReason,
        });
        setCart(exchangeCart);
        setDiscountValue(exchangeCreditApplied ? String(exchangeCreditApplied) : "");
        setPosCouponCode("");
        setPosCouponApplied(false);
        setCustomerName(refundSummary.order.customerName || "");
        setCustomerNameRequired(false);
        setCustomerPhone(normalizeIndianMobileNumber(refundSummary.order.userPhone || refundSummary.order.phone || ""));
        setCustomerPhoneInvalid(false);
        setPaymentMethod("Cash");
        setPaymentMethodChosen(false);
        setPaymentPanelOpen(false);
        setLastProduct(exchangeLastProduct);
      }
      if (refundMode === "Replacement" && replacementProduct && Object.keys(replacementCart).length) {
        setPosExchangeReceipt(null);
        setCart(replacementCart);
        setDiscountValue(replacementTotal ? String(replacementTotal) : "");
        setPosCouponCode("");
        setPosCouponApplied(false);
        setCustomerName(refundSummary.order.customerName || "");
        setCustomerNameRequired(false);
        setCustomerPhone(normalizeIndianMobileNumber(refundSummary.order.userPhone || refundSummary.order.phone || ""));
        setCustomerPhoneInvalid(false);
        setPaymentMethod("Cash");
        setPaymentMethodChosen(false);
        setPaymentPanelOpen(false);
        setLastProduct(replacementProduct);
      }
      closeRefundDialog();
      onNotify(refundMode === "Exchange"
        ? `Exchange return recorded. ${formatPosPaymentCurrency(exchangeCreditApplied)} credit is applied to the new bill.${exchangeBalanceDue ? ` Collect ${formatPosPaymentCurrency(exchangeBalanceDue)} at payment.` : ""}`
        : refundMode === "Replacement"
          ? "Replacement recorded. A zero-balance replacement bill is ready to complete."
          : `${selections.length} product return${selections.length === 1 ? "" : "s"} recorded · ${formatPosPaymentCurrency(selectedRefundAmount)} via ${refundMethod}.${refundDamaged ? " Marked as damaged." : " Restocked."}`);
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : "Could not record the POS return.";
      if (/already been fully returned/i.test(message)) {
        await selectRefundOrder(refundOrderId);
        onNotify("This return was already recorded. The bill has been refreshed.");
      } else {
        setRefundDialogError(message);
      }
    } finally {
      setRefundSaving(false);
    }
  };

  const choosePaymentMethod = (method: PosPaymentMethod) => {
    if (method === "Split" && paymentMethod !== "Split") {
      setSplitCashAmount("");
      setSplitUpiAmount("");
    }
    setPaymentMethod(method);
    setPaymentMethodChosen(true);
    setRoundOffOverride(null);
    setError("");
  };

  const openPaymentPanel = () => {
    if (readOnlyPos) { setError("Payments are disabled in the read-only preview."); return; }
    if (!cartLines.length) {
      setError("Add at least one item before continuing to payment.");
      return;
    }
    if (paymentTotal <= 0) {
      setError("The POS payment total must be greater than ₹0. Reduce the discount and try again.");
      return;
    }
    if (!requireCustomerName() || !requireValidCustomerPhone()) return;
    setError("");
    setPaymentMethodChosen(false);
    setRoundOffOverride(null);
    setSplitCashAmount("");
    setSplitUpiAmount("");
    setPaymentPanelOpen(true);
  };

  const returnToBill = () => {
    setPaymentPanelOpen(false);
    setPaymentMethodChosen(false);
    setRoundOffOverride(null);
    setError("");
  };

  useEffect(() => {
    if (!paymentPanelOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") returnToBill();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [paymentPanelOpen, returnToBill]);

  const finishCommittedSale = async (committed: PosSaleResult<OrderRecord>, clearBill: boolean) => {
    const completedOrder = committed.order;
    const completedOrders = committed.orders;
    if (!committed.replayed) {
      const stockBySku = new Map(committed.products.map((product) => [product.sku, product]));
      const nextProducts = products.map((product) => {
        const saved = stockBySku.get(product.sku);
        return saved ? { ...product, stock: saved.stock, status: saved.status, variants: saved.variants, sizeStock: saved.sizeStock } : product;
      });
      setProducts(nextProducts);
      persistCatalog(nextProducts);
    }
    try {
      browserLocalStorage.setItem(dataCacheKey("fanzzy-orders"), JSON.stringify(completedOrders));
    } catch {
      // The server record is authoritative if the browser cache is full.
    }
    await prepareBrowserStorage();
    await persistPosSales([completedOrder, ...readPosSales().filter((candidate) => candidate.id !== completedOrder.id)]);
    window.dispatchEvent(new Event("fanzzy-orders-updated"));
    window.dispatchEvent(new Event("fanzzy-products-updated"));
    setPosSales((current) => [completedOrder, ...current.filter((candidate) => candidate.id !== completedOrder.id)]);
    setPendingPosSale(null);
    if (clearBill) {
      setCart({});
      setDiscountValue("");
      setPosCouponCode("");
      setSplitCashAmount("");
      setSplitUpiAmount("");
      setCustomerName("");
      setCustomerPhone("");
      setCustomerPhoneInvalid(false);
      setLastProduct(null);
      setPosExchangeReceipt(null);
    }
    setPaymentPanelOpen(false);
    setLastSale(completedOrder);
    setSaleCompleteOpen(true);
    onNotify(clearBill ? `${completedOrder.id} sale completed` : `${completedOrder.id} confirmed. Check the open bill before making another sale.`);
  };

  const retrySavedPosSale = async () => {
    if (readOnlyPos || checkoutBusyRef.current) return;
    await prepareBrowserStorage();
    const pending = readPendingPosSale<OrderRecord>();
    if (!pending) { setPendingPosSale(null); setError("No saved sale needs confirmation."); return; }
    checkoutBusyRef.current = true;
    setCheckoutBusy(true);
    setError("");
    try {
      const committed = await commitAtomicPosSale(pending);
      await finishCommittedSale(committed, false);
    } catch (saleError) {
      setPendingPosSale(readPendingPosSale<OrderRecord>());
      setError(saleError instanceof Error ? saleError.message : "Could not confirm the saved POS sale.");
    } finally {
      checkoutBusyRef.current = false;
      setCheckoutBusy(false);
    }
  };

  const completeSale = async () => {
    if (readOnlyPos) { setError("Bill preview only. Creating orders and payments is disabled."); return; }
    if (!cartLines.length || checkoutBusy || checkoutBusyRef.current) return;
    if (paymentTotal <= 0) {
      setError("The POS payment total must be greater than ₹0. Reduce the discount and try again.");
      return;
    }
    if (!paymentPanelOpen || !paymentMethodChosen) {
      setError("Choose a payment method before completing the sale.");
      return;
    }
    const hasCustomerName = requireCustomerName();
    const hasValidCustomerPhone = requireValidCustomerPhone();
    if (!hasCustomerName || !hasValidCustomerPhone) {
      // Customer fields live on the bill preview, outside this dialog.  Close
      // it before focusing an invalid field so the required-error state is
      // visible and actionable instead of leaving checkout looking stuck.
      setPaymentPanelOpen(false);
      setPaymentMethodChosen(false);
      setRoundOffOverride(null);
      return;
    }
    if (paymentMethod === "Split" && !splitPaymentIsComplete) {
      setError("Enter cash and UPI amounts that exactly match the bill total.");
      return;
    }
    const unpricedLine = cartLines.find(({ selection }) => parseMoney(selection.price) <= 0);
    if (unpricedLine) {
      setError(`${unpricedLine.product.name} has no sale price. Set a price or remove it before completing the sale.`);
      return;
    }
    const unavailable = cartLines.find(({ product, selection, quantity }) => product.status === "Draft" || quantity > selection.stock);
    if (unavailable) {
      setError(`${unavailable.product.name} does not have enough stock.`);
      return;
    }
    checkoutBusyRef.current = true;
    setCheckoutBusy(true);
    setError("");
    try {
      const now = new Date();
      const token = globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(-6).toUpperCase() || String(Date.now()).slice(-6);
      const exchangeCreditApplied = posExchangeReceipt
        ? Math.min(discount, posExchangeReceipt.exchangeCreditApplied)
        : 0;
      const nonExchangeDiscount = Math.max(0, discount - exchangeCreditApplied);
      const order: OrderRecord = {
        id: `#FZ-POS-${token}`,
        invoiceNumber: `POS-${token}`,
        date: now.toISOString().slice(0, 10),
        createdAt: now.toISOString(),
        status: "Delivered",
        total: formatPosPaymentCurrency(paymentTotal),
        customerName: customerName.trim(),
        phone: customerPhone.trim(),
        address: "In-store POS sale",
        fulfillmentMethod: "pickup",
        pickupHubName: "In-store POS",
        paymentMethod: paymentMethod === "Cash" || paymentMethod === "Split" ? "cod" : "online",
        paymentStatus: paymentMethod === "Cash" || paymentMethod === "Split" ? "cod_collected" : "paid",
        posPaymentMethod: paymentMethod,
        posSplitPayment: paymentMethod === "Split" && splitCashPaise !== null && splitUpiPaise !== null
          ? { cash: splitCashPaise / 100, upi: splitUpiPaise / 100 }
          : undefined,
        posSale: true,
        posExchange: posExchangeReceipt
          ? { ...posExchangeReceipt, exchangeCreditApplied }
          : undefined,
        coupon: [
          appliedPosCoupon?.recordedCode || (appliedPosPromotion?.promotion ? `${appliedPosPromotion.promotion.name}${appliedPosPromotion.promotion.type === "coupon" ? ` (${appliedPosPromotion.promotion.couponCode})` : ""}` : nonExchangeDiscount > 0 ? "POS discount" : ""),
          posExchangeReceipt ? `Exchange credit from ${posExchangeReceipt.originalOrderId}` : "",
          roundOffAmount > 0 ? "POS round-off" : "",
        ].filter(Boolean).join(" · ") || undefined,
        couponDiscount: discount + roundOffAmount,
        inventoryAdjusted: true,
        items: cartLines.map(({ product, selection, quantity }) => ({
          productId: product.sku,
          productName: product.name,
          name: `${product.billName || product.name}${selection.variantName ? ` · ${selection.variantName}` : selection.size ? ` · Size ${selection.size}` : ""}`,
          quantity,
          price: selection.price,
          hsnCode: product.hsnCode,
          gstRate: Math.max(0, Number(product.gstRate) || 0),
          image: selection.image,
          variantName: selection.variantName,
          variantImage: selection.variantName ? selection.image : undefined,
          size: selection.size,
        })),
      };
      // Cash, card, physical UPI, and cash + physical UPI splits use the same
      // local POS transaction. None load or redirect to an online gateway.
      const committed = await commitAtomicPosSale(order);
      await finishCommittedSale(committed, true);
    } catch (saleError) {
      setPendingPosSale(readPendingPosSale<OrderRecord>());
      setError(saleError instanceof Error ? saleError.message : "Could not complete this POS sale.");
    } finally {
      checkoutBusyRef.current = false;
      setCheckoutBusy(false);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };
  const variantPickerOptions = variantPickerProduct ? variantOptions(variantPickerProduct) : [];
  const posPayLabel = checkoutBusy ? "Completing sale…" : `Complete sale · ${formatPosPaymentCurrency(paymentTotal)}`;
  const payPosBill = () => { void completeSale(); };
  const reprintPosSale = async (order: OrderRecord) => {
    try {
      const opened = await printOrderBill(order);
      if (opened) onNotify(`Print dialog opened for ${order.id}.`, 5_000);
      else onNotify("Could not open the print dialog. Allow popups and try again.");
      return opened;
    } catch {
      onNotify("Could not open the print dialog. Allow popups and try again.");
      return false;
    }
  };
  const viewedPosSaleItems = (viewedPosSale?.items || []).filter((item) => !item.cancelled);
  const viewedPosSaleSubtotal = viewedPosSaleItems.reduce((sum, item) => sum + parseMoney(item.price) * Math.max(0, item.quantity), 0);
  const viewedPosSaleDiscount = Math.min(
    viewedPosSaleSubtotal,
    Math.max(0, Number(viewedPosSale?.couponDiscount) || Math.max(0, viewedPosSaleSubtotal - parseMoneyValue(viewedPosSale?.total))),
  );
  const posRefundTotals = useMemo(() => [...posRefundHistory, ...posReturnHistory].reduce((totals, record) => {
    const key = record.orderId.trim().toLowerCase();
    const amount = "amount" in record ? record.amount : record.refundAmount;
    totals.set(key, (totals.get(key) || 0) + amount);
    return totals;
  }, new Map<string, number>()), [posRefundHistory, posReturnHistory]);
  const posSalePaymentDetail = (order: Pick<OrderRecord, "posPaymentMethod" | "posSplitPayment" | "paymentMethod">) => {
    if (order.posPaymentMethod === "Split") {
      const split = order.posSplitPayment;
      return split
        ? `Split · Cash ${formatPosPaymentCurrency(split.cash)} + UPI ${formatPosPaymentCurrency(split.upi)}`
        : "Split · Cash + UPI";
    }
    if (order.posPaymentMethod) return order.posPaymentMethod;
    return order.paymentMethod === "cod" ? "Cash" : order.paymentMethod === "online" ? "Online" : "Not recorded";
  };
  const refundStatusForSale = (order: OrderRecord) => {
    const refundAmount = posRefundTotals.get(order.id.trim().toLowerCase()) || 0;
    if (!refundAmount) return { label: "No refund", amount: 0, fullyRefunded: false };
    const fullyRefunded = Math.round(refundAmount * 100) >= Math.round(parseMoneyValue(order.total) * 100);
    return { label: fullyRefunded ? "Refunded" : "Partially refunded", amount: refundAmount, fullyRefunded };
  };
  const filteredPosSales = posSales.filter((order) => {
    const text = `${order.id} ${order.customerName || ""}`.toLowerCase();
    const matchesText = !saleHistoryFilter.trim() || text.includes(saleHistoryFilter.trim().toLowerCase());
    const rawDate = order.createdAt || order.date || "";
    const dateKey = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : Number.isNaN(Date.parse(rawDate)) ? "" : new Date(rawDate).toISOString().slice(0, 10);
    return matchesText
      && (!saleHistoryDateFrom || dateKey >= saleHistoryDateFrom)
      && (!saleHistoryDateTo || dateKey <= saleHistoryDateTo);
  });
  const posReturnHistoryEntries = [
    ...posReturnHistory.map((record) => {
      const sale = posSales.find((order) => order.id.trim().toLowerCase() === record.orderId.trim().toLowerCase());
      const action = record.returnMode || "Refund";
      const credit = Math.max(0, Number(record.exchangeCreditApplied) || 0);
      return {
        id: record.id,
        orderId: record.orderId,
        customerName: sale?.customerName || "",
        productName: record.productName,
        action,
        status: record.refundStatus,
        amount: action === "Refund" ? record.refundAmount : credit,
        amountLabel: action === "Refund" ? "Refund" : "Credit",
        paymentDetail: action === "Refund" ? record.refundMethod : "Applied to replacement bill",
        reason: record.reason,
        createdAt: record.createdAt,
      };
    }),
    ...posRefundHistory.map((record) => ({
      id: record.id,
      orderId: record.orderId,
      customerName: record.customerName,
      productName: "POS terminal refund",
      action: "Refund",
      status: "Refund completed",
      amount: record.amount,
      amountLabel: "Refund",
      paymentDetail: record.paymentMethod,
      reason: record.reason,
      createdAt: record.createdAt,
    })),
  ].sort((left, right) => Date.parse(right.createdAt || "") - Date.parse(left.createdAt || ""));
  const filteredPosReturnHistory = posReturnHistoryEntries.filter((entry) => {
    const text = `${entry.orderId} ${entry.customerName} ${entry.productName} ${entry.action} ${entry.status}`.toLowerCase();
    const matchesText = !returnHistoryFilter.trim() || text.includes(returnHistoryFilter.trim().toLowerCase());
    const rawDate = entry.createdAt || "";
    const dateKey = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : Number.isNaN(Date.parse(rawDate)) ? "" : new Date(rawDate).toISOString().slice(0, 10);
    return matchesText
      && (returnHistoryActionFilter === "All" || entry.action === returnHistoryActionFilter)
      && (!returnHistoryDateFrom || dateKey >= returnHistoryDateFrom)
      && (!returnHistoryDateTo || dateKey <= returnHistoryDateTo);
  });
  const filteredRefundOrders = refundOrders.filter((order) => {
    const text = `${order.id} ${order.customerName || ""}`.toLowerCase();
    const matchesText = !refundBillFilter.trim() || text.includes(refundBillFilter.trim().toLowerCase());
    const rawDate = order.createdAt || order.date || "";
    const dateKey = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : Number.isNaN(Date.parse(rawDate)) ? "" : new Date(rawDate).toISOString().slice(0, 10);
    const matchesDateFrom = !refundBillDateFrom || dateKey >= refundBillDateFrom;
    const matchesDateTo = !refundBillDateTo || dateKey <= refundBillDateTo;
    return matchesText && matchesDateFrom && matchesDateTo;
  });
  const visibleRefundOrders = filteredRefundOrders.slice(0, 8);

  const renderBillPreviewItems = () => <section className="pos-preview-items" aria-label="Products in bill preview">
    <header><div><small>CURRENT SELECTION</small><h4>{cartUnits} item{cartUnits === 1 ? "" : "s"}</h4></div>{cartUnits > 0 && <button type="button" onClick={clearSale} aria-label="Clear preview bill">Clear</button>}</header>
    {cartLines.length ? cartLines.map(({ selection, quantity }) => <article className="pos-preview-line" key={selection.key}>
      <img className={selection.image ? undefined : "is-placeholder"} src={localPreviewImageSource(selection.image || posProductPlaceholderImage)} alt={selection.productName} onError={handlePosProductImageError} />
      <div className="pos-preview-line-copy"><strong>{selection.productName}</strong><small>{selection.sku}{selection.variantName ? ` · ${selection.variantName}` : selection.size ? ` · Size ${selection.size}` : ""}</small>
        <div className="pos-preview-stepper"><button type="button" onClick={() => updateQuantity(selection, -1)} aria-label={`Decrease bill preview ${selection.productName}`}>−</button><span aria-label={`Quantity for ${selection.productName}`}>{quantity}</span><button type="button" onClick={() => updateQuantity(selection, 1)} disabled={quantity >= selection.stock} aria-label={`Increase bill preview ${selection.productName}`}>+</button></div>
      </div>
      <div className="pos-preview-line-amount"><b>{formatPosPaymentCurrency(parseMoney(selection.price) * quantity)}</b><button type="button" onClick={() => updateQuantity(selection, -quantity)} aria-label={`Remove bill preview ${selection.productName}`}>Remove</button></div>
    </article>) : <p>Select products to start a bill preview.</p>}
  </section>;

  return (
    <section className="panel module-workspace pos-workspace" aria-labelledby="pos-workspace-title">
      <div className="pos-layout">
        <div className="pos-order-panel">
          {pendingPosSale && <div className="pos-saved-sale-notice" role="status"><span>Sale {pendingPosSale.id} needs confirmation before another bill can be saved. Retrying uses the same sale reference.</span><button type="button" disabled={checkoutBusy} onClick={() => void retrySavedPosSale()}>{checkoutBusy ? "Checking saved sale…" : "Retry saved sale"}</button></div>}
          <div className="pos-scan-box">
            <Search size={19} aria-hidden="true" />
            <input id="pos-barcode-input" ref={inputRef} value={inputValue} onChange={(event) => handleBarcodeInputChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); lookupProduct(inputValue); } }} placeholder={loading ? "Loading product catalogue…" : "Search name, SKU or barcode"} autoComplete="off" spellCheck={false} aria-label="Search an item or scan a barcode" />
            <button className="pos-search-submit" type="button" onClick={() => lookupProduct(inputValue)} disabled={loading}>{readOnlyPos ? "Search" : "Add item"}</button>
          </div>
          <nav className="pos-category-strip" aria-label="Filter POS catalogue by category">
            {["All", ...posCategories].map((category) => <button key={category} type="button" className={posCategoryFilter === category ? "active" : ""} aria-pressed={posCategoryFilter === category} onClick={() => setPosCategoryFilter(category)}>{category}</button>)}
          </nav>
          {loading ? <p className="pos-catalog-empty" role="status">Loading products…</p> : visibleProducts.length > 0 ? <>
            <p className="pos-catalog-count" role="status">{visibleProducts.length} product{visibleProducts.length === 1 ? "" : "s"} found</p>
            <div className="pos-item-results" role="region" tabIndex={0} aria-label={inputValue.trim() ? "Matching products" : `${posCategoryFilter} products`}>
              {visibleProducts.map((product) => {
                const options = variantOptions(product);
                const availableStock = productAvailableStock(product);
                const inBill = cartLines.filter(({ selection }) => selection.sku === product.sku).reduce((sum, line) => sum + line.quantity, 0);
                const hasPricedOption = options.length ? options.some((option) => option.stock > 0 && hasPosSalePrice(option)) : hasPosSalePrice(baseSelection(product));
                const unavailableReason = product.status === "Draft" || availableStock <= 0 ? "Out of stock" : !hasPricedOption ? "Set sale price in Admin" : "";
                return <button className={`pos-product-card${inBill ? " is-selected" : ""}`} type="button" key={product.sku} onClick={() => addProduct(product)} disabled={Boolean(unavailableReason)} aria-label={`${product.name}${unavailableReason ? ` · ${unavailableReason}` : ""}`}>
                  <span className="pos-product-image">
                    <img className={product.image ? undefined : "is-placeholder"} src={localPreviewImageSource(product.image || posProductPlaceholderImage)} alt={product.name} loading="lazy" onError={handlePosProductImageError} />
                    <span className={`pos-product-stock${unavailableReason ? " is-unavailable" : ""}`}>{unavailableReason || `${availableStock} in stock`}</span>
                    {inBill > 0 && <span className="pos-product-selected">In bill: {inBill}</span>}
                  </span>
                  <span className="pos-product-copy">
                    <strong>{product.name}</strong>
                    <small>{product.sku} · {product.category}</small>
                    <small className="pos-product-barcode">{product.barcode || "No barcode"}</small>
                    <b>{product.price}</b>
                  </span>
                </button>;
              })}
            </div>
          </> : <p className="pos-catalog-empty" role="status">No products match {posCategoryFilter === "All" ? "your search" : `this search in ${posCategoryFilter}`}.</p>}
          {error && <p className="pos-error" role="alert">{error}</p>}
          {lastProduct && <div className="pos-last-scan"><img src={localPreviewImageSource(lastProduct.image)} alt="" /><span><small>LAST ITEM ADDED</small><strong>{lastProduct.name}</strong><em>{lastProduct.barcode} · {lastProduct.price}</em></span><b>✓</b></div>}
          <section className="pos-order-sheet" aria-labelledby="pos-workspace-title">
            <header className="pos-order-head"><div><p className="eyebrow">CURRENT ORDER</p><h2 id="pos-workspace-title">Ordered items</h2></div><span>{cartUnits ? `${cartLines.length} line${cartLines.length === 1 ? "" : "s"} · ${cartUnits} item${cartUnits === 1 ? "" : "s"}` : "No items yet"}</span>{cartUnits > 0 && <button type="button" onClick={clearSale}>Clear bill</button>}</header>
            <div className="pos-order-columns" aria-hidden="true"><span>#</span><span>Product</span><span>Unit price</span><span>Quantity</span><span>Amount</span></div>
            <div className={`pos-order-lines${cartLines.length ? " has-items" : ""}`}>
              {cartLines.length ? cartLines.map(({ product, selection, quantity }, index) => <article className="pos-order-line" key={selection.key}><span className="pos-line-number">{index + 1}</span><div><strong>{product.billName || product.name}</strong><small>{selection.sku}{selection.variantName ? ` · ${selection.variantName}` : selection.size ? ` · Size ${selection.size}` : ""}{selection.barcode ? ` · ${selection.barcode}` : ""}</small></div><span className="pos-line-price">{selection.price}</span><div className="pos-quantity"><button type="button" onClick={() => updateQuantity(selection, -1)} aria-label={`Decrease ${product.name}`}>−</button><span>{quantity}</span><button type="button" onClick={() => updateQuantity(selection, 1)} aria-label={`Increase ${product.name}`}>+</button></div><span className="pos-line-total"><b>{formatAdminCurrency(parseMoney(selection.price) * quantity)}</b><button type="button" onClick={() => updateQuantity(selection, -quantity)} aria-label={`Remove ${product.name}`}><Trash2 size={15} aria-hidden="true" /></button></span></article>) : <div className="pos-empty-cart"><span>⌁</span><strong>Ready for the first item</strong><small>Search the catalogue, scan a barcode, or enter an SKU to build this bill.</small></div>}
            </div>
            <footer className="pos-order-footer">Quantities, prices, and tax totals update together as you build the bill.</footer>
          </section>
        </div>
        <aside className="pos-cart-panel">
          <div className="pos-bill-head"><span className="pos-bill-icon"><ReceiptText size={20} aria-hidden="true" /></span><div><p className="eyebrow">LIVE BILL</p><h3>Bill preview</h3></div><b>{cartUnits} item{cartUnits === 1 ? "" : "s"}</b></div>
          {cartLines.length > 0 && renderBillPreviewItems()}
          <div className={`pos-customer-fields${hasCartItems && (customerNameRequired || customerPhoneInvalid) ? " is-required" : ""}`}><span className="pos-customer-icon"><UserRoundPlus size={19} aria-hidden="true" /></span><div><input ref={customerNameInputRef} value={customerName} onChange={(event) => { setCustomerName(event.target.value); if (event.target.value.trim()) setCustomerNameRequired(false); }} placeholder="Customer name *" aria-label="Customer name (required)" aria-describedby={hasCartItems && customerNameRequired ? "pos-customer-name-warning" : undefined} aria-invalid={hasCartItems && customerNameRequired || undefined} aria-required="true" required disabled={!hasCartItems} /><input ref={customerPhoneInputRef} value={customerPhone} onChange={(event) => { const nextPhone = normalizeIndianMobileNumber(event.target.value); setCustomerPhone(nextPhone); if (!nextPhone || isValidIndianMobileNumber(nextPhone)) setCustomerPhoneInvalid(false); }} onBlur={() => setCustomerPhoneInvalid(Boolean(customerPhone) && !isValidIndianMobileNumber(customerPhone))} inputMode="numeric" autoComplete="tel-national" maxLength={10} placeholder="10-digit mobile number" aria-label="Customer mobile number" aria-describedby={hasCartItems && customerPhoneInvalid ? "pos-customer-phone-warning" : undefined} aria-invalid={hasCartItems && customerPhoneInvalid || undefined} disabled={!hasCartItems} />{!hasCartItems && <p className="pos-customer-disabled-note">Add an item to enable customer details.</p>}{hasCartItems && customerNameRequired && <p className="pos-customer-required-warning" id="pos-customer-name-warning" role="alert">Customer name is required to continue.</p>}{hasCartItems && customerPhoneInvalid && <p className="pos-customer-required-warning" id="pos-customer-phone-warning" role="alert">Enter a valid 10-digit Indian mobile number starting with 6–9.</p>}</div></div>
          <div className="pos-promotion-box"><label><input disabled={readOnlyPos} aria-label="POS promotion coupon" value={posCouponCode} onChange={(event) => { setPosCouponCode(event.target.value.toUpperCase()); setPosCouponApplied(false); }} placeholder="Coupon code" /><button type="button" disabled={readOnlyPos} onClick={applyPosCoupon}>Apply</button></label><p aria-live="polite">{posCouponMessage}</p></div>
          <div className="pos-totals"><label><span>Subtotal</span><strong>{formatPosPaymentCurrency(subtotal)}</strong></label><label><span>Discount</span><span className="pos-discount-input">₹<input value={discountValue} onChange={(event) => setDiscountValue(normalizeManualPosDiscount(event.target.value))} inputMode="decimal" placeholder="0" aria-label="POS discount" /></span></label>{appliedPosCoupon && <label><span>Coupon applied</span><strong>−{formatPosPaymentCurrency(discount)}</strong></label>}{appliedPosPromotion && <label><span>Offer applied</span><strong>−{formatPosPaymentCurrency(discount)}</strong></label>}<label><span>Tax</span><strong>Included</strong></label><label className="pos-grand-total"><span>Grand total</span><strong>{formatPosPaymentCurrency(total)}</strong></label><small>All prices include applicable taxes. At least {formatPosPaymentCurrency(minimumPosPayment || 1)} must remain payable.</small></div>
          <div className="pos-bill-actions"><button type="button" onClick={holdSale} disabled={readOnlyPos || !cartLines.length || checkoutBusy}>Hold bill</button><button type="button" onClick={openDrafts}>Drafts{heldBills.length ? ` · ${heldBills.length}` : ""}</button><button type="button" disabled={readOnlyPos} onClick={openRefundDialog}>Return / exchange</button><button type="button" onClick={openSaleHistory}>Sale history</button></div>
          {readOnlyPos ? <><button className="pos-pay-button" type="button" aria-haspopup="dialog" aria-expanded={localBillPreviewOpen} disabled={!cartLines.length} onClick={() => setLocalBillPreviewOpen(true)}>Preview bill · {formatPosPaymentCurrency(total)}</button><p className="pos-preview-note" role="status">Temporary preview only. Nothing is saved and no order or payment is created.</p></> : <button className="pos-pay-button" type="button" aria-haspopup="dialog" aria-expanded={paymentPanelOpen} aria-controls="pos-payment-dialog" disabled={!cartLines.length || checkoutBusy || paymentTotal <= 0} onClick={openPaymentPanel}>Continue to payment · {formatPosPaymentCurrency(total)}</button>}
          {lastSale && <div className="pos-sale-complete"><span>✓</span><div><strong>Sale completed</strong><small>{lastSale.id} · {lastSale.total}</small></div><button type="button" onClick={() => void reprintPosSale(lastSale)}>Print bill</button></div>}
        </aside>
      </div>
      {readOnlyPos && cartUnits > 0 && !localBillPreviewOpen && !localCartBarDismissed && <aside className="pos-local-cart-bar" aria-label="Temporary bill"><div role="status"><strong>{cartUnits} item{cartUnits === 1 ? "" : "s"} in bill</strong><span>{formatPosPaymentCurrency(total)}</span></div><button type="button" onClick={() => setLocalBillPreviewOpen(true)}>View bill</button><button className="pos-local-cart-close" type="button" aria-label="Dismiss bill bar" title="Dismiss bill bar" onClick={() => setLocalCartBarDismissed(true)}>×</button></aside>}
      {readOnlyPos && localBillPreviewOpen && <div className="pos-sale-history-backdrop" onClick={() => setLocalBillPreviewOpen(false)}>
        <section className="pos-sale-history-modal is-detail" role="dialog" aria-modal="true" aria-labelledby="pos-local-bill-preview-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") setLocalBillPreviewOpen(false); }}>
          <header><div><p className="eyebrow">LOCAL PREVIEW · NOT SAVED</p><h3 id="pos-local-bill-preview-title">Bill preview</h3><p>This is a temporary bill. No order, payment or stock change will be recorded.</p></div><button type="button" autoFocus onClick={() => setLocalBillPreviewOpen(false)}>Close preview</button></header>
          {renderBillPreviewItems()}
          <section className="pos-sale-detail-totals"><label><span>Subtotal</span><strong>{formatPosPaymentCurrency(subtotal)}</strong></label><label><span>Discount</span><strong>{discount ? `−${formatPosPaymentCurrency(discount)}` : "₹0"}</strong></label><label><span>Tax</span><strong>Included</strong></label><label className="grand-total"><span>Grand total</span><strong>{formatPosPaymentCurrency(total)}</strong></label></section>
        </section>
      </div>}
      {saleHistoryOpen && <div className="pos-sale-history-backdrop" onClick={closeSaleHistory}>
        <section className={`pos-sale-history-modal${viewedPosSale ? " is-detail" : ""}`} role="dialog" aria-modal="true" aria-labelledby="pos-sale-history-title" onClick={(event) => event.stopPropagation()}>
          {viewedPosSale ? <>
            <header><div><p className="eyebrow">COMPLETED BILL</p><h3 id="pos-sale-history-title">Order details</h3><p>Completed in-store POS bill.</p></div><button type="button" onClick={closeSaleHistory}>Close</button></header>
            <div className="pos-sale-detail-actions"><button type="button" onClick={() => setViewedPosSale(null)}>‹ Back to sales</button><button type="button" onClick={() => void reprintPosSale(viewedPosSale)}><Printer size={15} aria-hidden="true" /> Reprint bill</button></div>
            <section className="pos-sale-detail-order"><div><span>Order number</span><strong>{viewedPosSale.id}</strong><small>{formatPosOrderDate(viewedPosSale.createdAt || viewedPosSale.date)}</small></div><b>{formatPosPaymentCurrency(parseMoneyValue(viewedPosSale.total))}</b></section>
            <div className="pos-sale-detail-meta"><span><small>Billing type</small><strong>Retail</strong></span><span><small>Price type</small><strong>Retail</strong></span><span><small>Payment</small><strong>{posSalePaymentDetail(viewedPosSale)}</strong></span><span><small>Refund status</small><strong>{refundStatusForSale(viewedPosSale).label}{refundStatusForSale(viewedPosSale).amount ? ` · ${formatPosPaymentCurrency(refundStatusForSale(viewedPosSale).amount)}` : ""}</strong></span></div>
            <section className="pos-sale-detail-items"><header><strong>Products ({viewedPosSaleItems.reduce((sum, item) => sum + Math.max(0, item.quantity), 0)})</strong><span>Amount</span></header>{viewedPosSaleItems.length ? viewedPosSaleItems.map((item, index) => <article key={`${item.productId || item.name}-${index}`}><div><strong>{item.quantity} × {item.name}</strong><small>{formatPosPaymentCurrency(parseMoney(item.price))} each</small></div><b>{formatPosPaymentCurrency(parseMoney(item.price) * item.quantity)}</b></article>) : <p>No product lines were saved with this bill.</p>}</section>
            <section className="pos-sale-detail-totals"><label><span>Subtotal</span><strong>{formatPosPaymentCurrency(viewedPosSaleSubtotal || parseMoneyValue(viewedPosSale.total))}</strong></label><label><span>Discount</span><strong>{viewedPosSaleDiscount ? `−${formatPosPaymentCurrency(viewedPosSaleDiscount)}` : "₹0"}</strong></label><label><span>GST</span><strong>Included</strong></label><label className="grand-total"><span>Grand total</span><strong>{formatPosPaymentCurrency(parseMoneyValue(viewedPosSale.total))}</strong></label></section>
          </> : <>
            <header><div><p className="eyebrow">POS HISTORY</p><h3 id="pos-sale-history-title">Sales &amp; activity history</h3><p>{saleHistorySection === "Sales" ? "Completed in-store POS bills, newest first." : saleHistorySection === "Returns" ? "Refund, exchange, and replacement records, newest first." : "Saved POS bills waiting to be completed."}</p></div><button type="button" onClick={closeSaleHistory}>Close</button></header>
            <nav className="pos-history-tabs" role="tablist" aria-label="POS history section"><button type="button" role="tab" aria-selected={saleHistorySection === "Sales"} className={saleHistorySection === "Sales" ? "active" : ""} onClick={() => setSaleHistorySection("Sales")}>Sales</button><button type="button" role="tab" aria-selected={saleHistorySection === "Returns"} className={saleHistorySection === "Returns" ? "active" : ""} onClick={() => setSaleHistorySection("Returns")}>Returns</button><button type="button" role="tab" aria-selected={saleHistorySection === "Drafts"} className={saleHistorySection === "Drafts" ? "active" : ""} onClick={() => setSaleHistorySection("Drafts")}>Drafts{heldBills.length ? ` · ${heldBills.length}` : ""}</button></nav>
            {saleHistorySection === "Sales" && <>
            <section className="pos-sale-history-filters" aria-label="Filter POS sale history">
              <label className="pos-sale-history-filter-search"><span>Find sale</span><input value={saleHistoryFilter} onChange={(event) => setSaleHistoryFilter(event.target.value)} placeholder="Customer name or POS bill ID" aria-label="Find sale by customer name or POS bill ID" /></label>
              <label><span>From date</span><input type="date" value={saleHistoryDateFrom} max={saleHistoryDateTo || undefined} onChange={(event) => setSaleHistoryDateFrom(event.target.value)} /></label>
              <label><span>To date</span><input type="date" value={saleHistoryDateTo} min={saleHistoryDateFrom || undefined} onChange={(event) => setSaleHistoryDateTo(event.target.value)} /></label>
            </section>
            {posSalesLoading ? <p className="pos-sale-history-empty">Loading completed POS bills…</p> : posSales.length ? filteredPosSales.length ? <div className="pos-sale-history-list">{filteredPosSales.map((order) => { const refundStatus = refundStatusForSale(order); return <article key={order.id}><div><strong>{order.id}</strong><small>{formatPosOrderDate(order.createdAt || order.date)} · {order.customerName || "Walk-in customer"}</small><small className="pos-sale-history-payment">Payment · {posSalePaymentDetail(order)}</small></div>{refundStatus.amount ? <span className="pos-sale-refund-status">{refundStatus.label}</span> : null}<b>{formatPosPaymentCurrency(parseMoneyValue(order.total))}</b><button type="button" onClick={() => setViewedPosSale(order)}>View</button></article>; })}</div> : <p className="pos-sale-history-empty">No completed POS bills match this filter.</p> : <p className="pos-sale-history-empty">No completed POS sales yet. Complete a bill and it will appear here.</p>}</>}
            {saleHistorySection === "Returns" && <><nav className="pos-return-history-filters" aria-label="Filter POS returns">{(["All", "Refund", "Exchange", "Replacement"] as const).map((action) => <button type="button" key={action} className={returnHistoryActionFilter === action ? "active" : ""} onClick={() => setReturnHistoryActionFilter(action)}>{action}</button>)}</nav><section className="pos-sale-history-filters" aria-label="Filter POS return history"><label className="pos-sale-history-filter-search"><span>Find record</span><input value={returnHistoryFilter} onChange={(event) => setReturnHistoryFilter(event.target.value)} placeholder="Product, POS bill ID, or action" aria-label="Find POS return by product, bill ID, or action" /></label><label><span>From date</span><input type="date" value={returnHistoryDateFrom} max={returnHistoryDateTo || undefined} onChange={(event) => setReturnHistoryDateFrom(event.target.value)} /></label><label><span>To date</span><input type="date" value={returnHistoryDateTo} min={returnHistoryDateFrom || undefined} onChange={(event) => setReturnHistoryDateTo(event.target.value)} /></label></section>{posSalesLoading ? <p className="pos-sale-history-empty">Loading POS return records…</p> : posReturnHistoryEntries.length ? filteredPosReturnHistory.length ? <div className="pos-sale-history-list pos-return-history-list">{filteredPosReturnHistory.map((entry) => <article key={entry.id}><div><strong>{entry.productName}</strong><small>{entry.orderId} · {entry.customerName || "Walk-in customer"} · {formatPosOrderDate(entry.createdAt)}</small><small>{entry.reason} · {entry.paymentDetail}</small></div><span className={entry.action === "Refund" ? "pos-sale-refund-status" : ""}>{entry.action}</span><span>{entry.status}</span><b>{entry.amountLabel} · {formatPosPaymentCurrency(entry.amount)}</b></article>)}</div> : <p className="pos-sale-history-empty">No return records match this filter.</p> : <p className="pos-sale-history-empty">No refunds, exchanges, or replacements have been recorded yet.</p>}</>}
            {saleHistorySection === "Drafts" && (heldBills.length ? <div className="pos-sale-history-list">{heldBills.map((bill) => <article key={bill.id}><div><strong>{bill.id}</strong><small>{formatPosOrderDate(bill.heldAt)} · {bill.customerName.trim() || "Walk-in customer"} · {bill.cartUnits} item{bill.cartUnits === 1 ? "" : "s"}</small></div><span>Draft</span><b>{formatPosPaymentCurrency(bill.total)}</b><button type="button" onClick={() => { setSaleHistoryOpen(false); setViewedDraft(bill); setDraftsOpen(true); }}>View</button></article>)}</div> : <p className="pos-sale-history-empty">No draft bills yet. Hold a bill to save it here.</p>)}
          </>}
        </section>
      </div>}
      {draftsOpen && <div className="pos-sale-history-backdrop" onClick={closeDrafts}>
        <section className={`pos-sale-history-modal${viewedDraft ? " is-detail" : ""}`} role="dialog" aria-modal="true" aria-labelledby="pos-drafts-title" onClick={(event) => event.stopPropagation()}>
          {viewedDraft ? <>
            <header><div><p className="eyebrow">SAVED DRAFT</p><h3 id="pos-drafts-title">Draft details</h3><p>This bill is waiting to be restored and completed.</p></div><button type="button" onClick={closeDrafts}>Close</button></header>
            <div className="pos-sale-detail-actions"><button type="button" onClick={() => setViewedDraft(null)}>‹ Back to drafts</button><button type="button" onClick={() => resumeHeldBill(viewedDraft)} disabled={readOnlyPos || Boolean(cartLines.length)}>Resume draft</button></div>
            <section className="pos-sale-detail-order"><div><span>Draft ID</span><strong>{viewedDraft.id}</strong><small>{formatPosOrderDate(viewedDraft.heldAt)}</small></div><b>{formatPosPaymentCurrency(viewedDraft.total)}</b></section>
            <div className="pos-sale-detail-meta"><span><small>Customer</small><strong>{viewedDraft.customerName.trim() || "Walk-in customer"}</strong></span><span><small>Phone</small><strong>{viewedDraft.customerPhone || "Not provided"}</strong></span><span><small>Coupon</small><strong>{viewedDraft.posCouponCode || "None"}</strong></span></div>
            <section className="pos-sale-detail-items"><header><strong>Products ({viewedDraft.cartUnits})</strong><span>Amount</span></header>{viewedDraftLines.length ? viewedDraftLines.map(({ selection, quantity }) => <article key={selection.key}><div><strong>{quantity} × {selection.productName}</strong><small>{selection.sku}{selection.variantName ? ` · ${selection.variantName}` : ""}{selection.size ? ` · Size ${selection.size}` : ""} · {formatPosPaymentCurrency(parseMoney(selection.price))} each</small></div><b>{formatPosPaymentCurrency(parseMoney(selection.price) * quantity)}</b></article>) : <p>No product lines were saved with this draft.</p>}</section>
            <section className="pos-sale-detail-totals"><label><span>Subtotal</span><strong>{formatPosPaymentCurrency(viewedDraftSubtotal)}</strong></label><label><span>Discount</span><strong>{viewedDraftDiscount ? `−${formatPosPaymentCurrency(viewedDraftDiscount)}` : "₹0"}</strong></label><label className="grand-total"><span>Draft total</span><strong>{formatPosPaymentCurrency(viewedDraft.total)}</strong></label></section>
          </> : <>
            <header><div><p className="eyebrow">POS DRAFTS</p><h3 id="pos-drafts-title">Draft bills</h3><p>Saved bills are ready to restore and complete.</p></div><button type="button" onClick={closeDrafts}>Close</button></header>
            {heldBills.length ? <div className="pos-sale-history-list">{heldBills.map((bill) => <article key={bill.id}><div><strong>{bill.id}</strong><small>{formatPosOrderDate(bill.heldAt)} · {bill.customerName.trim() || "Walk-in customer"} · {bill.cartUnits} item{bill.cartUnits === 1 ? "" : "s"}</small></div><span>Draft</span><b>{formatPosPaymentCurrency(bill.total)}</b><button type="button" onClick={() => setViewedDraft(bill)}>View</button></article>)}</div> : <p className="pos-sale-history-empty">No draft bills yet. Hold a bill to save it here.</p>}
          </>}
        </section>
      </div>}
      {refundDialogOpen && <div className="pos-refund-modal-backdrop" onClick={closeRefundDialog}>
        <section className="pos-refund-modal" role="dialog" aria-modal="true" aria-labelledby="pos-refund-title" aria-describedby="pos-refund-description" onClick={(event) => event.stopPropagation()}>
          <header><div><p className="eyebrow">POS RETURN &amp; EXCHANGE</p><h3 id="pos-refund-title">Process returned products</h3><p id="pos-refund-description">Select the original POS bill and returned products, then choose whether to refund or exchange them. Damaged products stay outside sellable stock.</p></div><button type="button" onClick={closeRefundDialog} disabled={refundSaving}>Close</button></header>
          <div className="pos-refund-form">
            <label className="pos-refund-wide">Find original bill<div className="pos-refund-bill-search" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setRefundBillSearchOpen(false); }}><input value={refundBillFilter} onFocus={() => setRefundBillSearchOpen(Boolean(refundBillFilter.trim()))} onChange={(event) => { const next = event.target.value; setRefundBillFilter(next); setRefundBillSearchOpen(Boolean(next.trim())); void selectRefundOrder(""); }} placeholder="Customer name or POS bill ID" autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={refundBillSearchOpen && Boolean(refundBillFilter.trim())} aria-controls="pos-refund-bill-options" disabled={refundOrdersLoading || refundSaving} />{refundBillSearchOpen && Boolean(refundBillFilter.trim()) && !refundOrdersLoading && <div className="pos-refund-bill-options" id="pos-refund-bill-options" role="listbox" aria-label="Matching completed POS bills">{visibleRefundOrders.length ? visibleRefundOrders.map((order) => { const refundStatus = refundStatusForSale(order); return <button type="button" role="option" key={order.id} onMouseDown={(event) => event.preventDefault()} onClick={() => { setRefundBillFilter(order.id); setRefundBillSearchOpen(false); void selectRefundOrder(order.id); }} disabled={refundSaving}><span><strong>{order.id}</strong><small>{order.customerName || "Walk-in customer"}</small></span><em>{formatPosPaymentCurrency(parseMoneyValue(order.total))} · {formatPosOrderDate(order.createdAt || order.date)}{refundStatus.amount ? ` · ${refundStatus.label}` : ""}</em></button>; }) : <p>No completed POS bills match this search.</p>}</div>}</div></label>
            <label>From date<input type="date" value={refundBillDateFrom} max={refundBillDateTo || undefined} onChange={(event) => { setRefundBillDateFrom(event.target.value); setRefundBillSearchOpen(false); void selectRefundOrder(""); }} disabled={refundOrdersLoading || refundSaving} /></label>
            <label>To date<input type="date" value={refundBillDateTo} min={refundBillDateFrom || undefined} onChange={(event) => { setRefundBillDateTo(event.target.value); setRefundBillSearchOpen(false); void selectRefundOrder(""); }} disabled={refundOrdersLoading || refundSaving} /></label>
            <label className="pos-refund-wide">Completed POS bill<select value={refundOrderId} onChange={(event) => void selectRefundOrder(event.target.value)} disabled={refundOrdersLoading || refundSaving}><option value="">{refundOrdersLoading ? "Loading POS bills…" : filteredRefundOrders.length ? "Choose a POS bill" : "No completed POS bills match this filter"}</option>{filteredRefundOrders.map((order) => { const refundStatus = refundStatusForSale(order); return <option key={order.id} value={order.id}>{order.id} · {order.customerName ? `${order.customerName} · ` : ""}{formatPosPaymentCurrency(parseMoneyValue(order.total))} · {formatPosOrderDate(order.createdAt || order.date)}{refundStatus.amount ? ` · ${refundStatus.label}` : ""}</option>; })}</select></label>
          </div>
          {refundSummary && <>
            <div className="pos-return-mode" role="group" aria-label="Return action"><button type="button" className={refundMode === "Refund" ? "active" : ""} onClick={() => { setRefundMode("Refund"); setExchangeProduct(null); setExchangeCart({}); }}>Refund</button><button type="button" className={refundMode === "Replacement" ? "active" : ""} onClick={() => { setRefundMode("Replacement"); setRefundMethod("Cash"); setRefundSettlementStatus("Completed"); setExchangeProduct(null); setExchangeCart({}); }}>Replacement</button></div>
            <section className="pos-refund-products" aria-label="Returned products"><div><strong>{refundMode === "Exchange" ? "Products being exchanged" : refundMode === "Replacement" ? "Products being replaced" : "Returned products"}</strong><small>Select every product physically returned at the counter.</small>{!hasReturnableRefundLines && <p className="pos-refund-locked-warning" role="alert">This bill has already been refunded. Its products cannot be selected again.</p>}<input value={refundProductFilter} onChange={(event) => setRefundProductFilter(event.target.value)} placeholder="Filter returned product or SKU" disabled={refundSaving} /></div>{filteredRefundLines.length ? filteredRefundLines.map((line) => { const selected = Object.prototype.hasOwnProperty.call(refundSelectedQuantities, line.id); const eligible = line.remainingEligible > 0; return <label className={`${selected ? "selected " : ""}${eligible ? "" : "unavailable"}`} key={line.id}><input type="checkbox" checked={selected} disabled={!eligible || refundSaving} onChange={(event) => setRefundSelectedQuantities((current) => { const next = { ...current }; if (event.target.checked) next[line.id] = "1"; else delete next[line.id]; return next; })} /><span><strong>{line.productName}</strong><small>{line.sku}{line.variantName ? ` · ${line.variantName}` : ""}{line.size ? ` · Size ${line.size}` : ""}</small></span><em className={eligible ? "" : "pos-returned-status"}>{eligible ? `${line.remainingEligible} eligible` : "Already refunded · cannot select again"}</em></label>; }) : <p>{refundProductFilter ? "No returned products match that filter." : "No product lines were saved with this bill."}</p>}</section>
            {selectedRefundLines.length > 0 && <div className="pos-refund-form pos-refund-return-details">
              {selectedRefundLines.map((line) => <label key={line.id}>{line.productName} · Return quantity<input type="number" min="1" max={line.remainingEligible} value={refundSelectedQuantities[line.id] || "1"} onChange={(event) => { setRefundSelectedQuantities((current) => ({ ...current, [line.id]: event.target.value })); setRefundDialogError(""); }} onWheel={(event) => event.currentTarget.blur()} disabled={refundSaving} /></label>)}
              {refundMode === "Exchange" && (
                <section className="pos-exchange-picker pos-refund-wide">
                  <div className="pos-exchange-picker-head">
                    <span><strong>New items for exchange</strong><small>Add one or more in-stock products. Their combined value must equal or exceed the returned items value.</small></span>
                    <input value={exchangeProductFilter} onChange={(event) => { setExchangeProductFilter(event.target.value); setExchangeProduct(null); }} placeholder="Search product, SKU, or barcode" disabled={refundSaving} />
                  </div>
                  {exchangeItems.length > 0 && <div className="pos-exchange-cart" aria-label="New items selected for exchange">{exchangeItems.map((item) => <div key={item.selection.key} className="pos-exchange-selected"><span><strong>{item.selection.productName}</strong><small>{item.selection.sku}{item.selection.variantName ? ` · ${item.selection.variantName}` : ""}{item.selection.size ? ` · Size ${item.selection.size}` : ""} · {item.selection.price} each</small></span><label>Qty<input type="number" min="1" max={item.selection.stock} value={item.quantity} onChange={(event) => updateExchangeQuantity(item.selection, event.target.value)} onWheel={(event) => event.currentTarget.blur()} disabled={refundSaving} /></label><button type="button" onClick={() => updateExchangeQuantity(item.selection, "0")} disabled={refundSaving}>Remove</button></div>)}</div>}
                  {exchangeProductForBill && exchangeOptions.length ? <div className="pos-exchange-option-list">{exchangeOptions.map((option) => <button key={option.key} type="button" onClick={() => addExchangeSelection(option)} disabled={refundSaving}><span><strong>{option.variantName || `Size ${option.size}`}</strong><small>{option.stock} in stock · {option.price}</small></span><b>Add</b></button>)}</div> : <div className="pos-exchange-option-list">{exchangeCatalog.length ? exchangeCatalog.map((product) => <button key={product.sku} type="button" onClick={() => chooseExchangeProduct(product)} disabled={refundSaving}><span><strong>{product.name}</strong><small>{product.sku} · {productAvailableStock(product)} in stock · {product.price}</small></span><b>Add</b></button>) : <p>No in-stock products with a sale price match this search.</p>}</div>}
                </section>
              )}
              {refundMode === "Replacement" && <div className={`pos-replacement-note pos-refund-wide${unavailableReplacementItem ? " unavailable" : ""}`} role={unavailableReplacementItem ? "alert" : undefined}><strong>Like-for-like replacement</strong><small>{unavailableReplacementItem ? unavailableReplacementReason : "The same product, variant, and quantity will be prepared as a zero-balance replacement bill. No refund or payment is due."}</small></div>}
              <label>Return reason<select value={refundReason} onChange={(event) => { const next = event.target.value; setRefundReason(next); if (next !== "Other") setRefundDescription(""); setRefundDialogError(""); }} disabled={refundSaving}><option value="">Select reason</option>{returnReasons.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
              {refundMode === "Refund" && <label>Refund method<select value={refundMethod} onChange={(event) => { const next = event.target.value as PosPaymentMethod; setRefundMethod(next); if (next === "Cash") setRefundSettlementStatus("Completed"); setRefundDialogError(""); }} disabled={refundSaving}><option>Cash</option><option>UPI</option><option>Card</option></select></label>}
              {refundMode === "Refund" && <label>Refund status<select value={refundSettlementStatus} onChange={(event) => setRefundSettlementStatus(event.target.value as "Pending" | "Completed")} disabled={refundMethod === "Cash" || refundSaving}><option>Pending</option><option>Completed</option></select></label>}
              {refundMode === "Refund" && (refundMethod === "Card" || refundMethod === "UPI") && <label>{refundMethod === "Card" ? "Card refund reference" : "UPI refund reference (optional)"}<input value={refundReference} onChange={(event) => { setRefundReference(event.target.value); setRefundDialogError(""); }} placeholder={refundMethod === "Card" ? "Card terminal reference" : "UPI transaction reference"} disabled={refundSaving} /></label>}
              {refundReason === "Other" && <label className={`pos-refund-wide pos-refund-required${refundDescriptionMissing ? " missing" : ""}`}><span>Description <em>Required</em></span><textarea value={refundDescription} onChange={(event) => { setRefundDescription(event.target.value); setRefundDialogError(""); }} placeholder="Describe the return reason" required aria-invalid={refundDescriptionMissing} aria-describedby={refundDescriptionMissing ? "pos-return-description-required" : undefined} disabled={refundSaving} />{refundDescriptionMissing && <small id="pos-return-description-required" role="alert">A description is required when the return reason is Other.</small>}</label>}
              <label className="pos-refund-damage pos-refund-wide"><input type="checkbox" checked={refundDamaged} onChange={(event) => setRefundDamaged(event.target.checked)} disabled={refundSaving} /><span><strong>Products are damaged</strong><small>{refundDamaged ? "They will be recorded as damaged and will not be added to sellable stock." : "They will be returned to the exact product or variant stock."}</small></span></label>
            </div>}
            {selectedRefundLines.length > 0 && (refundMode === "Exchange" ? <div className="pos-exchange-total"><span><small>Returned item value</small><strong>{formatPosPaymentCurrency(selectedRefundAmount)}</strong></span><span><small>New items value</small><strong>{formatPosPaymentCurrency(exchangeLineTotal)}</strong></span><span><small>{exchangeSelectionBelowReturnValue ? "Minimum new items value" : exchangeBalanceDue ? "Amount to collect" : "No amount due"}</small><strong>{formatPosPaymentCurrency(exchangeSelectionBelowReturnValue ? selectedRefundAmount : exchangeBalanceDue)}</strong></span></div> : refundMode === "Replacement" ? <div className="pos-exchange-total"><span><small>Return value</small><strong>{formatPosPaymentCurrency(selectedRefundAmount)}</strong></span><span><small>Replacement value</small><strong>{formatPosPaymentCurrency(replacementTotal)}</strong></span><span><small>Customer pays</small><strong>₹0</strong></span></div> : <div className="pos-refund-total"><span>Refund amount</span><strong>{formatPosPaymentCurrency(selectedRefundAmount)}</strong></div>)}
          </>}
          {refundDialogError && <p className="pos-refund-message" role="alert">{refundDialogError}</p>}
          {refundActionDisabledReason && <p className="pos-refund-disabled-reason" role="status">{refundActionDisabledReason}</p>}
          <footer><button type="button" onClick={closeRefundDialog} disabled={refundSaving}>Cancel</button><button type="button" className="pos-refund-save" onClick={() => void saveRefundDetails()} disabled={Boolean(refundActionDisabledReason)}>{refundSaving ? "Recording…" : refundMode === "Replacement" ? "Record replacement" : refundMode === "Exchange" ? "Start exchange" : refundDamaged ? "Record damaged return" : "Record return & refund"}</button></footer>
        </section>
      </div>}
      {saleCompleteOpen && lastSale && <PosSaleCompleteDialog order={lastSale} onPrint={() => reprintPosSale(lastSale)} onClose={() => { setSaleCompleteOpen(false); window.requestAnimationFrame(() => inputRef.current?.focus()); }} />}
      {paymentPanelOpen && <div className="pos-payment-modal-backdrop" onClick={() => returnToBill()}>
        <section className="pos-payment-modal" id="pos-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="pos-payment-title" aria-describedby="pos-payment-description" onClick={(event) => event.stopPropagation()}>
          <header className="pos-payment-modal-head">
            <span className="pos-payment-modal-icon"><CreditCard size={22} aria-hidden="true" /></span>
            <div><p className="eyebrow">CHECKOUT</p><h3 id="pos-payment-title">Choose payment</h3><p id="pos-payment-description">Select how the customer will pay for this bill.</p></div>
            <button type="button" className="pos-payment-modal-close" onClick={returnToBill} aria-label="Close payment checkout"><X size={21} aria-hidden="true" /></button>
          </header>
          <div className="pos-payment-amount"><div><strong>Amount to collect</strong><span><ReceiptText size={13} aria-hidden="true" /> Current bill · {cartUnits} item{cartUnits === 1 ? "" : "s"}</span></div><b>{formatPosPaymentCurrency(paymentTotal)}</b></div>
          <div className={`pos-rounding-row${roundOffEnabled ? " is-enabled" : ""}`}><div><strong>Round off bill</strong><small>{roundOffEnabled ? roundOffAmount > 0 ? `Rounded down by ${formatPosPaymentCurrency(roundOffAmount)}` : "Already a whole-rupee amount" : `Keep exact amount ${formatPosPaymentCurrency(total)}`}</small></div><button type="button" onClick={() => setRoundOffOverride((current) => !(current ?? roundOffDefault))} disabled={!paymentMethodChosen} aria-pressed={roundOffEnabled} aria-label={`${roundOffEnabled ? "Disable" : "Enable"} bill round-off`}><i aria-hidden="true" /> {roundOffStatus}</button></div>
          <div className="pos-payment-methods" aria-label="Payment method">
            <h4>Payment method</h4>
            <div className="pos-payment-method-grid">
              <button type="button" className={paymentMethodChosen && paymentMethod === "Cash" ? "selected" : ""} onClick={() => choosePaymentMethod("Cash")}><Banknote size={23} aria-hidden="true" /><span><strong>Cash</strong><small>Cash at counter</small></span><i aria-hidden="true" /></button>
              <button type="button" className={paymentMethodChosen && paymentMethod === "UPI" ? "selected" : ""} onClick={() => choosePaymentMethod("UPI")}><QrCode size={23} aria-hidden="true" /><span><strong>UPI</strong><small>Physical scanner</small></span><i aria-hidden="true" /></button>
              <button type="button" className={paymentMethodChosen && paymentMethod === "Card" ? "selected" : ""} onClick={() => choosePaymentMethod("Card")}><CreditCard size={23} aria-hidden="true" /><span><strong>Card</strong><small>Debit / credit card</small></span><i aria-hidden="true" /></button>
              <button type="button" className="unavailable" disabled title="Credit payments are not configured yet"><UserRoundPlus size={23} aria-hidden="true" /><span><strong>Credit</strong><small>Coming soon</small></span><em>Unavailable</em></button>
              <button type="button" className={paymentMethodChosen && paymentMethod === "Split" ? "selected" : ""} onClick={() => choosePaymentMethod("Split")}><SlidersHorizontal size={23} aria-hidden="true" /><span><strong>Split</strong><small>Cash + physical UPI</small></span><i aria-hidden="true" /></button>
            </div>
            {paymentMethodChosen && paymentMethod === "Split" && <section className="pos-split-payment" aria-label="Split cash and UPI payment"><div><strong>Split between cash and UPI</strong><small>Enter the cash amount to auto-fill the remaining UPI amount. Either amount can still be edited, and they must equal {formatPosPaymentCurrency(paymentTotal)}.</small></div><label>Cash amount<span>₹<input type="text" inputMode="decimal" value={splitCashAmount} onChange={(event) => updateSplitCashAmount(event.target.value)} placeholder="0.00" aria-label="Cash split amount" autoComplete="off" /></span></label><label>UPI amount<span>₹<input type="text" inputMode="decimal" value={splitUpiAmount} onChange={(event) => setSplitUpiAmount(event.target.value.replace(/[^0-9.]/g, ""))} placeholder="0.00" aria-label="UPI split amount" autoComplete="off" /></span></label><p className={splitPaymentIsComplete ? "is-balanced" : ""} role="status">{splitPaymentIsComplete ? `Balanced · Cash ${formatPosPaymentCurrency((splitCashPaise || 0) / 100)} + UPI ${formatPosPaymentCurrency((splitUpiPaise || 0) / 100)}` : splitPaymentDifference === null ? "Enter a valid amount for both Cash and UPI." : splitPaymentDifference > 0 ? `${formatPosPaymentCurrency(splitPaymentDifference / 100)} still to collect.` : `${formatPosPaymentCurrency(Math.abs(splitPaymentDifference) / 100)} too much entered.`}</p></section>}
            {!paymentMethodChosen && <p className="pos-payment-choice-help">Choose a payment method to continue.</p>}
          </div>
          {error && <p className="pos-payment-checkout-error" role="alert">{error}</p>}
          {pendingPosSale && <div className="pos-saved-sale-notice" role="status"><span>Sale {pendingPosSale.id} needs confirmation. The current bill stays open while this saved sale is checked.</span><button type="button" disabled={checkoutBusy} onClick={() => void retrySavedPosSale()}>{checkoutBusy ? "Checking saved sale…" : "Retry saved sale"}</button></div>}
          <footer className="pos-payment-modal-actions"><button type="button" onClick={returnToBill}>Back to bill</button><button type="button" className="pos-payment-confirm" disabled={!paymentMethodChosen || checkoutBusy || paymentTotal <= 0 || paymentMethod === "Split" && !splitPaymentIsComplete} onClick={payPosBill}>{paymentMethodChosen ? posPayLabel : "Confirm payment"}</button></footer>
        </section>
      </div>}
      {variantPickerProduct && <div className="product-modal-backdrop" onClick={closeVariantPicker}><div className="product-modal-card pos-variant-modal" role="dialog" aria-modal="true" aria-labelledby="pos-variant-title" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" type="button" onClick={closeVariantPicker} aria-label="Close variant selector">×</button><p className="eyebrow">SELECT VARIANT</p><h3 id="pos-variant-title">{variantPickerProduct.name}</h3><p className="field-help">This barcode belongs to a product with multiple stock options. Choose the exact in-stock option with a sale price before adding it to the POS bill.</p><div className="pos-variant-option-grid">{variantPickerOptions.length ? variantPickerOptions.map((selection) => { const hasSalePrice = hasPosSalePrice(selection); const unavailableReason = selection.stock <= 0 ? "Out of stock" : !hasSalePrice ? "Set sale price in Admin" : ""; return <article className="pos-variant-option" key={selection.key}><span className="pos-variant-option-image">{selection.image ? <img src={localPreviewImageSource(selection.image)} alt="" /> : <i>✦</i>}</span><div><strong>{selection.variantName || (selection.size ? `Size ${selection.size}` : variantPickerProduct.name)}</strong><small>{unavailableReason || `${selection.stock} in stock`} · {selection.price}</small></div><button className="module-primary" type="button" disabled={Boolean(unavailableReason)} onClick={() => addSelection(selection, variantPickerProduct)}>{unavailableReason ? "Unavailable" : "Add"}</button></article>; }) : <p className="variant-empty">No variants are configured for this product.</p>}</div></div></div>}
    </section>
  );
}

function PurchaseEntryProductWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [addingProduct, setAddingProduct] = useState(false);
  useEffect(() => {
    if (!addingProduct) return;
    const previousFocus = document.activeElement;
    const frame = window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-labelledby="add-product-title"] button')?.focus());
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setAddingProduct(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", closeOnEscape);
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [addingProduct]);
  return <>
    <PurchaseEntryWorkspace onNotify={onNotify} onAddProduct={() => setAddingProduct(true)} />
    {addingProduct && <ProductLibraryWorkspace onNotify={onNotify} productDialogOnly onProductDialogClose={() => setAddingProduct(false)} />}
  </>;
}

function ProductLibraryWorkspace({
  onNotify,
  productScannerRequest = 0,
  scannerOnly = false,
  purchaseEntryMode = false,
  productDialogOnly = false,
  damageOnly = false,
  onProductDialogClose,
  searchQuery,
  onSearchChange,
  damageProductSku = "",
  onDamageRequestHandled,
}: {
  onNotify: (message: string) => void;
  productScannerRequest?: number;
  scannerOnly?: boolean;
  purchaseEntryMode?: boolean;
  productDialogOnly?: boolean;
  damageOnly?: boolean;
  onProductDialogClose?: () => void;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  damageProductSku?: string;
  onDamageRequestHandled?: () => void;
}) {
  const [products, setProducts] = useState(adminProducts);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [promotionOffers, setPromotionOffers] = useState<PromotionOffer[]>([]);
  const [productDamages, setProductDamages] = useState<ProductDamageMap>({});
  const [selectedProduct, setSelectedProduct] = useState<AdminProduct | null>(
    null,
  );
  const [isAdding, setIsAdding] = useState(productDialogOnly);
  const [productDialogReady, setProductDialogReady] = useState(!productDialogOnly);
  const [productDialogError, setProductDialogError] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [stockFormOpen, setStockFormOpen] = useState(false);
  const [damageFormOpen, setDamageFormOpen] = useState(false);
  const [damageSaving, setDamageSaving] = useState(false);
  const [damageQuantity, setDamageQuantity] = useState("1");
  const [damageReason, setDamageReason] = useState("");
  const [damageVariantKey, setDamageVariantKey] = useState("");
  const [damageFieldErrors, setDamageFieldErrors] = useState<Partial<Record<DamageField, string>>>({});
  const [damageSubmitError, setDamageSubmitError] = useState("");
  const [damageRetryPending, setDamageRetryPending] = useState(false);
  const damageFormRef = useRef<HTMLFormElement>(null);
  const damageSaveLock = useRef(false);
  const damagePendingSave = useRef<null | {
    product: AdminProduct;
    task: ReturnType<typeof createDamageSaveTask>;
    commit: () => void;
  }>(null);
  const handledDamageSkuRef = useRef("");
  const [localProductSearch, setLocalProductSearch] = useState("");
  const productSearch = searchQuery ?? localProductSearch;
  const setProductSearch = onSearchChange ?? setLocalProductSearch;
  const [productCategoryFilter, setProductCategoryFilter] = useState("all");
  const [productVariantFilter, setProductVariantFilter] = useState("all");
  const [productSupplierFilter, setProductSupplierFilter] = useState("all");
  const [catalogCategories, setCatalogCategories] = useState<Array<{ name: string; pieces: number; image?: string; section?: CategorySection }>>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [printingBarcodeSku, setPrintingBarcodeSku] = useState<string | null>(null);
  const [multiBarcodeMode, setMultiBarcodeMode] = useState(false);
  const [selectedBarcodeCopies, setSelectedBarcodeCopies] = useState<Record<string, number>>({});
  const [printingMultipleBarcodes, setPrintingMultipleBarcodes] = useState(false);
  const [editValues, setEditValues] = useState({
    name: "",
    category: "",
    price: "",
    cost: "",
    stock: "",
    sku: "",
    image: "",
    hoverImage: "",
    barcode: "",
    hsnCode: "",
    billName: "",
    supplierName: "",
    description: "",
    unit: "Pieces",
    returnEligible: true,
    customerVisible: true,
    markup: "50",
    gstRate: "",
    priceMode: "automatic" as ProductPriceMode,
    costWithGst: "₹",
    sizes: "",
    sizeStock: {} as Record<string, number | "">,
    variants: [] as ProductVariant[],
    variantType: "normal" as ProductVariantType,
  });
  const [newProductImage, setNewProductImage] = useState(
    adminPlaceholderImage,
  );
  const [newProductFile, setNewProductFile] = useState<File | null>(null);
  const [newProductHoverImage, setNewProductHoverImage] = useState(
    adminPlaceholderImage,
  );
  const [newProductHoverFile, setNewProductHoverFile] = useState<File | null>(
    null,
  );
  const [newImageAdjustments, setNewImageAdjustments] = useState<ImageAdjustments>(defaultImageAdjustments);
  const [newHoverAdjustments, setNewHoverAdjustments] = useState<ImageAdjustments>(defaultImageAdjustments);
  const [newImageAdjustmentsEnabled, setNewImageAdjustmentsEnabled] = useState(false);
  const [newHoverAdjustmentsEnabled, setNewHoverAdjustmentsEnabled] = useState(false);
  const [newVariantAdjustmentsEnabled, setNewVariantAdjustmentsEnabled] = useState(false);
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editHoverFile, setEditHoverFile] = useState<File | null>(null);
  const [editImageAdjustments, setEditImageAdjustments] = useState<ImageAdjustments>(defaultImageAdjustments);
  const [editHoverAdjustments, setEditHoverAdjustments] = useState<ImageAdjustments>(defaultImageAdjustments);
  const [editImageAdjustmentsEnabled, setEditImageAdjustmentsEnabled] = useState(false);
  const [editHoverAdjustmentsEnabled, setEditHoverAdjustmentsEnabled] = useState(false);
  const [editVariantAdjustmentsEnabled, setEditVariantAdjustmentsEnabled] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const newProductImageInputRef = useRef<HTMLInputElement>(null);
  const newProductHoverImageInputRef = useRef<HTMLInputElement>(null);
  const newProductNameInputRef = useRef<HTMLInputElement>(null);
  const newProductHsnInputRef = useRef<HTMLInputElement>(null);
  const newProductBarcodeInputRef = useRef<HTMLInputElement>(null);
  const editProductImageInputRef = useRef<HTMLInputElement>(null);
  const editProductHoverImageInputRef = useRef<HTMLInputElement>(null);
  const editProductNameInputRef = useRef<HTMLInputElement>(null);
  const editProductHsnInputRef = useRef<HTMLInputElement>(null);
  const editProductBarcodeInputRef = useRef<HTMLInputElement>(null);
  const newVariantImageInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const editVariantImageInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const [productFormError, setProductFormError] = useState<{ field: ProductFormErrorField; message: string } | null>(null);
  const [newProduct, setNewProduct] = useState({
    name: "",
    category: "Earrings",
    price: "₹",
    cost: "₹",
    stock: "",
    sku: "",
    barcode: "",
    hsnCode: "",
    billName: "",
    supplierName: "",
    description: "",
    unit: "Pieces",
    returnEligible: true,
    customerVisible: false,
    markup: "50",
    gstRate: "",
    priceMode: "manual" as ProductPriceMode,
    costWithGst: "₹",
    sizes: "",
    sizeStock: {} as Record<string, number | "">,
    variants: [] as ProductVariant[],
    variantType: "normal" as ProductVariantType,
  });
  const focusRequiredProductField = (field: ProductFormErrorField, message: string, input: HTMLInputElement | null) => {
    setProductFormError({ field, message });
    window.requestAnimationFrame(() => {
      input?.scrollIntoView({ block: "center", behavior: "smooth" });
      input?.focus();
    });
  };
  useEffect(() => {
    if (productScannerRequest > 0) setScannerOpen(true);
  }, [productScannerRequest]);
  useEffect(() => {
    if (!purchaseEntryMode) return;
    setSelectedProduct(null);
    setIsEditing(false);
    setIsAdding(true);
  }, [purchaseEntryMode]);
  useEffect(() => {
    let active = true;
    const loadSuppliers = async () => {
      const remote = await fetchStoreSetting("suppliers");
      const stored = remote.value || browserLocalStorage.getItem(localSuppliersKey);
      const parsedSuppliers = parseSupplierRecords(stored);
      const ensured = ensurePreferredSupplier(parsedSuppliers);
      const next = ensured.suppliers;
      if (!active) return;
      setSuppliers(next);
      if (remote.value || ensured.changed) {
        if (ensured.changed) await saveStoreSetting("suppliers", JSON.stringify(next));
        persistSuppliers(next);
      }
    };
    const syncSuppliers = () => {
      const next = ensurePreferredSupplier(parseSupplierRecords(browserLocalStorage.getItem(localSuppliersKey))).suppliers;
      setSuppliers(next);
    };
    void loadSuppliers();
    window.addEventListener("fanzzy-suppliers-updated", syncSuppliers);
    window.addEventListener("storage", syncSuppliers);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-suppliers-updated", syncSuppliers);
      window.removeEventListener("storage", syncSuppliers);
    };
  }, []);
  useEffect(() => {
    let active = true;
    const readLocalCategories = () => {
      const stored = browserLocalStorage.getItem("fanzzy-categories");
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as Array<{ name?: string; pieces?: number; image?: string; section?: CategorySection }>;
        if (active && Array.isArray(parsed)) {
          setCatalogCategories(
            mergeCatalogCategories(parsed
              .filter((category) => typeof category.name === "string" && category.name.trim())
              .map((category) => ({
                name: category.name!.trim(),
                pieces: Number(category.pieces) || 0,
                image: category.image || "",
                section: category.section || "normal",
              }))),
          );
        }
      } catch {
        browserLocalStorage.removeItem("fanzzy-categories");
      }
    };
    const loadCategories = async () => {
      const [remote, shared] = await Promise.all([
        fetchCatalogCategories(),
        fetchStoreSetting("categoryCatalog"),
      ]);
      if (!active) return;
      let sharedCategories: Array<{ name: string; pieces: number; image?: string; section?: CategorySection }> = [];
      if (shared.value) {
        try {
          const parsed = JSON.parse(shared.value) as Array<{ name?: string; pieces?: number; image?: string; section?: CategorySection }>;
          if (Array.isArray(parsed)) {
            sharedCategories = parsed
              .filter((category) => typeof category.name === "string" && category.name.trim())
              .map((category) => ({
                name: category.name!.trim(),
                pieces: Number(category.pieces) || 0,
                image: category.image || "",
                section: category.section === "luxury" ? "luxury" : "normal",
              }));
          }
        } catch {
          // Ignore an invalid shared snapshot and use the catalog table/local cache.
        }
      }
      if (!remote.error && remote.data) {
        const stored = browserLocalStorage.getItem("fanzzy-categories");
        let localCategories: Array<{ name: string; pieces: number; image?: string; section?: CategorySection }> = [];
        if (stored) {
          try {
            const parsed = JSON.parse(stored) as Array<{ name?: string; pieces?: number; image?: string; section?: CategorySection }>;
            if (Array.isArray(parsed)) {
              localCategories = parsed
                .filter((category) => typeof category.name === "string" && category.name.trim())
                .map((category) => ({
                  name: category.name!.trim(),
                  pieces: Number(category.pieces) || 0,
                  image: category.image || "",
                  section: category.section === "luxury" ? "luxury" : "normal",
                }));
            }
          } catch {
            browserLocalStorage.removeItem("fanzzy-categories");
          }
        }
        const knownCategories = mergeCatalogCategories(sharedCategories, localCategories);
        const categoryIdentity = (name: string, section: CategorySection = "normal") => `${name.trim().toLowerCase()}::${section}`;
        const localCategoryByIdentity = new Map(knownCategories.map((category) => [categoryIdentity(category.name, category.section), category]));
        const localCategoryByExactName = new Map<string, { name: string; pieces: number; image?: string; section?: CategorySection } | null>();
        knownCategories.forEach((category) => {
          const key = category.name.trim().toLowerCase();
          const previous = localCategoryByExactName.get(key);
          localCategoryByExactName.set(key, previous && previous.section !== category.section ? null : category);
        });
        const mapped = remote.data.map((category) => ({
          name: category.name,
          pieces: category.pieces,
          image: category.image || "",
          section: localCategoryByIdentity.get(categoryIdentity(category.name, category.section || "normal"))?.section || localCategoryByExactName.get(category.name.trim().toLowerCase())?.section || category.section || "normal",
        }));
        const remoteIdentities = new Set(mapped.map((category) => categoryIdentity(category.name, category.section)));
        const nextCategories = inferLegacyCategorySections([
          ...mapped,
          ...knownCategories.filter((category) => !remoteIdentities.has(categoryIdentity(category.name, category.section))),
        ]);
        setCatalogCategories(nextCategories);
        persistCategories(nextCategories, false);
        return;
      }
      if (sharedCategories.length) {
        setCatalogCategories(inferLegacyCategorySections(sharedCategories));
        return;
      }
      readLocalCategories();
    };
    const syncCategories = () => readLocalCategories();
    void loadCategories();
    window.addEventListener("fanzzy-categories-updated", syncCategories);
    window.addEventListener("storage", syncCategories);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-categories-updated", syncCategories);
      window.removeEventListener("storage", syncCategories);
    };
  }, []);
  useEffect(() => {
    let active = true;
    const loadDamages = async () => {
      const remote = await fetchStoreSetting("productDamages");
      const stored = remote.value || browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (active && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          setProductDamages(parsed);
          persistProductDamages(parsed);
        }
      } catch {
        if (active) setProductDamages({});
      }
    };
    void loadDamages();
    const syncDamages = () => {
      const stored = browserLocalStorage.getItem(localProductDamagesKey);
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as ProductDamageMap;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) setProductDamages(parsed);
      } catch {
        // Ignore malformed local damage history.
      }
    };
    window.addEventListener("fanzzy-product-damages-updated", syncDamages);
    window.addEventListener("storage", syncDamages);
    return () => {
      active = false;
      window.removeEventListener("fanzzy-product-damages-updated", syncDamages);
      window.removeEventListener("storage", syncDamages);
    };
  }, []);
  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      const [
        remote,
        barcodeRemote,
        hsnCodeRemote,
        billNameRemote,
        supplierNameRemote,
        pricingRemote,
        variantsRemote,
        variantTypeRemote,
        sizesRemote,
        sizeStockRemote,
        imageAdjustmentsRemote,
        promotionalOffersRemote,
        productDetailsRemote,
        weightedCostsRemote,
        purchaseEntriesRemote,
      ] = await Promise.all([
        fetchCatalogProducts(),
        fetchStoreSetting("productBarcodes"),
        fetchStoreSetting("productHsnCodes"),
        fetchStoreSetting("productBillNames"),
        fetchStoreSetting("productSupplierNames"),
        fetchStoreSetting("productPricing"),
        fetchStoreSetting("productVariants"),
        fetchStoreSetting("productVariantType"),
        fetchStoreSetting("productSizes"),
        fetchStoreSetting("productSizeStock"),
        fetchStoreSetting("productImageAdjustments"),
        fetchStoreSetting("promotionalOffers"),
        fetchStoreSetting(productDetailsSettingKey),
        fetchStoreSetting(weightedAverageCostsSettingKey),
        fetchStoreSetting("purchaseEntries"),
      ]);
      // Product creation only requires the shared catalogue. The remaining
      // reads are optional metadata and must not leave a local product form
      // permanently disabled when an older database has not stored one yet.
      const productSetupError = Boolean(remote.error);
      if (active && productDialogOnly && productSetupError) setProductDialogError("Could not load product setup. Close and reopen this form to try again.");
      const storedPromotionalOffers = promotionalOffersRemote.value || browserLocalStorage.getItem(promotionStorageKey);
      if (storedPromotionalOffers) {
        try {
          const parsed = JSON.parse(storedPromotionalOffers) as unknown[];
          if (Array.isArray(parsed)) setPromotionOffers(parsed.flatMap((value) => { const offer = normalizePromotionOffer(value); return offer ? [offer] : []; }));
        } catch {
          setPromotionOffers([]);
        }
      }
      let barcodeMap: Record<string, string> = {};
      let hsnCodeMap: Record<string, string> = {};
      let billNameMap: Record<string, string> = {};
      let supplierNameMap: Record<string, string> = {};
      let pricingMap: Record<string, ProductPricingRule> = {};
      let variantsMap: Record<string, ProductVariant[]> = {};
      let variantTypeMap: Record<string, ProductVariantType> = {};
      let sizesMap: Record<string, string[]> = {};
      let sizeStockMap: Record<string, Record<string, number>> = {};
      let imageAdjustmentsMap: Record<string, ProductImageAdjustments> = {};
      const productDetailsMap = parseProductDetails(
        productDetailsRemote.value || browserLocalStorage.getItem(localProductDetailsKey),
      );
      const weightedCostsMap = parseWeightedAverageCosts(
        weightedCostsRemote.value || browserLocalStorage.getItem(localWeightedAverageCostsKey),
      );
      const purchaseSupplierNameMap = supplierAssignmentsFromPurchases(
        purchaseEntriesRemote.value || browserLocalStorage.getItem(localPurchaseEntriesKey),
      );
      if (barcodeRemote.value) {
        try {
          const parsed = JSON.parse(barcodeRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            barcodeMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
            );
          }
        } catch {
          barcodeMap = {};
        }
      }
      if (hsnCodeRemote.value) {
        try {
          const parsed = JSON.parse(hsnCodeRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            hsnCodeMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
            );
          }
        } catch {
          hsnCodeMap = {};
        }
      }
      if (billNameRemote.value) {
        try {
          const parsed = JSON.parse(billNameRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            billNameMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
            );
          }
        } catch {
          billNameMap = {};
        }
      }
      if (supplierNameRemote.value) {
        try {
          const parsed = JSON.parse(supplierNameRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            supplierNameMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
            );
          }
        } catch {
          supplierNameMap = {};
        }
      }
      if (pricingRemote.value) {
        try {
          const parsed = JSON.parse(pricingRemote.value) as Record<string, ProductPricingRule>;
          if (parsed && typeof parsed === "object") pricingMap = parsed;
        } catch {
          pricingMap = {};
        }
      }
      if (variantsRemote.value) {
        try {
          const parsed = JSON.parse(variantsRemote.value) as Record<string, ProductVariant[]>;
          if (parsed && typeof parsed === "object") variantsMap = parsed;
        } catch {
          variantsMap = {};
        }
      }
      if (variantTypeRemote.value) {
        try {
          const parsed = JSON.parse(variantTypeRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            variantTypeMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, ProductVariantType] => entry[1] === "normal" || entry[1] === "size"),
            );
          }
        } catch {
          variantTypeMap = {};
        }
      }
      if (sizesRemote.value) {
        try {
          const parsed = JSON.parse(sizesRemote.value) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") {
            sizesMap = Object.fromEntries(
              Object.entries(parsed).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((size) => typeof size === "string")),
            );
          }
        } catch {
          sizesMap = {};
        }
      }
      if (sizeStockRemote.value) {
        try {
          const parsed = JSON.parse(sizeStockRemote.value) as Record<string, Record<string, number>>;
          if (parsed && typeof parsed === "object") sizeStockMap = parsed;
        } catch { sizeStockMap = {}; }
      }
      if (imageAdjustmentsRemote.value) {
        try {
          const parsed = JSON.parse(imageAdjustmentsRemote.value) as Record<string, ProductImageAdjustments>;
          if (parsed && typeof parsed === "object") imageAdjustmentsMap = parsed;
        } catch {
          imageAdjustmentsMap = {};
        }
      }
      const localVariantsMap: Record<string, ProductVariant[]> = {};
      const localSizesMap: Record<string, string[]> = {};
      const storedVariantCache = browserLocalStorage.getItem(localProductVariantsKey);
      if (storedVariantCache) {
        try {
          const parsed = JSON.parse(storedVariantCache) as Record<string, ProductVariant[]>;
          if (parsed && typeof parsed === "object") {
            Object.entries(parsed).forEach(([key, variants]) => {
              if (Array.isArray(variants) && variants.length) localVariantsMap[key] = variants;
            });
          }
        } catch {
          // Ignore malformed local variant cache.
        }
      }
      const storedCatalog = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      if (storedCatalog) {
        try {
          const parsed = JSON.parse(storedCatalog) as Array<{ sku?: string; variants?: ProductVariant[]; sizes?: string[] }>;
          if (Array.isArray(parsed)) {
            parsed.forEach((product) => {
              if (product.sku && product.variants?.length) localVariantsMap[product.sku] = product.variants;
              if (product.sku && product.sizes?.length) localSizesMap[product.sku] = product.sizes;
            });
          }
        } catch {
          // Ignore malformed local catalog data.
        }
      }
      if (active && !remote.error && remote.data !== null) {
        const mappedCatalog: AdminProduct[] = remote.data.filter((product) => !isDemoProduct(product)).map((product) => {
          const savedAdjustments = imageAdjustmentsMap[product.sku];
          const variants = variantsMap[product.sku]?.length ? variantsMap[product.sku] : localVariantsMap[product.sku] || [];
          const sizes = sizesMap[product.sku]?.length
            ? sizesMap[product.sku]
            : localSizesMap[product.sku]?.length
              ? localSizesMap[product.sku]
              : Array.from(new Set(variants.map((variant) => variant.size).filter((size): size is string => Boolean(size))));
          const savedSizeStock = sizeStockMap[product.sku] || {};
          const sizeStock = Object.keys(savedSizeStock).length
            ? savedSizeStock
            : Object.fromEntries(variants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!]));
          const supplierName = supplierNameMap[product.sku] || purchaseSupplierNameMap[product.sku] || "";
          const productDetails = productDetailsMap[product.sku] || {};
          const weightedCost = weightedCostsMap[product.sku];
          const gstRate = pricingMap[product.sku]?.gstRate || 0;
          const savedMarkup = pricingMap[product.sku]?.markup;
          const markup = savedMarkup ?? Number(calculateMarkupFromSellingPrice(`₹${(product.cost ?? 0).toLocaleString("en-IN")}`, String(gstRate), String(product.price)));
          const normalizedMarkup = Number.isFinite(markup) ? markup : 0;
          const pricing = calculatePricing(`₹${(product.cost ?? 0).toLocaleString("en-IN")}`, String(gstRate), String(normalizedMarkup));
          return {
          name: product.name,
          price: normalizeWholeSellingPrice(product.price),
           cost: `₹${(product.cost ?? 0).toLocaleString("en-IN")}`,
           compareAt: product.compareAt,
          sku: product.sku,
          category: product.category,
          stock: product.stock,
          status: product.status,
          customerVisible: product.customerVisible !== false,
          image: product.image || adminPlaceholderImage,
          hoverImage:
            product.hoverImage || product.image || adminPlaceholderImage,
          barcode: barcodeMap[product.sku] || product.barcode || "",
          hsnCode: hsnCodeMap[product.sku] || "",
          billName: billNameMap[product.sku] || "",
          supplierName,
          description: productDetails.description || "",
          unit: productDetails.unit || "Pieces",
          returnEligible: productDetails.returnEligible !== false,
          weightedAverageCost: weightedCost?.cost,
          weightedAverageQuantity: weightedCost?.quantity,
          gstRate,
          markup: normalizedMarkup,
           priceMode: pricingMap[product.sku]?.priceMode === "automatic" ? "automatic" : "manual",
          costWithGst: pricing.costWithGst,
           sizes,
           sizeStock,
           variantType: variantTypeMap[product.sku] || (sizes.length ? "size" : "normal"),
           variants: variants.map((variant, index) => ({
            ...variant,
            adjustments: normalizeImageAdjustments(savedAdjustments?.variants?.[index] || variant.adjustments),
          })),
          imageAdjustments: normalizeImageAdjustments(savedAdjustments?.image),
          hoverImageAdjustments: normalizeImageAdjustments(savedAdjustments?.hoverImage),
        };
        });
        const barcodeResult = ensureProductBarcodes(mappedCatalog);
        const mapped = barcodeResult.products;
        if (barcodeResult.changed) void saveProductBarcodes(mapped);
        // Supabase is the shared catalog. Never merge stale local records back
        // into it, otherwise a product deleted on one device can be resurrected
        // by an older localStorage snapshot on another device.
        setProducts(mapped);
        if (productDialogOnly && !productSetupError) setProductDialogReady(true);
        persistCatalog(mapped);
        return;
      }
      const stored = browserLocalStorage.getItem(dataCacheKey("fanzzy-products"));
      if (!stored) return;
      try {
        const parsed = JSON.parse(stored) as Array<
          Partial<AdminProduct> & {
            id?: string;
            price?: number | string;
            cost?: number | string;
          }
        >;
        if (active && Array.isArray(parsed) && parsed.length) {
          const mappedCatalog = parsed
              .filter(
                (product) =>
                  typeof product.name === "string" && product.name.trim() && !isDemoProduct(product),
              )
              .map((product, index) => {
                const rawPrice = product.price as number | string | undefined;
                const rawCost = product.cost as number | string | undefined;
                const sku =
                  product.sku ||
                  product.id?.toUpperCase() ||
                  `FZ-IMP-${String(index + 1).padStart(2, "0")}`;
                const localVariants = product.variants?.length ? product.variants : variantsMap[sku]?.length ? variantsMap[sku] : localVariantsMap[sku] || [];
                const localSizes = product.sizes?.length ? product.sizes : sizesMap[sku]?.length ? sizesMap[sku] : localSizesMap[sku] || Array.from(new Set(localVariants.map((variant) => variant.size).filter((size): size is string => Boolean(size))));
                const localSizeStock = product.sizeStock || sizeStockMap[sku] || Object.fromEntries(localVariants.filter((variant) => variant.size && variant.stock !== undefined).map((variant) => [variant.size!, variant.stock!]));
                const supplierName = product.supplierName || supplierNameMap[sku] || purchaseSupplierNameMap[sku] || "";
                const productDetails = productDetailsMap[sku] || {};
                const weightedCost = weightedCostsMap[sku];
                const gstRate = product.gstRate ?? pricingMap[sku]?.gstRate ?? 0;
                const savedMarkup = product.markup ?? pricingMap[sku]?.markup;
                const markup = savedMarkup ?? Number(calculateMarkupFromSellingPrice(String(rawCost ?? "₹0"), String(gstRate), String(rawPrice ?? "₹0")));
                const normalizedMarkup = Number.isFinite(markup) ? markup : 0;
                const pricing = calculatePricing(String(rawCost ?? "₹0"), String(gstRate), String(normalizedMarkup));
                return {
                  name: product.name!.trim(),
                  price: normalizeWholeSellingPrice(rawPrice ?? "₹0"),
                  cost:
                    typeof rawCost === "number"
                      ? `₹${rawCost.toLocaleString("en-IN")}`
                      : rawCost || "₹0",
                  compareAt: typeof product.compareAt === "number" ? product.compareAt : undefined,
                  sku,
                  category: product.category || "Uncategorised",
                  stock: product.stock ?? 0,
                  status: product.status ?? "Published",
                  customerVisible: product.customerVisible !== false,
                  image: product.image || adminPlaceholderImage,
                  hoverImage:
                    product.hoverImage ||
                    product.image ||
                    adminPlaceholderImage,
                  barcode: product.barcode || barcodeMap[sku] || "",
                  hsnCode: product.hsnCode || hsnCodeMap[sku] || "",
                  billName: product.billName || billNameMap[sku] || "",
                  supplierName,
                  description: product.description || productDetails.description || "",
                  unit: product.unit || productDetails.unit || "Pieces",
                  returnEligible: product.returnEligible ?? productDetails.returnEligible ?? true,
                  weightedAverageCost: product.weightedAverageCost ?? weightedCost?.cost,
                  weightedAverageQuantity: product.weightedAverageQuantity ?? weightedCost?.quantity,
                  gstRate,
                  markup: normalizedMarkup,
                  priceMode: product.priceMode ?? pricingMap[sku]?.priceMode ?? "manual",
                  costWithGst: pricing.costWithGst,
           sizes: localSizes,
           sizeStock: localSizeStock,
           variantType: product.variantType || variantTypeMap[sku] || (localSizes.length ? "size" : "normal"),
           variants: localVariants,
                };
              });
          const barcodeResult = ensureProductBarcodes(mappedCatalog);
          const mapped = barcodeResult.products;
          if (barcodeResult.changed) void saveProductBarcodes(mapped);
          setProducts(mapped);
          persistCatalog(mapped);
        }
      } catch {
        browserLocalStorage.removeItem(dataCacheKey("fanzzy-products"));
      }
    };
    void loadProducts();
    const refreshProducts = () => { void loadProducts(); };
    const refreshProductsFromStorage = (event: StorageEvent) => {
      if (!event.key || event.key === dataCacheKey("fanzzy-products") || event.key === localProductVariantsKey) refreshProducts();
    };
    const unsubscribeFromCatalogProducts = subscribeToCatalogProducts(refreshProducts);
    window.addEventListener("storage", refreshProductsFromStorage);
    return () => {
      active = false;
      unsubscribeFromCatalogProducts();
      window.removeEventListener("storage", refreshProductsFromStorage);
    };
  }, []);
  const resolveProductCategory = useMemo(() => createProductCategoryResolver(catalogCategories), [catalogCategories]);
  const categoryOptions = useMemo(
    () => {
      const optionsByKey = new Map<string, string>();
      [
        ...catalogCategories.map((category) => resolveProductCategory(category.name)),
        ...products.map((product) => resolveProductCategory(product.category)),
      ].filter(Boolean).forEach((category) => optionsByKey.set(category.toLowerCase(), category));
      return Array.from(optionsByKey.values()).sort((a, b) => a.localeCompare(b));
    },
    [catalogCategories, products, resolveProductCategory],
  );
  useEffect(() => {
    if (productCategoryFilter === "all") return;
    const matchingCategory = categoryOptions.find((category) => category.toLowerCase() === productCategoryFilter.toLowerCase());
    if (!matchingCategory) {
      setProductCategoryFilter("all");
    } else if (matchingCategory !== productCategoryFilter) {
      setProductCategoryFilter(matchingCategory);
    }
  }, [categoryOptions, productCategoryFilter]);
  const productMatchesBaseFilters = useCallback((product: AdminProduct) => {
    const query = productSearch.trim().toLowerCase();
    const variants = product.variants || [];
    const matchesSearch = !query || [
      product.name,
      product.sku,
      product.barcode,
      product.category,
      ...(product.sizes || []),
      ...variants.map((variant) => variant.name),
    ].some((value) => String(value || "").toLowerCase().includes(query));
    const matchesCategory = productCategoryFilter === "all"
      || resolveProductCategory(product.category).toLowerCase() === productCategoryFilter.trim().toLowerCase();
    const matchesVariant = productVariantFilter === "all"
      || (productVariantFilter === "with-variants" && productHasVariantsForFilter(product));
    return matchesSearch && matchesCategory && matchesVariant;
  }, [productCategoryFilter, productSearch, productVariantFilter, resolveProductCategory]);
  const productSuppliers = useMemo(
    () => supplierOptionsForProducts(products.filter(productMatchesBaseFilters)),
    [productMatchesBaseFilters, products],
  );
  const supplierFormOptions = useMemo(
    () => supplierOptionsForProducts([
      ...products,
      ...suppliers.map((supplier) => ({ supplierName: supplier.name })),
    ]),
    [products, suppliers],
  );
  useEffect(() => {
    if (productSupplierFilter === "all") return;
    if (!productSuppliers.some((supplier) => supplierFilterKey(supplier) === supplierFilterKey(productSupplierFilter))) {
      setProductSupplierFilter("all");
    }
  }, [productSupplierFilter, productSuppliers]);
  const filteredProducts = useMemo(
    () => products.filter((product) => productMatchesBaseFilters(product)
      && matchesProductSupplierFilter(product, productSupplierFilter)),
    [productMatchesBaseFilters, productSupplierFilter, products],
  );
  const selectedBarcodeProductCount = Object.keys(selectedBarcodeCopies).length;
  const selectedBarcodeLabelCount = Object.values(selectedBarcodeCopies).reduce((sum, copies) => sum + copies, 0);
  const allVisibleBarcodesSelected = filteredProducts.length > 0
    && filteredProducts.every((product) => Boolean(selectedBarcodeCopies[product.sku]));
  const selectedStockRows = useMemo(() => selectedProduct ? stockRowsForProduct(selectedProduct) : [], [selectedProduct]);
  const damageOptions = useMemo(() => {
    if (!selectedProduct) return [];
    const variants = selectedProduct.variants || [];
    if (variants.length) {
      return variants.map((variant, index) => {
        const label = isSizeTrackedProduct(selectedProduct)
          ? (variant.size || variant.name || `Size ${index + 1}`)
          : (variant.name || `Option ${index + 1}`);
        const stock = selectedStockRows.find((row) => stockOptionKey(row.variantName) === stockOptionKey(label))?.quantity ?? 0;
        return { key: `variant:${index}`, label, stock, index };
      });
    }
    if (isSizeTrackedProduct(selectedProduct) && selectedProduct.sizes?.length) {
      return selectedProduct.sizes.map((size) => ({
        key: `size:${size}`,
        label: `Size ${size}`,
        stock: selectedStockRows.find((row) => stockOptionKey(row.variantName) === stockOptionKey(size))?.quantity ?? 0,
        size,
      }));
    }
    return [];
  }, [selectedProduct, selectedStockRows]);
  const selectedLiveStock = useMemo(() => {
    if (!selectedProduct) return 0;
    return selectedStockRows.reduce((total, row) => total + row.quantity, 0);
  }, [selectedProduct, selectedStockRows]);
  const handleManualStockSaved = (sku: string, saved: SavedStock) => {
    const updated = (product: AdminProduct) => {
      if (product.sku !== sku) return product;
      const variants = (product.variants || []).map((variant, index) => {
        const label = isSizeTrackedProduct(product) ? variant.size || variant.name || `Size ${index + 1}` : variant.name || `Option ${index + 1}`;
        const matched = Object.entries(saved.variantStocks).find(([name]) => stockOptionKey(name) === stockOptionKey(label || ""));
        return { ...variant, stock: matched?.[1] ?? variant.stock };
      });
      return { ...product, stock: saved.stock, status: saved.status, variants, sizeStock: Object.keys(saved.sizeStock).length ? saved.sizeStock : product.sizeStock };
    };
    setProducts((current) => current.map(updated));
    setSelectedProduct((current) => current ? updated(current) : current);
    setStockFormOpen(false);
    onNotify("Stock adjustment saved and verified");
  };
  const updateField = (field: keyof typeof newProduct, value: string) =>
    setNewProduct((current) => {
      const next = {
        ...current,
        [field]: value,
        ...(field === "name"
          ? { sku: createSku(value, current.category, products) }
          : {}),
      };
      if (field === "cost" || field === "gstRate" || field === "markup" || field === "category") {
        const pricing = calculatePricing(next.cost, next.gstRate, next.markup, true);
        next.costWithGst = pricing.costWithGst;
        if (next.priceMode === "automatic" && parseMoney(next.cost) > 0) next.price = pricing.price;
      }
      return next;
    });
  const openDamageForm = useCallback((product: AdminProduct) => {
    if (damageSaveLock.current) return;
    setStockFormOpen(false);
    if (damagePendingSave.current) {
      setSelectedProduct(damagePendingSave.current.product);
      setDamageFormOpen(true);
      return;
    }
    setSelectedProduct(product);
    setIsAdding(false);
    setIsEditing(false);
    setDamageQuantity("1");
    setDamageReason("");
    setDamageVariantKey("");
    setDamageFieldErrors({});
    setDamageSubmitError("");
    setDamageRetryPending(false);
    setDamageFormOpen(true);
  }, []);
  useEffect(() => {
    if (!damageProductSku || handledDamageSkuRef.current === damageProductSku) return;
    const product = products.find((item) => item.sku === damageProductSku);
    if (!product) return;
    handledDamageSkuRef.current = damageProductSku;
    openDamageForm(product);
    onDamageRequestHandled?.();
  }, [damageProductSku, onDamageRequestHandled, openDamageForm, products]);
  const saveDamage = async () => {
    if (!selectedProduct || damageSaveLock.current) return;
    const showFieldError = (field: DamageField, message: string) => {
      setDamageFieldErrors((errors) => ({ ...errors, [field]: message }));
      requestAnimationFrame(() => {
        const input = damageFormRef.current?.querySelector<HTMLElement>(`[name="${field}"]`);
        input?.focus({ preventScroll: true });
        input?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    };
    setDamageSubmitError("");
    if (damagePendingSave.current) {
      damageSaveLock.current = true;
      setDamageSaving(true);
      try {
        await damagePendingSave.current.task.save();
        damagePendingSave.current.commit();
        damagePendingSave.current = null;
        setDamageRetryPending(false);
      } catch (error) {
        setDamageSubmitError(error instanceof Error ? error.message : "Could not save damage. Retry this adjustment.");
      } finally {
        damageSaveLock.current = false;
        setDamageSaving(false);
      }
      return;
    }
    const { quantity, reason, errors } = validateDamageFields(damageQuantity, damageReason);
    setDamageFieldErrors(errors);
    const firstError = Object.entries(errors)[0] as [DamageField, string] | undefined;
    if (firstError) return showFieldError(...firstError);
    damageSaveLock.current = true;
    setDamageSaving(true);

    try {
      const variants = (selectedProduct.variants || []).map((variant) => ({ ...variant }));
      const sizeStock = { ...(selectedProduct.sizeStock || {}) };
      let availableStock = Number(selectedProduct.stock) || 0;
      let stockScope = "Product stock";
      if (damageVariantKey.startsWith("variant:")) {
        const index = Number(damageVariantKey.split(":")[1]);
        const variant = variants[index];
        if (!variant) return showFieldError("variant", "Select a valid variant or size.");
        const label = selectedProduct.variantType === "size"
          ? (variant.size || variant.name || `Size ${index + 1}`)
          : (variant.name || `Option ${index + 1}`);
        availableStock = selectedProduct.variantType === "size"
          ? Number(variant.stock ?? sizeStock[label] ?? 0)
          : Number(variant.stock || 0);
        stockScope = label;
        if (quantity > availableStock) return showFieldError("quantity", `Only ${availableStock} units available for ${label}.`);
        variant.stock = availableStock - quantity;
        if (selectedProduct.variantType === "size") sizeStock[label] = availableStock - quantity;
      } else if (damageVariantKey.startsWith("size:")) {
        const size = damageVariantKey.slice(5);
        availableStock = Number(sizeStock[size] || 0);
        stockScope = `Size ${size}`;
        if (quantity > availableStock) return showFieldError("quantity", `Only ${availableStock} units available for Size ${size}.`);
        sizeStock[size] = availableStock - quantity;
      } else {
        if (damageOptions.length) return showFieldError("variant", "Select the variant or size that was damaged.");
        if (quantity > availableStock) return showFieldError("quantity", `Only ${availableStock} units available.`);
      }
      const liveStock = variants.length
        ? variants.reduce((total, variant) => total + Math.max(0, Number(variant.stock) || 0), 0)
        : selectedProduct.variantType === "size" && selectedProduct.sizes?.length
          ? selectedProduct.sizes.reduce((total, size) => total + Math.max(0, Number(sizeStock[size]) || 0), 0)
          : Math.max(0, availableStock - quantity);
      const updated: AdminProduct = {
        ...selectedProduct,
        stock: liveStock,
        sizeStock,
        variants,
        status: liveStock > 0 ? selectedProduct.status : "Draft",
      };
      const nextProducts = products.map((product) => product.sku === selectedProduct.sku ? updated : product);
      const nextRecord: ProductDamageRecord = {
        id: `damage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sku: selectedProduct.sku,
        productName: selectedProduct.name,
        quantity,
        reason,
        stockScope,
        createdAt: new Date().toISOString(),
      };
      const nextDamages: ProductDamageMap = {
        ...productDamages,
        [selectedProduct.sku]: [...(productDamages[selectedProduct.sku] || []), nextRecord],
      };
      const pending = {
        product: selectedProduct,
        task: createDamageSaveTask([
          { label: "product stock", save: () => saveCatalogProduct(toCatalogProduct(updated)) },
          { label: "product sizes", save: () => saveProductSizes(nextProducts) },
          { label: "size stock", save: () => saveProductSizeStock(nextProducts) },
          { label: "variant stock", save: () => saveProductVariants(nextProducts) },
          { label: "variant types", save: () => saveProductVariantTypes(nextProducts) },
          { label: "damage history", save: () => saveStoreSetting("productDamages", JSON.stringify(nextDamages)) },
        ]),
        commit: () => {
          setProducts(nextProducts);
          setSelectedProduct(updated);
          setProductDamages(nextDamages);
          persistCatalog(nextProducts);
          persistProductDamages(nextDamages);
          setDamageFormOpen(false);
          onNotify(`${quantity} damaged unit${quantity === 1 ? "" : "s"} recorded`);
        },
      };
      damagePendingSave.current = pending;
      setDamageRetryPending(true);
      await pending.task.save();
      pending.commit();
      damagePendingSave.current = null;
      setDamageRetryPending(false);
    } catch (error) {
      setDamageSubmitError(error instanceof Error ? error.message : "Could not save damage. Please retry.");
    } finally {
      damageSaveLock.current = false;
      setDamageSaving(false);
    }
  };
  const updateNewSizes = (value: string) => setNewProduct((current) => {
    const sizes = parseProductSizes(value);
    const sizeStock = Object.fromEntries(sizes.map((size) => [size, current.sizeStock[size] ?? ""]));
    return { ...current, sizes: value, sizeStock };
  });
  const openAddProduct = useCallback((scannedFile?: File, scannedPreview?: string) => {
    setProductFormError(null);
    setNewProduct({
      name: "",
      category: "Earrings",
      price: "₹",
      cost: "₹",
      stock: "",
      sku: "",
      barcode: "",
      hsnCode: "",
      billName: "",
      supplierName: "",
      description: "",
      unit: "Pieces",
      returnEligible: true,
      customerVisible: false,
      markup: "50",
      gstRate: "",
      priceMode: "automatic",
      costWithGst: "₹",
      sizes: "",
      sizeStock: {},
      variants: [],
      variantType: "normal",
    });
    setNewProductImage(scannedPreview || adminPlaceholderImage);
    setNewProductFile(scannedFile || null);
    setNewProductHoverImage(adminPlaceholderImage);
    setNewProductHoverFile(null);
    setNewImageAdjustments(defaultImageAdjustments);
    setNewHoverAdjustments(defaultImageAdjustments);
    setNewImageAdjustmentsEnabled(false);
    setNewHoverAdjustmentsEnabled(false);
    setNewVariantAdjustmentsEnabled(false);
    setSelectedProduct(null);
    setIsEditing(false);
    setIsAdding(true);
  }, []);
  const dismissAddProduct = useCallback(() => {
    setIsAdding(false);
    onProductDialogClose?.();
  }, [onProductDialogClose]);
  const closeProductDetails = () => {
    setProductFormError(null);
    setSelectedProduct(null);
    setIsEditing(false);
    setStockFormOpen(false);
  };
  const printBarcode = async (product: AdminProduct) => {
    if (printingBarcodeSku || printingMultipleBarcodes) return;
    if (!product.barcode?.trim()) return onNotify("This product does not have a barcode yet");
    setPrintingBarcodeSku(product.sku);
    try {
      const result = await printProductBarcode({ productName: product.name, sku: product.sku, barcode: product.barcode, price: product.price, copies: 1 });
      onNotify(result.preview === "inline" ? `${product.name} barcode labels ready to print or download` : `${product.name} barcode print preview opened`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Could not print the barcode label");
    } finally {
      setPrintingBarcodeSku(null);
    }
  };
  const toggleBarcodeSelection = (product: AdminProduct, selected: boolean) => {
    setSelectedBarcodeCopies((current) => {
      if (selected) return { ...current, [product.sku]: current[product.sku] || 1 };
      const next = { ...current };
      delete next[product.sku];
      return next;
    });
  };
  const updateBarcodeCopies = (sku: string, value: string) => {
    const copies = Math.min(100, Math.max(1, Math.floor(Number(value) || 1)));
    setSelectedBarcodeCopies((current) => ({ ...current, [sku]: copies }));
  };
  const printSelectedBarcodes = async () => {
    if (printingBarcodeSku || printingMultipleBarcodes) return;
    const jobs = products.flatMap((product) => {
      const copies = selectedBarcodeCopies[product.sku];
      return copies && product.barcode?.trim()
        ? [{ productName: product.name, sku: product.sku, barcode: product.barcode, price: product.price, copies }]
        : [];
    });
    if (!jobs.length) return onNotify("Select at least one product to print");
    setPrintingMultipleBarcodes(true);
    try {
      const result = await printProductBarcodes(jobs);
      onNotify(`${result.printedLabels} barcode label${result.printedLabels === 1 ? "" : "s"} ready to print${result.preview === "inline" ? " or download" : ""}`);
      setSelectedBarcodeCopies({});
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "Could not print the selected barcode labels");
    } finally {
      setPrintingMultipleBarcodes(false);
    }
  };
  const saveProduct = async () => {
    if (!newProduct.name.trim()) return focusRequiredProductField("new-name", "Product name is required.", newProductNameInputRef.current);
    if (!newProduct.hsnCode.trim()) return focusRequiredProductField("new-hsn", "HSN code is required.", newProductHsnInputRef.current);
    const productSku =
      newProduct.sku.trim() ||
      createSku(newProduct.name, newProduct.category, products);
    const requestedBarcode = newProduct.barcode.trim();
    if (requestedBarcode && !isFiveDigitBarcode(requestedBarcode)) {
      return focusRequiredProductField("new-barcode", "Barcode must be exactly five digits, or leave it blank to generate one automatically.", newProductBarcodeInputRef.current);
    }
    if (requestedBarcode && products.some((product) => product.barcode?.trim() === requestedBarcode)) {
      return focusRequiredProductField("new-barcode", "That barcode is already assigned to another product.", newProductBarcodeInputRef.current);
    }
    const usedBarcodes = new Set(products.map((product) => product.barcode?.trim()).filter((barcode): barcode is string => Boolean(barcode)));
    const productBarcode = requestedBarcode || createProductBarcode(productSku, usedBarcodes);
    let productImage = newProductImage;
    let productHoverImage = newProductHoverImage;
    let imageSavedLocally = false;
    if (newProductFile) {
      try {
        productImage = await makeLocalImage(newProductFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(newProductFile, "products");
        if (upload.error || !upload.url) {
          // Keep the compact preview and finish saving locally when storage is unavailable.
          imageSavedLocally = true;
        } else {
          productImage = upload.url;
        }
      }
    }
    if (newProductHoverFile) {
      try {
        productHoverImage = await makeLocalImage(newProductHoverFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(newProductHoverFile, "products");
        if (upload.url && !upload.error) productHoverImage = upload.url;
        else imageSavedLocally = true;
      }
    }
    const newProductSizes = newProduct.variantType === "size" && newProduct.variants.length
      ? newProduct.variants.map((variant) => (variant.size || variant.name).trim()).filter(Boolean)
      : parseProductSizes(newProduct.sizes);
    // Creation defines the catalogue only. Ignore stale form quantities so
    // stock can be introduced once, through a confirmed purchase receipt.
    const newProductSizeStock = Object.fromEntries(newProductSizes.map((size) => [size, 0]));
    const newProductVariants = newProduct.variants.map((variant) => ({ ...variant, stock: 0 }));
    const supplierName = newProduct.supplierName.trim();
    const productPricing = calculatePricing(
      newProduct.cost,
      newProduct.gstRate,
      newProduct.markup,
      true,
    );
    const productPrice = newProduct.priceMode === "automatic"
      ? normalizeWholeSellingPrice(productPricing.price)
      : normalizeWholeSellingPrice(newProduct.price);
    const product: AdminProduct = {
      name: newProduct.name.trim(),
      sku: productSku,
      createdAt: new Date().toISOString(),
      category: newProduct.category,
      stock: 0,
      price: productPrice,
      cost: newProduct.cost.trim() || "₹0",
      status: "Draft",
      image: productImage,
      hoverImage: productHoverImage,
      barcode: productBarcode,
      hsnCode: newProduct.hsnCode.trim(),
      billName: newProduct.billName.trim(),
      supplierName,
      description: newProduct.description.trim(),
      unit: newProduct.unit,
      returnEligible: newProduct.returnEligible,
      customerVisible: newProduct.customerVisible,
      gstRate: Number(newProduct.gstRate) || 0,
      markup: Number(newProduct.markup) || 0,
      priceMode: newProduct.priceMode,
      costWithGst: productPricing.costWithGst,
       sizes: newProductSizes,
       sizeStock: normalizeSizeStock(newProductSizeStock),
      variantType: newProduct.variantType,
      variants: newVariantAdjustmentsEnabled
        ? newProductVariants
        : newProductVariants.map((variant) => ({ ...variant, adjustments: defaultImageAdjustments })),
      imageAdjustments: newImageAdjustmentsEnabled ? newImageAdjustments : defaultImageAdjustments,
      hoverImageAdjustments: newHoverAdjustmentsEnabled ? newHoverAdjustments : defaultImageAdjustments,
    };
    const remoteError = await saveCatalogProduct(toCatalogProduct(product));
    if (remoteError && isSupabaseReady) {
      onNotify(`Could not save ${product.name}: ${remoteError.message.replace(/[.!?]+$/, "")}. The product was not added; your entries are still in the form.`);
      return;
    }
    void rememberProductInitialQuantity(product.sku, product.createdAt || new Date().toISOString(), product.stock);
    const nextProducts = [...products, product];
    setProducts(nextProducts);
    persistCatalog(nextProducts);
    // Finish the size/variant settings before reporting success so the
    // storefront cannot load the product row before its size metadata exists.
    await Promise.all([
      saveProductBarcodes(nextProducts),
      saveProductHsnCodes(nextProducts),
      saveProductBillNames(nextProducts),
      saveProductSupplierNames(nextProducts),
      saveProductPricing(nextProducts),
      saveProductDetails(nextProducts),
      saveProductSizes(nextProducts),
      saveProductSizeStock(nextProducts),
      saveProductVariants(nextProducts),
      saveProductVariantTypes(nextProducts),
      saveProductImageAdjustments(nextProducts),
    ]);
    setNewProduct({
      name: "",
      category: "Earrings",
      price: "₹",
      cost: "₹",
      stock: "",
      sku: "",
      barcode: "",
      hsnCode: "",
      billName: "",
      supplierName: "",
      description: "",
      unit: "Pieces",
      returnEligible: true,
      customerVisible: false,
      markup: "50",
      gstRate: "",
      priceMode: "manual",
      costWithGst: "₹",
      sizes: "",
      sizeStock: {},
      variants: [],
      variantType: "normal",
    });
    setNewProductImage(adminPlaceholderImage);
    setNewProductFile(null);
    setNewProductHoverImage(adminPlaceholderImage);
    setNewProductHoverFile(null);
    setNewImageAdjustments(defaultImageAdjustments);
    setNewHoverAdjustments(defaultImageAdjustments);
    setNewImageAdjustmentsEnabled(false);
    setNewHoverAdjustmentsEnabled(false);
    setNewVariantAdjustmentsEnabled(false);
    setIsAdding(false);
    onNotify(
      remoteError
        ? imageSavedLocally
          ? "Product and image saved locally; Supabase needs setup"
          : "Product saved locally; Supabase needs its tables"
        : imageSavedLocally
          ? "Product added; image saved locally until storage is connected"
          : `${product.name} added to the catalog`,
    );
    if (productDialogOnly) {
      window.dispatchEvent(new Event("fanzzy-products-updated"));
      onProductDialogClose?.();
    }
  };
  const uploadProductImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setNewProductFile(file);
    void makeLocalImage(file)
      .then(setNewProductImage)
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => setNewProductImage(String(reader.result));
        reader.readAsDataURL(file);
      });
  };
  const uploadProductHoverImage = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setNewProductHoverFile(file);
    void makeLocalImage(file)
      .then(setNewProductHoverImage)
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () => setNewProductHoverImage(String(reader.result));
        reader.readAsDataURL(file);
      });
  };
  const uploadEditHoverImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setEditHoverFile(file);
    void makeLocalImage(file)
      .then((value) =>
        setEditValues((current) => ({ ...current, hoverImage: value })),
      )
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () =>
          setEditValues((current) => ({
            ...current,
            hoverImage: String(reader.result),
          }));
        reader.readAsDataURL(file);
      });
  };
  const uploadEditImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setEditImageFile(file);
    void makeLocalImage(file)
      .then((value) =>
        setEditValues((current) => ({ ...current, image: value })),
      )
      .catch(() => {
        const reader = new FileReader();
        reader.onload = () =>
          setEditValues((current) => ({
            ...current,
            image: String(reader.result),
          }));
        reader.readAsDataURL(file);
      });
  };
  const uploadVariantImage = async (
    mode: "new" | "edit",
    index: number,
    file: File,
  ) => {
    let image = "";
    try {
      image = await makeLocalImage(file);
    } catch {
      image = URL.createObjectURL(file);
    }
    if (isSupabaseReady) {
      const upload = await uploadStoreImage(file, "products");
      if (upload.url && !upload.error) image = upload.url;
    }
    if (mode === "new") {
      setNewProduct((current) => ({
        ...current,
        variants: current.variants.map((variant, variantIndex) =>
          variantIndex === index ? { ...variant, image } : variant,
        ),
      }));
    } else {
      setEditValues((current) => ({
        ...current,
        variants: current.variants.map((variant, variantIndex) =>
          variantIndex === index ? { ...variant, image } : variant,
        ),
      }));
    }
  };
  const updateNewVariant = (
    index: number,
    field: keyof ProductVariant,
    value: string,
  ) =>
    setNewProduct((current) => ({
      ...current,
      variants: current.variants.map((variant, variantIndex) =>
        variantIndex === index ? { ...variant, [field]: value } : variant,
      ),
    }));
  const updateEditVariant = (
    index: number,
    field: keyof ProductVariant,
    value: string,
  ) =>
    setEditValues((current) => ({
      ...current,
      variants: current.variants.map((variant, variantIndex) =>
        variantIndex === index ? { ...variant, [field]: value } : variant,
      ),
    }));
  const updateNewVariantAdjustments = (index: number, adjustments: ImageAdjustments) =>
    setNewProduct((current) => ({
      ...current,
      variants: current.variants.map((variant, variantIndex) =>
        variantIndex === index ? { ...variant, adjustments } : variant,
      ),
    }));
  const updateEditVariantAdjustments = (index: number, adjustments: ImageAdjustments) =>
    setEditValues((current) => ({
      ...current,
      variants: current.variants.map((variant, variantIndex) =>
        variantIndex === index ? { ...variant, adjustments } : variant,
      ),
    }));
  const updateEditField = (field: keyof typeof editValues, value: string) =>
    setEditValues((current) => {
      const next = { ...current, [field]: value };
      if (field === "cost" || field === "gstRate" || field === "markup" || field === "category") {
        const pricing = calculatePricing(next.cost, next.gstRate, next.markup, true);
        next.costWithGst = pricing.costWithGst;
        if (next.priceMode === "automatic" && parseMoney(next.cost) > 0) next.price = pricing.price;
      }
      return next;
    });
  const updateEditSizes = (value: string) => setEditValues((current) => {
    const sizes = parseProductSizes(value);
    const sizeStock = Object.fromEntries(sizes.map((size) => [size, current.sizeStock[size] ?? ""]));
    return { ...current, sizes: value, sizeStock };
  });
  const startEditing = (product: AdminProduct) => {
    setProductFormError(null);
    setStockFormOpen(false);
    setSelectedProduct(product);
    setIsAdding(false);
    setIsEditing(true);
    const supplierName = product.supplierName || "";
    const effectiveCost = product.weightedAverageCost !== undefined ? formatMoney(product.weightedAverageCost) : product.cost;
    const savedMarkup = Number.isFinite(Number(product.markup)) ? Number(product.markup) : Number(calculateMarkupFromSellingPrice(effectiveCost, String(product.gstRate || 0), product.price));
    const markup = Number.isFinite(savedMarkup) ? savedMarkup : 0;
    const pricing = calculatePricing(effectiveCost, String(product.gstRate || 0), String(markup), true);
    setEditValues({
      name: product.name,
      category: product.category,
      price: product.priceMode === "automatic" && parseMoney(effectiveCost) > 0 ? pricing.price : product.price,
      cost: effectiveCost,
      stock: String(product.stock),
      sku: product.sku,
      image: product.image,
      hoverImage: product.hoverImage || product.image,
      barcode: product.barcode || "",
      hsnCode: product.hsnCode || "",
      billName: product.billName || "",
      supplierName,
      description: product.description || "",
      unit: product.unit || "Pieces",
      returnEligible: product.returnEligible !== false,
      customerVisible: product.customerVisible !== false,
      markup: String(markup),
      gstRate: String(product.gstRate || 0),
      priceMode: product.priceMode || "manual",
      costWithGst: pricing.costWithGst,
      sizes: product.sizes?.join(", ") || "",
      sizeStock: product.sizeStock || {},
      variants: product.variants?.length
        ? product.variants.map((variant) => product.variantType === "size" && !variant.size ? { ...variant, name: "", size: variant.name } : variant)
        : product.variantType === "size" && product.sizes?.length
          ? product.sizes.map((size) => ({ name: "", size, image: "", stock: product.sizeStock?.[size] }))
          : [],
      variantType: product.variantType || (product.sizes?.length ? "size" : "normal"),
    });
    setEditImageAdjustments(product.imageAdjustments || defaultImageAdjustments);
    setEditHoverAdjustments(product.hoverImageAdjustments || defaultImageAdjustments);
    setEditImageAdjustmentsEnabled(hasImageAdjustments(product.imageAdjustments));
    setEditHoverAdjustmentsEnabled(hasImageAdjustments(product.hoverImageAdjustments));
    setEditVariantAdjustmentsEnabled(product.variants?.some((variant) => hasImageAdjustments(variant.adjustments)) ?? false);
    setEditImageFile(null);
    setEditHoverFile(null);
  };
  const saveEdit = async () => {
    if (!selectedProduct) return;
    if (!editValues.name.trim()) return focusRequiredProductField("edit-name", "Product name is required.", editProductNameInputRef.current);
    if (!editValues.hsnCode.trim()) return focusRequiredProductField("edit-hsn", "HSN code is required.", editProductHsnInputRef.current);
    const editedSku = editValues.sku.trim() || selectedProduct.sku;
    const requestedBarcode = editValues.barcode.trim();
    if (requestedBarcode && !isFiveDigitBarcode(requestedBarcode)) {
      return focusRequiredProductField("edit-barcode", "Barcode must be exactly five digits, or leave it blank to generate one automatically.", editProductBarcodeInputRef.current);
    }
    if (requestedBarcode && products.some((product) => product.sku !== selectedProduct.sku && product.barcode?.trim() === requestedBarcode)) {
      return focusRequiredProductField("edit-barcode", "That barcode is already assigned to another product.", editProductBarcodeInputRef.current);
    }
    const usedBarcodes = new Set(products
      .filter((product) => product.sku !== selectedProduct.sku)
      .map((product) => product.barcode?.trim())
      .filter((barcode): barcode is string => Boolean(barcode)));
    const productBarcode = requestedBarcode || createProductBarcode(editedSku, usedBarcodes);
    let image = editValues.image || selectedProduct.image;
    let hoverImage = editValues.hoverImage || selectedProduct.image;
    let remoteImageError = false;
    if (editImageFile) {
      try {
        image = await makeLocalImage(editImageFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(editImageFile, "products");
        if (upload.url && !upload.error) image = upload.url;
        else remoteImageError = true;
      }
    }
    if (editHoverFile) {
      try {
        hoverImage = await makeLocalImage(editHoverFile);
      } catch {
        /* keep the preview */
      }
      if (isSupabaseReady) {
        const upload = await uploadStoreImage(editHoverFile, "products");
        if (upload.url && !upload.error) hoverImage = upload.url;
        else remoteImageError = true;
      }
    }
    const editProductSizes = editValues.variantType === "size" && editValues.variants.length
      ? editValues.variants.map((variant) => (variant.size || variant.name).trim()).filter(Boolean)
      : parseProductSizes(editValues.sizes);
    const editProductSizeStock = editValues.variantType === "size" && editValues.variants.length
      ? Object.fromEntries(editValues.variants.filter((variant) => (variant.size || variant.name).trim()).map((variant) => [(variant.size || variant.name).trim(), variant.stock === undefined ? "" : variant.stock])) as Record<string, number | "">
      : editValues.sizeStock;
    const supplierName = editValues.supplierName.trim();
    const productPricing = calculatePricing(editValues.cost, editValues.gstRate, editValues.markup, true);
    const productPrice = editValues.priceMode === "automatic"
      ? normalizeWholeSellingPrice(productPricing.price)
      : normalizeWholeSellingPrice(editValues.price || selectedProduct.price);
    const editedProductStock = getReportStockSummary({ stock: Number(editValues.stock) || 0, variantType: editValues.variantType, sizes: editProductSizes, sizeStock: Object.fromEntries(Object.entries(editProductSizeStock).map(([size, stock]) => [size, Number(stock) || 0])), variants: editValues.variants }).stock;
    const productHasSellableStock = hasSellableStock(
      editValues.stock,
      editValues.variantType,
      editProductSizes,
      editProductSizeStock,
      editValues.variants,
    );
    const updated: AdminProduct = {
      ...selectedProduct,
      name: editValues.name.trim(),
      category: editValues.category,
      price: productPrice,
      cost: editValues.cost.trim() || "₹0",
      stock: editedProductStock,
      sku: editedSku,
      status: productHasSellableStock && parseMoney(productPrice) > 0 ? "Published" : "Draft",
      image,
      hoverImage,
      barcode: productBarcode,
      hsnCode: editValues.hsnCode.trim(),
      billName: editValues.billName.trim(),
      supplierName,
      description: editValues.description.trim(),
      unit: editValues.unit,
      returnEligible: editValues.returnEligible,
      customerVisible: editValues.customerVisible,
      gstRate: Number(editValues.gstRate) || 0,
      markup: Number(editValues.markup) || 0,
      priceMode: editValues.priceMode,
      costWithGst: productPricing.costWithGst,
       sizes: editProductSizes,
       sizeStock: normalizeSizeStock(editProductSizeStock),
      variantType: editValues.variantType,
      variants: editVariantAdjustmentsEnabled
        ? editValues.variants
        : editValues.variants.map((variant) => ({ ...variant, adjustments: defaultImageAdjustments })),
      imageAdjustments: editImageAdjustmentsEnabled ? editImageAdjustments : defaultImageAdjustments,
      hoverImageAdjustments: editHoverAdjustmentsEnabled ? editHoverAdjustments : defaultImageAdjustments,
    };
    const remoteError = await saveCatalogProduct(toCatalogProduct(updated));
    if (!remoteError && updated.sku !== selectedProduct.sku)
      await removeCatalogProduct(selectedProduct.sku);
    const nextProducts = products.map((product) =>
      product.sku === selectedProduct.sku ? updated : product,
    );
    setProducts(nextProducts);
    persistCatalog(nextProducts);
    await Promise.all([
      saveProductBarcodes(nextProducts),
      saveProductHsnCodes(nextProducts),
      saveProductBillNames(nextProducts),
      saveProductSupplierNames(nextProducts),
      saveProductPricing(nextProducts),
      saveProductDetails(nextProducts),
      saveProductSizes(nextProducts),
      saveProductSizeStock(nextProducts),
      saveProductVariants(nextProducts),
      saveProductVariantTypes(nextProducts),
      saveProductImageAdjustments(nextProducts),
    ]);
    setSelectedProduct(updated);
    setIsEditing(false);
    onNotify(
      remoteError || remoteImageError
        ? "Product saved locally; Supabase needs its tables"
        : `${updated.name} updated`,
    );
  };
  const setCustomerVisibility = async (product: AdminProduct, customerVisible: boolean) => {
    const updated = { ...product, customerVisible };
    const remoteError = await updateCatalogProductVisibility(product.sku, customerVisible);
    if (remoteError && isSupabaseReady) {
      onNotify(`Could not change visibility for ${product.name}: ${remoteError.message}`);
      return;
    }
    const nextProducts = products.map((item) => item.sku === product.sku ? updated : item);
    setProducts(nextProducts);
    if (selectedProduct?.sku === product.sku) setSelectedProduct(updated);
    // The catalog cache and event make the storefront refresh immediately in
    // this window and in other open local tabs. No inventory field is changed.
    persistCatalog(nextProducts);
    onNotify(
      remoteError
        ? `${product.name} is ${customerVisible ? "enabled" : "disabled"} locally; shared catalog needs attention`
        : `${product.name} is now ${customerVisible ? "visible" : "hidden"} to customers`,
    );
  };
  const toggleCustomerVisibility = (product: AdminProduct) =>
    setCustomerVisibility(product, product.customerVisible === false);
  const deleteProduct = async (product: AdminProduct) => {
    if (!window.confirm(`Delete ${product.name}?`)) return;
    const remoteError = await removeCatalogProduct(product.sku);
    setProducts((current) => {
      const next = current.filter((item) => item.sku !== product.sku);
      persistCatalog(next);
      void saveProductBarcodes(next);
      void saveProductHsnCodes(next);
      void saveProductBillNames(next);
      void saveProductSupplierNames(next);
      void saveProductPricing(next);
      void saveProductDetails(next);
      void saveProductSizes(next);
      void saveProductSizeStock(next);
      void saveProductVariants(next);
      void saveProductImageAdjustments(next);
      return next;
    });
    if (selectedProduct?.sku === product.sku) setSelectedProduct(null);
    setIsEditing(false);
    onNotify(
      remoteError
        ? "Product deleted locally; Supabase needs its tables"
        : `${product.name} deleted`,
    );
  };
  const importCsv = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const rows = parseCsv(await file.text());
    const headers =
      rows.shift()?.map((header) => header.trim().toLowerCase()) ?? [];
    const findColumn = (aliases: string[]) =>
      headers.findIndex((header) => aliases.includes(header));
    const nameColumn = findColumn(["name", "product", "product name", "title"]);
    const skuColumn = findColumn(["sku", "product sku", "code"]);
    const categoryColumn = findColumn(["category", "type"]);
    const priceColumn = findColumn(["price", "amount"]);
    const costColumn = findColumn([
      "cost",
      "cost price",
      "purchase price",
      "buying price",
    ]);
    const stockColumn = findColumn(["stock", "inventory", "quantity", "qty"]);
    const barcodeColumn = findColumn(["barcode", "bar code", "ean", "upc"]);
    const hsnCodeColumn = findColumn(["hsn", "hsn code", "hsncode"]);
    const billNameColumn = findColumn(["bill name", "invoice name", "billing name"]);
    const supplierNameColumn = findColumn(["supplier bill", "supplier name", "supplier", "vendor name"]);
    const sizesColumn = findColumn(["sizes", "size", "available sizes"]);
    const usedSkus = new Set(products.map((product) => product.sku.trim().toUpperCase()));
    const usedBarcodes = new Set(products.map((product) => product.barcode?.trim()).filter((barcode): barcode is string => Boolean(barcode)));
    let skippedRows = 0;
    const importedRows = rows.reduce<AdminProduct[]>((validRows, row, index) => {
      const name = nameColumn >= 0 ? row[nameColumn]?.trim() : "";
      const sku = skuColumn >= 0 && row[skuColumn]?.trim()
        ? row[skuColumn].trim()
        : `FZ-IMP-${String(index + 1).padStart(2, "0")}`;
      const barcode = barcodeColumn >= 0 ? row[barcodeColumn]?.trim() || "" : "";
      const skuKey = sku.toUpperCase();
      if (!name || usedSkus.has(skuKey) || (barcode && (!isFiveDigitBarcode(barcode) || usedBarcodes.has(barcode)))) {
        skippedRows += 1;
        return validRows;
      }
      const parsedStock = Number.parseInt(stockColumn >= 0 ? (row[stockColumn] ?? "0") : "0", 10);
      const stock = Number.isFinite(parsedStock) ? Math.max(0, parsedStock) : 0;
      const price = normalizeWholeSellingPrice(priceColumn >= 0 ? row[priceColumn]?.trim() || "₹0" : "₹0");
      usedSkus.add(skuKey);
      if (barcode) usedBarcodes.add(barcode);
      validRows.push({
        name,
        sku,
        category: categoryColumn >= 0 && row[categoryColumn]?.trim()
          ? row[categoryColumn].trim()
          : "Uncategorised",
        price,
        cost: normalizeWholeSellingPrice(costColumn >= 0 ? row[costColumn]?.trim() || "₹0" : "₹0"),
        stock,
        barcode,
        hsnCode: hsnCodeColumn >= 0 ? row[hsnCodeColumn]?.trim() || "" : "",
        billName: billNameColumn >= 0 ? row[billNameColumn]?.trim() || "" : "",
        supplierName: supplierNameColumn >= 0 ? row[supplierNameColumn]?.trim() || "" : "",
        sizes: sizesColumn >= 0 ? parseProductSizes(row[sizesColumn]?.trim() || "") : [],
        status: stock > 0 && parseMoney(price) > 0 ? "Published" : "Draft",
        priceMode: "manual",
        customerVisible: true,
        image: adminPlaceholderImage,
      });
      return validRows;
    }, []);
    const imported = ensureProductBarcodes([...products, ...importedRows]).products.slice(products.length);
    if (!imported.length) onNotify("No valid product rows found in CSV. Check required names, unique SKUs, and five-digit barcodes.");
    else {
      const remoteErrors = await Promise.all(
        imported.map((product) =>
          saveCatalogProduct(toCatalogProduct(product)),
        ),
      );
      const next = [...products, ...imported];
      setProducts(next);
      persistCatalog(next);
      await Promise.all([
        saveProductBarcodes(next),
        saveProductHsnCodes(next),
        saveProductBillNames(next),
        saveProductSupplierNames(next),
        saveProductPricing(next),
        saveProductDetails(next),
        saveProductSizes(next),
        saveProductSizeStock(next),
        saveProductVariants(next),
        saveProductVariantTypes(next),
        saveProductImageAdjustments(next),
      ]);
      void Promise.all(imported.map((product) =>
        rememberProductInitialQuantity(product.sku, product.createdAt || new Date().toISOString(), product.stock),
      ));
      onNotify(
        remoteErrors.some(Boolean)
          ? "Imported locally; Supabase needs its tables"
          : `${imported.length} product${imported.length === 1 ? "" : "s"} imported${skippedRows ? `; ${skippedRows} invalid or duplicate row${skippedRows === 1 ? " was" : "s were"} skipped` : ""}`,
      );
    }
    event.target.value = "";
  };
  const exportCsv = () => {
    const headers = ["name", "billName", "supplierBill", "sku", "barcode", "hsnCode", "category", "sizes", "stock", "price", "cost", "status", "image", "hoverImage"];
    const escapeCsv = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const rows = products.map((product) => [
      product.name,
      product.billName || "",
      product.supplierName || "",
      product.sku,
      product.barcode || "",
      product.hsnCode || "",
      product.category,
      (product.sizes || []).join(", "),
      product.stock,
      product.price,
      product.cost,
      product.status,
      product.image,
      product.hoverImage || "",
    ]);
    const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fanzzy-products-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    onNotify(`${products.length} product${products.length === 1 ? "" : "s"} exported`);
  };
  const productRowActionRef = useRef<ProductLibraryRowActionHandler>(() => undefined);
  productRowActionRef.current = (action, product, value) => {
    if (action === "select") toggleBarcodeSelection(product, value === true);
    else if (action === "copies") updateBarcodeCopies(product.sku, String(value || ""));
    else if (action === "open") {
      setSelectedProduct(product);
      setIsAdding(false);
      setIsEditing(false);
      setStockFormOpen(false);
      onNotify(`${product.name} opened`);
    } else if (action === "edit") startEditing(product);
    else if (action === "visibility") void toggleCustomerVisibility(product);
    else if (action === "delete") void deleteProduct(product);
    else if (action === "print") void printBarcode(product);
  };
  const handleProductRowAction = useCallback<ProductLibraryRowActionHandler>(
    (action, product, value) => productRowActionRef.current(action, product, value),
    [],
  );
  const scannerPanel = <ProductImageScanner products={products} promotionOffers={promotionOffers} onClose={() => setScannerOpen(false)} onView={(product) => { setScannerOpen(false); setSelectedProduct(product); setIsAdding(false); setIsEditing(false); }} onEdit={(product) => { setScannerOpen(false); startEditing(product); }} onUpdateStock={(product) => { setScannerOpen(false); startEditing(product); }} onAddNew={(file, preview) => { setScannerOpen(false); openAddProduct(file, preview); }} />;
  const addProductDialog = isAdding ? (
        <div
          className="product-modal-backdrop"
          onClick={dismissAddProduct}
        >
          <div
            className="product-form-card product-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-product-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              className="product-modal-close"
              aria-label="Close add product form"
              onClick={dismissAddProduct}
            >
              ×
            </button>
            <p className="eyebrow">{purchaseEntryMode ? "NEW PURCHASE ENTRY" : "NEW PRODUCT"}</p>
            <h3 id="add-product-title">{purchaseEntryMode ? "Create purchase entry" : "Add a product"}</h3>
            {productDialogError && <p className="product-form-error" role="alert">{productDialogError}</p>}
            {productFormError && <p className="product-form-error" id="product-form-error" role="alert">{productFormError.message}</p>}
            <div className="product-image-upload">
              <ImageAdjustmentPreview src={newProductImage} alt="Product preview" adjustments={newImageAdjustments} enabled={newImageAdjustmentsEnabled} onClick={() => newProductImageInputRef.current?.click()} onChange={setNewImageAdjustments} />
              <label>
                <strong>Upload product image</strong>
                <small>JPG, PNG or WEBP · click to choose</small>
                <input
                  ref={newProductImageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={uploadProductImage}
                />
              </label>
              <PhotoAdjustmentToggle enabled={newImageAdjustmentsEnabled} onChange={setNewImageAdjustmentsEnabled} />
              {newImageAdjustmentsEnabled && <ImageAdjustmentControls adjustments={newImageAdjustments} onChange={setNewImageAdjustments} />}
            </div>
            <div className="product-image-upload hover-image-upload">
              <ImageAdjustmentPreview src={newProductHoverImage} alt="Product hover preview" adjustments={newHoverAdjustments} enabled={newHoverAdjustmentsEnabled} onClick={() => newProductHoverImageInputRef.current?.click()} onChange={setNewHoverAdjustments} />
              <label>
                <strong>Upload hover image</strong>
                <small>Shown when customers point at this product</small>
                <input
                  ref={newProductHoverImageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={uploadProductHoverImage}
                />
              </label>
              <PhotoAdjustmentToggle enabled={newHoverAdjustmentsEnabled} onChange={setNewHoverAdjustmentsEnabled} />
              {newHoverAdjustmentsEnabled && <ImageAdjustmentControls adjustments={newHoverAdjustments} onChange={setNewHoverAdjustments} />}
            </div>
            <div className="variant-type-selector form-wide">
              <label>
                Stock tracking method
                <select aria-label="Stock tracking method" value={newProduct.variantType} onChange={(event) => setNewProduct((current) => ({ ...current, variantType: event.target.value as ProductVariantType }))}>
                  <option value="normal">VARIANT STOCK — colour / model wise</option>
                  <option value="size">SIZE STOCK — add size variants</option>
                </select>
                <small className="field-help" id="new-product-stock-help">Stock starts at 0. Add stock by confirming a Purchase Entry.</small>
              </label>
            </div>
            <div className="variant-editor">
              <div className="variant-editor-heading">
                <div>
                    <p className="eyebrow">{newProduct.variantType === "size" ? "SIZE VARIANTS" : "COLOUR / SERIES / MODEL VARIANTS"}</p>
                 <small>{newProduct.variantType === "size" ? "Define each size here. Receive its stock through Purchase Entry." : "Give each colour or model a name. Receive its stock through Purchase Entry."}</small>
                </div>
                <div className="variant-editor-actions">
                  <VariantAdjustmentToggle enabled={newVariantAdjustmentsEnabled} onChange={setNewVariantAdjustmentsEnabled} />
                  <button
                    className="module-secondary variant-add"
                    type="button"
                    onClick={() =>
                      setNewProduct((current) => ({
                        ...current,
                        stock: current.variants.length ? current.stock : "",
                        variants: [...current.variants, { name: "", size: current.variantType === "size" ? "" : undefined, image: "", adjustments: defaultImageAdjustments }],
                      }))
                    }
                  >
                      {newProduct.variantType === "size" ? "+ Add size variant" : "+ Add variant"}
                  </button>
                </div>
              </div>
              {newProduct.variants.length ? (
                <div className="variant-editor-list">
                  {newProduct.variants.map((variant, index) => (
                    <div className={`variant-editor-row ${newProduct.variantType === "size" ? "size-variant-row" : ""}`} key={`new-variant-${index}`}>
                       <div className="variant-row-header"><strong>{newProduct.variantType === "size" ? `Size ${index + 1}` : `Variant ${index + 1}`}</strong><button
                         className="variant-remove"
                         type="button"
                         onClick={() => setNewProduct((current) => ({
                           ...current,
                           variants: current.variants.filter((_, variantIndex) => variantIndex !== index),
                         }))}
                         aria-label={`Remove ${newProduct.variantType === "size" ? "size" : "variant"} ${index + 1}`}
                       >Remove</button></div>
                       <div className="variant-row-fields">
                      {newProduct.variantType === "size" && (
                        <label className="variant-size-field">
                          Size
                          <input
                            value={variant.size ?? variant.name ?? ""}
                            onChange={(event) => setNewProduct((current) => ({
                              ...current,
                              variants: current.variants.map((item, variantIndex) => variantIndex === index ? { ...item, size: event.target.value } : item),
                            }))}
                            placeholder="e.g. 6, M or 18 cm"
                            aria-label={`Size ${index + 1}`}
                          />
                        </label>
                      )}
                      <label className="variant-name-field">
                        {newProduct.variantType === "size" ? "Style / colour (optional)" : "Variant name"}
                        <input
                          value={variant.name}
                          onChange={(event) => updateNewVariant(index, "name", event.target.value)}
                          placeholder={newProduct.variantType === "size" ? "e.g. Classic / Rose gold" : "e.g. Rose gold / Model 2"}
                          aria-label={newProduct.variantType === "size" ? `Style or colour for size ${index + 1}` : `Variant ${index + 1} name`}
                        />
                      </label>
                      <label className="variant-stock-field">
                         {newProduct.variantType === "size" ? "Size stock" : "Variant stock"}
                        <input
                          type="number"
                          min="0"
                          value={0}
                          readOnly
                          aria-describedby="new-product-stock-help"
                          onWheel={(event) => event.currentTarget.blur()}
                          placeholder="0"
                          aria-label={`${newProduct.variantType === "size" ? "Size" : "Variant"} ${index + 1} stock`}
                        />
                      </label>
                       </div>
                       <div className="variant-row-media"><span className="variant-media-label">Variant image · optional</span>
                       <ImageAdjustmentPreview className="variant-adjust-preview" src={variant.image} alt="Variant preview" adjustments={variant.adjustments || defaultImageAdjustments} enabled={newVariantAdjustmentsEnabled} onClick={() => newVariantImageInputRefs.current[index]?.click()} onChange={(adjustments) => updateNewVariantAdjustments(index, adjustments)} />
                      <label className="variant-upload">
                         {variant.image ? "Change image" : "Choose image"}
                        <input
                          ref={(element) => { newVariantImageInputRefs.current[index] = element; }}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void uploadVariantImage("new", index, file);
                          }}
                        />
                      </label>
                       </div>
                      {newVariantAdjustmentsEnabled && <ImageAdjustmentControls
                        adjustments={variant.adjustments || defaultImageAdjustments}
                        onChange={(adjustments) => updateNewVariantAdjustments(index, adjustments)}
                      />}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="variant-empty">No variants added yet.</p>
              )}
            </div>
            <div className="product-form-grid">
              <label>
                Product name
                <input
                  ref={newProductNameInputRef}
                  value={newProduct.name}
                  onChange={(event) => { setProductFormError(null); updateField("name", event.target.value); }}
                  placeholder="e.g. Celeste Hoops"
                  required
                  aria-invalid={productFormError?.field === "new-name" || undefined}
                  aria-describedby={productFormError?.field === "new-name" ? "product-form-error" : undefined}
                />
              </label>
              <label>
                Bill name
                <input
                  value={newProduct.billName}
                  onChange={(event) => updateField("billName", event.target.value)}
                  placeholder="Name to show on the customer bill"
                />
              </label>
              <label>
                Supplier bill
                <select value={newProduct.supplierName} onChange={(event) => updateField("supplierName", event.target.value)}>
                  <option value="">Not selected</option>
                  {supplierFormOptions.map((supplier) => <option key={supplierFilterKey(supplier)} value={supplier}>{supplier}</option>)}
                </select>
                <small className="field-help">Used by the supplier filter and vendor-bill reports.</small>
              </label>
              <label className="form-wide">
                Product description
                <textarea value={newProduct.description} onChange={(event) => updateField("description", event.target.value)} placeholder="Describe the product for customers" rows={3} />
              </label>
              <label>
                SKU
                <input
                  value={newProduct.sku}
                  onChange={(event) => updateField("sku", event.target.value)}
                  placeholder="FZ-CEL-05"
                />
              </label>
              <label>
                Barcode
                <input
                  ref={newProductBarcodeInputRef}
                  value={newProduct.barcode}
                  onChange={(event) => { setProductFormError(null); updateField("barcode", event.target.value); }}
                  placeholder="5 digits, or blank for automatic"
                  inputMode="numeric"
                  maxLength={5}
                  pattern="[0-9]{5}"
                  aria-invalid={productFormError?.field === "new-barcode" || undefined}
                  aria-describedby={productFormError?.field === "new-barcode" ? "product-form-error" : undefined}
                />
                <small className="field-help">Enter exactly five digits or leave blank to generate a unique five-digit barcode.</small>
              </label>
              <label>
                HSN code <span aria-hidden="true">*</span>
                <input
                  ref={newProductHsnInputRef}
                  value={newProduct.hsnCode}
                  onChange={(event) => { setProductFormError(null); updateField("hsnCode", event.target.value); }}
                  placeholder="e.g. 7117"
                  inputMode="numeric"
                  required
                  aria-invalid={productFormError?.field === "new-hsn" || undefined}
                  aria-describedby={productFormError?.field === "new-hsn" ? "product-form-error" : undefined}
                />
              </label>
              <label>
                Category
                <select
                  value={resolveProductCategory(newProduct.category)}
                  onChange={(event) =>
                    updateField("category", event.target.value)
                  }
                >
                  {Array.from(new Set([resolveProductCategory(newProduct.category), ...categoryOptions].filter(Boolean))).map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </label>
              <label>
                Unit of measurement
                <select value={newProduct.unit} onChange={(event) => updateField("unit", event.target.value)}>
                  <option value="Pieces">Pieces</option>
                  <option value="Pair">Pair</option>
                  <option value="Set">Set</option>
                  <option value="Box">Box</option>
                </select>
              </label>
              <label>
                Weighted average cost
                <input value="Available after stock confirmation" readOnly aria-label="Weighted average cost" />
              </label>
              <label>
                Return eligibility
                <select value={newProduct.returnEligible ? "eligible" : "not-eligible"} onChange={(event) => setNewProduct((current) => ({ ...current, returnEligible: event.target.value === "eligible" }))}>
                  <option value="eligible">Eligible for return</option>
                  <option value="not-eligible">Not eligible for return</option>
                </select>
              </label>
              <label>
                Customer visibility
                <select value={newProduct.customerVisible ? "enabled" : "disabled"} onChange={(event) => setNewProduct((current) => ({ ...current, customerVisible: event.target.value === "enabled" }))}>
                  <option value="disabled">Disabled — keep hidden</option>
                  <option value="enabled">Enabled — show to customers</option>
                </select>
                <small className="field-help">New products start hidden. This does not change stock.</small>
              </label>
              <label style={{ display: newProduct.variantType === "size" && !newProduct.variants.length ? undefined : "none" }}>
                Available sizes
                <input
                  value={newProduct.sizes}
                  onChange={(event) => updateNewSizes(event.target.value)}
                  placeholder="e.g. 6, 7, 8"
                />
                <small className="field-help">Separate multiple sizes with commas.</small>
              </label>
              {newProduct.variantType === "size" && !newProduct.variants.length && parseProductSizes(newProduct.sizes).length > 0 && <div className="size-stock-editor form-wide"><span className="field-label">Stock by size</span><div>{parseProductSizes(newProduct.sizes).map((size) => <label key={size}>{size}<input type="number" min="0" step="1" value={0} readOnly aria-describedby="new-product-stock-help" placeholder="0" onWheel={(event) => event.currentTarget.blur()} /></label>)}</div></div>}
                <label>
                  GST %
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newProduct.gstRate}
                    onChange={(event) => updateField("gstRate", event.target.value)}
                    onWheel={(event) => event.currentTarget.blur()}
                    placeholder="e.g. 5"
                    inputMode="decimal"
                  />
                </label>
                <label>
                  Markup %
                  <span className="percentage-input">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={newProduct.markup}
                      onChange={(event) => updateField("markup", event.target.value)}
                      onWheel={(event) => event.currentTarget.blur()}
                      placeholder="e.g. 25"
                      inputMode="decimal"
                      disabled={newProduct.priceMode === "manual"}
                      aria-describedby="new-product-markup-help"
                    />
                    <b>%</b>
                  </span>
                  <small id="new-product-markup-help" className="field-help">
                    {newProduct.priceMode === "manual" ? "Used only for automatic pricing." : "Applied after GST to calculate the selling price."}
                  </small>
                </label>
                <label>
                  Price mode
                  <select
                    value={newProduct.priceMode}
                    onChange={(event) => setNewProduct((current) => {
                      const priceMode = event.target.value as ProductPriceMode;
                      const pricing = calculatePricing(current.cost, current.gstRate, current.markup, true);
                      return {
                        ...current,
                        priceMode,
                        price: priceMode === "automatic" ? pricing.price : current.price,
                      };
                    })}
                  >
                    <option value="manual">Manual selling price</option>
                    <option value="automatic">Automatic from weighted cost</option>
                  </select>
                </label>
                <label>
                  {newProduct.priceMode === "automatic" ? "Selling price (calculated)" : "Selling price"}
                  <input
                    value={newProduct.priceMode === "automatic" && newProduct.price === "₹" ? "Available after stock confirmation" : newProduct.price === "₹" ? "" : newProduct.price}
                    onChange={(event) => updateField("price", event.target.value)}
                    readOnly={newProduct.priceMode === "automatic"}
                    inputMode="decimal"
                    placeholder={newProduct.priceMode === "automatic" ? "Available after stock confirmation" : "e.g. 250"}
                    aria-label={newProduct.priceMode === "automatic" ? "Calculated selling price" : "Selling price"}
                  />
                  <small className="field-help">{newProduct.priceMode === "automatic" ? "Weighted cost + GST + markup." : "Set a selling price until weighted cost is available."}</small>
                </label>
            </div>
            <div className="product-detail-actions">
              <button className="module-primary" onClick={saveProduct} disabled={productDialogOnly && !productDialogReady}>
                {productDialogOnly && !productDialogReady ? productDialogError ? "Product setup unavailable" : "Loading product form…" : purchaseEntryMode ? "Save purchase entry" : "Save product"}
              </button>
              <button
                className="module-secondary"
                onClick={dismissAddProduct}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
  ) : null;
  const damageDialog = damageFormOpen && selectedProduct ? (
    <div className="product-modal-backdrop damage-modal-backdrop" onClick={() => { if (!damageSaveLock.current && !damagePendingSave.current) setDamageFormOpen(false); }}>
      <form ref={damageFormRef} noValidate role="dialog" aria-modal="true" aria-labelledby="damage-form-title" className="product-detail-card damage-detail-modal" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void saveDamage(); }}>
        <div className="product-detail-copy">
          <p className="eyebrow">INVENTORY ADJUSTMENT</p>
          <h3 id="damage-form-title">Record damaged stock</h3>
          <p className="product-detail-meta">{selectedProduct.name} · {selectedProduct.sku}</p>
          <p className="field-help">Damaged stock is removed from the live storefront inventory immediately.</p>
          <div className="product-form-grid damage-form-grid">
            {damageOptions.length > 0 && <label>Damaged variant / size
              <select name="variant" value={damageVariantKey} disabled={damageSaving || damageRetryPending} aria-invalid={Boolean(damageFieldErrors.variant)} aria-describedby={damageFieldErrors.variant ? "damage-variant-error" : undefined} onChange={(event) => { setDamageVariantKey(event.target.value); setDamageFieldErrors((errors) => ({ ...errors, variant: undefined, quantity: undefined })); }}>
                <option value="">Select an option</option>
                {damageOptions.map((option) => <option key={option.key} value={option.key} disabled={option.stock < 1}>{option.label} · {option.stock} available</option>)}
              </select>
              {damageFieldErrors.variant && <span className="damage-field-error" id="damage-variant-error">{damageFieldErrors.variant}</span>}
            </label>}
            <label>Damaged quantity
              <input name="quantity" type="number" min="1" step="1" value={damageQuantity} disabled={damageSaving || damageRetryPending} aria-invalid={Boolean(damageFieldErrors.quantity)} aria-describedby={damageFieldErrors.quantity ? "damage-quantity-error" : undefined} onChange={(event) => { setDamageQuantity(event.target.value); setDamageFieldErrors((errors) => ({ ...errors, quantity: undefined })); }} onWheel={(event) => event.currentTarget.blur()} />
              {damageFieldErrors.quantity && <span className="damage-field-error" id="damage-quantity-error">{damageFieldErrors.quantity}</span>}
            </label>
            <label className="form-wide">Reason
              <input name="reason" value={damageReason} disabled={damageSaving || damageRetryPending} aria-invalid={Boolean(damageFieldErrors.reason)} aria-describedby={damageFieldErrors.reason ? "damage-reason-error" : undefined} onChange={(event) => { setDamageReason(event.target.value); setDamageFieldErrors((errors) => ({ ...errors, reason: undefined })); }} placeholder="e.g. Broken, scratched, or missing stone" />
              {damageFieldErrors.reason && <span className="damage-field-error" id="damage-reason-error">{damageFieldErrors.reason}</span>}
            </label>
          </div>
          <div className="damage-available-note"><span>Live stock now</span><strong>{selectedLiveStock} units</strong></div>
          {damageSubmitError && <div className="damage-submit-error" role="alert"><strong>Damage save is incomplete</strong><p>{damageSubmitError}</p><p>Your entries are kept. Retry to finish saving; do not record this damage again.</p></div>}
          <div className="product-detail-actions">
            <button type="submit" className="module-primary" disabled={damageSaving}>{damageSaving ? "Saving damage…" : damageRetryPending ? "Retry Save damage" : "Save damage"}</button>
            <button type="button" className="module-secondary" disabled={damageSaving} onClick={() => setDamageFormOpen(false)}>{damageRetryPending ? "Close" : "Cancel"}</button>
          </div>
        </div>
      </form>
    </div>
  ) : null;
  if (productDialogOnly) return addProductDialog;
  if (damageOnly) return damageDialog;
  if (scannerOnly) {
    return (
      <section className="panel module-workspace">
        {scannerOpen ? scannerPanel : <div className="scanner-dropzone"><span>✦</span><strong>Product Image Scanner</strong><small>Open the live camera whenever you are ready to check a product.</small><div className="scanner-actions"><button className="module-primary" onClick={() => setScannerOpen(true)}>Open scanner</button></div></div>}
      </section>
    );
  }
  return (
    <section className="panel module-workspace products-workspace">
      <div className="module-workspace-head">
        <div>
          <p className="eyebrow">CATALOG</p>
          <h2>{purchaseEntryMode ? "Purchase entry" : "Product library"}</h2>
          <p>
            {purchaseEntryMode ? "Add a purchased product with supplier bill, cost, stock, and selling price." : "Create, edit, price, and organise every piece in your storefront."}
          </p>
        </div>
        <div className="module-actions">
          <input
            ref={fileInputRef}
            className="csv-file-input"
            type="file"
            accept=".csv,text/csv"
            onChange={importCsv}
          />
          <button
            className="module-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            Import CSV ↗
          </button>
          <button className="module-secondary" onClick={exportCsv}>
            Export CSV ↗
          </button>
          <button
            className={`module-secondary barcode-multi-toggle${multiBarcodeMode ? " active" : ""}`}
            type="button"
            onClick={() => {
              setMultiBarcodeMode((current) => !current);
              if (multiBarcodeMode) setSelectedBarcodeCopies({});
            }}
            disabled={printingBarcodeSku !== null || printingMultipleBarcodes}
          >
            <Printer size={14} strokeWidth={1.8} aria-hidden="true" />
            {multiBarcodeMode ? "Close multi print" : "Multi barcode print"}
          </button>
          <button className="module-primary" onClick={() => openAddProduct()}>
            + Add product
          </button>
        </div>
      </div>
      {addProductDialog}
      <div className="module-summary">
        <span>
          <i className="status-light" />
          Live workspace
        </span>
        <span>{filteredProducts.length} of {products.length} active records</span>
      </div>
      <div className="product-library-filters" role="search" aria-label="Filter products">
        <label className="product-library-search">
          <Search size={18} aria-hidden="true" />
          <input
            value={productSearch}
            onChange={(event) => setProductSearch(event.target.value)}
            placeholder="Search products, SKU, barcode or variant"
            aria-label="Search products"
          />
        </label>
        <label>
          <span>Category</span>
          <select value={productCategoryFilter} onChange={(event) => setProductCategoryFilter(event.target.value)} aria-label="Filter by category">
            <option value="all">All categories</option>
            {categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
        </label>
        <label>
          <span>Variant</span>
          <select value={productVariantFilter} onChange={(event) => setProductVariantFilter(event.target.value)} aria-label="Filter by variant">
            <option value="all">All products</option>
            <option value="with-variants">Variant products only</option>
          </select>
        </label>
        <label>
          <span>Supplier bill</span>
          <select value={productSupplierFilter} onChange={(event) => setProductSupplierFilter(event.target.value)} aria-label="Filter by supplier bill">
            <option value="all">All supplier bills</option>
            {!productSuppliers.length && <option value="" disabled>No supplier bills match these filters</option>}
            {productSuppliers.map((supplier) => <option key={supplier} value={supplier}>{supplier}</option>)}
          </select>
        </label>
        {(productSearch || productCategoryFilter !== "all" || productVariantFilter !== "all" || productSupplierFilter !== "all") && (
          <button
            className="product-library-filter-reset"
            type="button"
            onClick={() => {
              setProductSearch("");
              setProductCategoryFilter("all");
              setProductVariantFilter("all");
              setProductSupplierFilter("all");
            }}
          >
            Clear
          </button>
        )}
      </div>
      {multiBarcodeMode && <div className="barcode-bulk-toolbar" aria-label="Multi barcode printing">
        <div>
          <strong>Multi barcode print</strong>
          <span>{selectedBarcodeProductCount ? `${selectedBarcodeProductCount} product${selectedBarcodeProductCount === 1 ? "" : "s"} · ${selectedBarcodeLabelCount} label${selectedBarcodeLabelCount === 1 ? "" : "s"}` : "Select products and set the label quantity for each."}</span>
        </div>
        <div>
          <button
            className="module-secondary"
            type="button"
            onClick={() => setSelectedBarcodeCopies((current) => {
              const next = { ...current };
              if (allVisibleBarcodesSelected) filteredProducts.forEach((product) => { delete next[product.sku]; });
              else filteredProducts.forEach((product) => { next[product.sku] = next[product.sku] || 1; });
              return next;
            })}
            disabled={!filteredProducts.length || printingMultipleBarcodes}
          >
            {allVisibleBarcodesSelected ? "Deselect visible" : "Select visible"}
          </button>
          <button className="module-secondary" type="button" onClick={() => setSelectedBarcodeCopies({})} disabled={!selectedBarcodeProductCount || printingMultipleBarcodes}>Clear</button>
          <button className="module-primary" type="button" onClick={() => void printSelectedBarcodes()} disabled={!selectedBarcodeProductCount || printingMultipleBarcodes || printingBarcodeSku !== null}>
            <Printer size={14} strokeWidth={1.8} aria-hidden="true" />
            {printingMultipleBarcodes ? "Opening print options…" : selectedBarcodeLabelCount ? `Print ${selectedBarcodeLabelCount} label${selectedBarcodeLabelCount === 1 ? "" : "s"}` : "Print labels"}
          </button>
        </div>
      </div>}
      <div className="module-list">
        {filteredProducts.map((product, index) => (
          <ProductLibraryRow
            key={product.sku}
            product={product}
            index={index}
            isSelected={selectedProduct?.sku === product.sku}
            multiBarcodeMode={multiBarcodeMode}
            selectedCopies={selectedBarcodeCopies[product.sku]}
            printingMultipleBarcodes={printingMultipleBarcodes}
            printingBarcode={printingBarcodeSku === product.sku}
            barcodePrintDisabled={printingBarcodeSku !== null || printingMultipleBarcodes}
            onAction={handleProductRowAction}
          />
        ))}
        {filteredProducts.length === 0 && (
          <div className="product-library-empty">
            <strong>No products match these filters</strong>
            <span>Try another search, category, variant, or supplier bill.</span>
          </div>
        )}
      </div>
      {selectedProduct && isEditing && (
        <div className="product-form-card">
          <p className="eyebrow">EDIT PRODUCT</p>
          <h3>Edit {selectedProduct.name}</h3>
          {productFormError && <p className="product-form-error" id="product-form-error" role="alert">{productFormError.message}</p>}
          <div className="product-image-upload">
            <ImageAdjustmentPreview src={editValues.image || selectedProduct.image} alt="Product main image preview" adjustments={editImageAdjustments} enabled={editImageAdjustmentsEnabled} onClick={() => editProductImageInputRef.current?.click()} onChange={setEditImageAdjustments} />
            <label>
              <strong>Upload main image</strong>
              <small>Shown as the primary product image</small>
              <input
                ref={editProductImageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={uploadEditImage}
              />
            </label>
            <PhotoAdjustmentToggle enabled={editImageAdjustmentsEnabled} onChange={setEditImageAdjustmentsEnabled} />
            {editImageAdjustmentsEnabled && <ImageAdjustmentControls adjustments={editImageAdjustments} onChange={setEditImageAdjustments} />}
          </div>
          <div className="product-image-upload hover-image-upload">
            <ImageAdjustmentPreview src={editValues.hoverImage || selectedProduct.image} alt="Product hover preview" adjustments={editHoverAdjustments} enabled={editHoverAdjustmentsEnabled} onClick={() => editProductHoverImageInputRef.current?.click()} onChange={setEditHoverAdjustments} />
            <label>
              <strong>Upload hover image</strong>
              <small>Shown when customers point at this product</small>
              <input
                ref={editProductHoverImageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={uploadEditHoverImage}
              />
            </label>
            <PhotoAdjustmentToggle enabled={editHoverAdjustmentsEnabled} onChange={setEditHoverAdjustmentsEnabled} />
            {editHoverAdjustmentsEnabled && <ImageAdjustmentControls adjustments={editHoverAdjustments} onChange={setEditHoverAdjustments} />}
          </div>
            <div className="variant-type-selector form-wide">
              <label>
                Stock tracking method
                <select aria-label="Stock tracking method" value={editValues.variantType} onChange={(event) => setEditValues((current) => ({ ...current, variantType: event.target.value as ProductVariantType }))}>
                  <option value="normal">VARIANT STOCK — colour / model wise</option>
                  <option value="size">SIZE STOCK — add size variants</option>
                </select>
                <small className="field-help">For colours or models, enter stock for each option. For sizes, enter stock for each size.</small>
              </label>
            </div>
            <div className="variant-editor">
            <div className="variant-editor-heading">
              <div>
                <p className="eyebrow">{editValues.variantType === "size" ? "SIZE VARIANTS" : "COLOUR / SERIES / MODEL VARIANTS"}</p>
                 <small>{editValues.variantType === "size" ? "Give each size its own stock. Add an image if it looks different." : "Give each colour or model a name and its own stock. Add an image if it looks different."}</small>
              </div>
              <div className="variant-editor-actions">
                <VariantAdjustmentToggle enabled={editVariantAdjustmentsEnabled} onChange={setEditVariantAdjustmentsEnabled} />
                <button
                  className="module-secondary variant-add"
                  type="button"
                  onClick={() =>
                    setEditValues((current) => ({
                      ...current,
                      stock: current.variants.length ? current.stock : "",
                      variants: [...current.variants, { name: "", size: current.variantType === "size" ? "" : undefined, image: "", adjustments: defaultImageAdjustments }],
                    }))
                  }
                >
                  {editValues.variantType === "size" ? "+ Add size variant" : "+ Add variant"}
                </button>
              </div>
            </div>
            {editValues.variants.length ? (
              <div className="variant-editor-list">
                  {editValues.variants.map((variant, index) => (
                    <div className={`variant-editor-row ${editValues.variantType === "size" ? "size-variant-row" : ""}`} key={`edit-variant-${index}`}>
                     <div className="variant-row-header"><strong>{editValues.variantType === "size" ? `Size ${index + 1}` : `Variant ${index + 1}`}</strong><button
                       className="variant-remove"
                       type="button"
                       onClick={() => setEditValues((current) => ({
                         ...current,
                         variants: current.variants.filter((_, variantIndex) => variantIndex !== index),
                       }))}
                       aria-label={`Remove ${editValues.variantType === "size" ? "size" : "variant"} ${index + 1}`}
                     >Remove</button></div>
                     <div className="variant-row-fields">
                    {editValues.variantType === "size" && (
                      <label className="variant-size-field">
                        Size
                        <input
                          value={variant.size ?? variant.name ?? ""}
                          onChange={(event) => setEditValues((current) => ({
                            ...current,
                            variants: current.variants.map((item, variantIndex) => variantIndex === index ? { ...item, size: event.target.value } : item),
                          }))}
                          placeholder="e.g. 6, M or 18 cm"
                          aria-label={`Size ${index + 1}`}
                        />
                      </label>
                    )}
                    <label className="variant-name-field">
                      {editValues.variantType === "size" ? "Style / colour (optional)" : "Variant name"}
                      <input
                        value={variant.name}
                        onChange={(event) => updateEditVariant(index, "name", event.target.value)}
                        placeholder={editValues.variantType === "size" ? "e.g. Classic / Rose gold" : "e.g. Rose gold / Model 2"}
                        aria-label={editValues.variantType === "size" ? `Style or colour for size ${index + 1}` : `Variant ${index + 1} name`}
                      />
                    </label>
                      <label className="variant-stock-field">
                       {editValues.variantType === "size" ? "Size stock" : "Variant stock"}
                      <input
                        type="number"
                        min="0"
                        value={variant.stock ?? ""}
                        onChange={(event) => setEditValues((current) => ({
                          ...current,
                          variants: current.variants.map((item, variantIndex) => variantIndex === index ? { ...item, stock: event.target.value === "" ? undefined : Math.max(0, Number(event.target.value) || 0) } : item),
                        }))}
                        onWheel={(event) => event.currentTarget.blur()}
                        placeholder="0"
                        aria-label={`${editValues.variantType === "size" ? "Size" : "Variant"} ${index + 1} stock`}
                      />
                    </label>
                     </div>
                     <div className="variant-row-media"><span className="variant-media-label">Variant image · optional</span>
                     <ImageAdjustmentPreview className="variant-adjust-preview" src={variant.image} alt="Variant preview" adjustments={variant.adjustments || defaultImageAdjustments} enabled={editVariantAdjustmentsEnabled} onClick={() => editVariantImageInputRefs.current[index]?.click()} onChange={(adjustments) => updateEditVariantAdjustments(index, adjustments)} />
                    <label className="variant-upload">
                       {variant.image ? "Change image" : "Choose image"}
                      <input
                        ref={(element) => { editVariantImageInputRefs.current[index] = element; }}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void uploadVariantImage("edit", index, file);
                        }}
                      />
                    </label>
                     </div>
                    {editVariantAdjustmentsEnabled && <ImageAdjustmentControls
                      adjustments={variant.adjustments || defaultImageAdjustments}
                      onChange={(adjustments) => updateEditVariantAdjustments(index, adjustments)}
                    />}
                  </div>
                ))}
              </div>
            ) : (
              <p className="variant-empty">No variants added yet.</p>
            )}
          </div>
          <div className="product-form-grid">
            <label>
              Product name
              <input
                ref={editProductNameInputRef}
                value={editValues.name}
                onChange={(event) =>
                  { setProductFormError(null); setEditValues((current) => ({
                    ...current,
                    name: event.target.value,
                  })); }
                }
                required
                aria-invalid={productFormError?.field === "edit-name" || undefined}
                aria-describedby={productFormError?.field === "edit-name" ? "product-form-error" : undefined}
              />
            </label>
            <label>
              Bill name
              <input
                value={editValues.billName}
                onChange={(event) =>
                  setEditValues((current) => ({
                    ...current,
                    billName: event.target.value,
                  }))
                }
                placeholder="Name to show on the customer bill"
              />
            </label>
              <label>
                Supplier bill
                <select value={editValues.supplierName} onChange={(event) => updateEditField("supplierName", event.target.value)}>
                  <option value="">Not selected</option>
                  {supplierFormOptions.map((supplier) => <option key={supplierFilterKey(supplier)} value={supplier}>{supplier}</option>)}
                </select>
                <small className="field-help">Used by the supplier filter and vendor-bill reports.</small>
              </label>
            <label className="form-wide">
              Product description
              <textarea value={editValues.description} onChange={(event) => updateEditField("description", event.target.value)} placeholder="Describe the product for customers" rows={3} />
            </label>
            <label>
              SKU
              <input
                value={editValues.sku}
                onChange={(event) =>
                  setEditValues((current) => ({
                    ...current,
                    sku: event.target.value,
                  }))
                }
              />
            </label>
              <label>
                Barcode
                <input
                ref={editProductBarcodeInputRef}
                value={editValues.barcode}
                onChange={(event) =>
                  { setProductFormError(null); setEditValues((current) => ({
                    ...current,
                    barcode: event.target.value,
                  })); }
                }
                placeholder="5 digits, or blank for automatic"
                  inputMode="numeric"
                  maxLength={5}
                  pattern="[0-9]{5}"
                  aria-invalid={productFormError?.field === "edit-barcode" || undefined}
                  aria-describedby={productFormError?.field === "edit-barcode" ? "product-form-error" : undefined}
                />
                <small className="field-help">Enter exactly five digits or leave blank to generate a unique five-digit barcode.</small>
              </label>
              <label>
                HSN code <span aria-hidden="true">*</span>
                <input
                  ref={editProductHsnInputRef}
                  value={editValues.hsnCode}
                  onChange={(event) =>
                    { setProductFormError(null); setEditValues((current) => ({
                      ...current,
                      hsnCode: event.target.value,
                    })); }
                  }
                  placeholder="e.g. 7117"
                  inputMode="numeric"
                  required
                  aria-invalid={productFormError?.field === "edit-hsn" || undefined}
                  aria-describedby={productFormError?.field === "edit-hsn" ? "product-form-error" : undefined}
                />
              </label>
            <label>
              Category
              <select
                value={resolveProductCategory(editValues.category)}
                onChange={(event) =>
                  setEditValues((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
              >
                {Array.from(new Set([resolveProductCategory(editValues.category), ...categoryOptions].filter(Boolean))).map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
              </select>
            </label>
            <label>
              Unit of measurement
              <select value={editValues.unit} onChange={(event) => updateEditField("unit", event.target.value)}>
                <option value="Pieces">Pieces</option>
                <option value="Pair">Pair</option>
                <option value="Set">Set</option>
                <option value="Box">Box</option>
              </select>
            </label>
            <label>
              Weighted average cost
              <input value={selectedProduct?.weightedAverageCost !== undefined ? formatAdminCurrency(selectedProduct.weightedAverageCost) : selectedProduct && parseMoney(selectedProduct.cost) > 0 ? selectedProduct.cost : "Unavailable until stock is confirmed"} readOnly aria-label="Weighted average cost" />
              <small className="field-help">Calculated from confirmed supplier purchase entries.</small>
            </label>
            <label>
              Return eligibility
              <select value={editValues.returnEligible ? "eligible" : "not-eligible"} onChange={(event) => setEditValues((current) => ({ ...current, returnEligible: event.target.value === "eligible" }))}>
                <option value="eligible">Eligible for return</option>
                <option value="not-eligible">Not eligible for return</option>
              </select>
            </label>
            <label>
              Customer visibility
              <select value={editValues.customerVisible ? "enabled" : "disabled"} onChange={(event) => setEditValues((current) => ({ ...current, customerVisible: event.target.value === "enabled" }))}>
                <option value="disabled">Disabled — hidden from customers</option>
                <option value="enabled">Enabled — visible to customers</option>
              </select>
              <small className="field-help">Customer visibility is independent from inventory.</small>
            </label>
            <label style={{ display: editValues.variantType === "size" && !editValues.variants.length ? undefined : "none" }}>
              Available sizes
              <input
                value={editValues.sizes}
                onChange={(event) => updateEditSizes(event.target.value)}
                placeholder="e.g. 6, 7, 8"
              />
              <small className="field-help">Separate multiple sizes with commas.</small>
            </label>
            {editValues.variantType === "size" && !editValues.variants.length && parseProductSizes(editValues.sizes).length > 0 && <div className="size-stock-editor form-wide"><span className="field-label">Stock by size</span><div>{parseProductSizes(editValues.sizes).map((size) => <label key={size}>{size}<input type="number" min="0" step="1" value={editValues.sizeStock[size] ?? ""} onChange={(event) => setEditValues((current) => ({ ...current, sizeStock: { ...current.sizeStock, [size]: event.target.value === "" ? "" : Number(event.target.value) } }))} placeholder="Quantity" onWheel={(event) => event.currentTarget.blur()} /></label>)}</div></div>}
                <label>
                  GST %
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editValues.gstRate}
                    onChange={(event) => updateEditField("gstRate", event.target.value)}
                    onWheel={(event) => event.currentTarget.blur()}
                    placeholder="e.g. 5"
                    inputMode="decimal"
                  />
                </label>
                <label>
                  Markup %
                  <span className="percentage-input">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editValues.markup}
                      onChange={(event) => updateEditField("markup", event.target.value)}
                      onWheel={(event) => event.currentTarget.blur()}
                      placeholder="e.g. 25"
                      inputMode="decimal"
                      disabled={editValues.priceMode === "manual"}
                      aria-describedby="edit-product-markup-help"
                    />
                    <b>%</b>
                  </span>
                  <small id="edit-product-markup-help" className="field-help">
                    {editValues.priceMode === "manual" ? "Used only for automatic pricing." : "Applied after GST to calculate the selling price."}
                  </small>
                </label>
                <label>
                  Price mode
                  <select
                    value={editValues.priceMode}
                    onChange={(event) => setEditValues((current) => {
                      const priceMode = event.target.value as ProductPriceMode;
                      const pricing = calculatePricing(current.cost, current.gstRate, current.markup, true);
                      return {
                        ...current,
                        priceMode,
                        price: priceMode === "automatic" ? pricing.price : current.price,
                      };
                    })}
                  >
                    <option value="manual">Manual selling price</option>
                    <option value="automatic">Automatic from weighted cost</option>
                  </select>
                </label>
                <label>
                  {editValues.priceMode === "automatic" ? "Selling price (calculated)" : "Selling price"}
                  <input
                    value={editValues.priceMode === "automatic" && editValues.price === "₹" ? "Available after stock confirmation" : editValues.price === "₹" ? "" : editValues.price}
                    onChange={(event) => updateEditField("price", event.target.value)}
                    readOnly={editValues.priceMode === "automatic"}
                    inputMode="decimal"
                    placeholder={editValues.priceMode === "automatic" ? "Available after stock confirmation" : "e.g. 250"}
                    aria-label={editValues.priceMode === "automatic" ? "Calculated selling price" : "Selling price"}
                  />
                  <small className="field-help">{editValues.priceMode === "automatic" ? "Weighted cost + GST + markup." : "Set a selling price until weighted cost is available."}</small>
                </label>
          </div>
          <div className="product-detail-actions">
            <button className="module-primary" onClick={saveEdit}>
              Save changes
            </button>
            <button
              className="module-secondary"
              onClick={() => setIsEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {selectedProduct && !isEditing && !damageFormOpen && (
        <div className="product-detail-card product-library-detail-card">
          <div className="product-detail-image">
            {selectedProduct.image ? <img src={localPreviewImageSource(selectedProduct.image)} alt="" /> : <span className="admin-order-item-placeholder" aria-hidden="true">✦</span>}
          </div>
          <div className="product-detail-copy">
            <p className="eyebrow">PRODUCT DETAILS</p>
            <h3>{selectedProduct.name}</h3>
            <p className="product-detail-meta">
              {selectedProduct.category} · {selectedProduct.sku}
            </p>
            <div className="product-detail-stats">
              <span>
                <small>Price</small>
                <strong>{selectedProduct.price}</strong>
              </span>
              <span>
                <small>Weighted average cost</small>
                <strong>{selectedProduct.weightedAverageCost !== undefined ? formatMoney(selectedProduct.weightedAverageCost) : parseMoney(selectedProduct.cost) > 0 ? selectedProduct.cost : "Unavailable"}</strong>
              </span>
              <span>
                <small>Inventory</small>
                <strong>
                  {selectedLiveStock} units
                </strong>
              </span>
              <span><small>Variants / sizes</small><strong>{selectedStockRows.filter((row) => Boolean(row.variantName)).length}</strong></span>
              {damageOptions.length > 0 && <span className="product-detail-variant-stock"><small>Stock by variant</small><strong>{damageOptions.map((option) => `${option.label}: ${Math.max(0, option.stock)}`).join(" · ")}</strong></span>}
              <span>
                <small>Damaged stock</small>
                <strong>{(productDamages[selectedProduct.sku] || []).reduce((total, record) => total + record.quantity, 0)} units</strong>
              </span>
              <span>
                <small>Status</small>
                <strong>{selectedProduct.status}</strong>
              </span>
              <span>
                <small>Customer visibility</small>
                <strong>{selectedProduct.customerVisible !== false ? "Enabled" : "Disabled"}</strong>
              </span>
              <span>
                <small>Barcode</small>
                <strong>{selectedProduct.barcode || "Not added"}</strong>
              </span>
              <span>
                <small>HSN code</small>
                <strong>{selectedProduct.hsnCode || "Not added"}</strong>
              </span>
              <span>
                <small>Bill name</small>
                <strong>{selectedProduct.billName || selectedProduct.name}</strong>
              </span>
              <span>
                <small>Supplier bill</small>
                <strong>{selectedProduct.supplierName || "Not selected"}</strong>
              </span>
              <span>
                <small>Available sizes</small>
                <strong>{selectedProduct.sizes?.length ? selectedProduct.sizes.join(", ") : "Not added"}</strong>
              </span>
            </div>
            {!damageOnly && stockFormOpen && <ManualStockEntry sku={selectedProduct.sku} onSaved={(saved) => handleManualStockSaved(selectedProduct.sku, saved)} onCancel={() => setStockFormOpen(false)} />}
            {(productDamages[selectedProduct.sku] || []).length > 0 && (
              <div className="damage-history">
                <p className="eyebrow">DAMAGE HISTORY</p>
                {(productDamages[selectedProduct.sku] || []).slice(-3).reverse().map((record) => (
                  <div className="damage-history-row" key={record.id}>
                    <strong>{record.quantity} unit{record.quantity === 1 ? "" : "s"} · {record.stockScope}</strong>
                    <span>{record.reason} · {new Date(record.createdAt).toLocaleDateString("en-IN")}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="product-detail-actions">
              <button
                className="module-primary"
                onClick={() => openDamageForm(selectedProduct)}
              >
                Add damaged stock
              </button>
              <button
                className="module-secondary"
                onClick={() => startEditing(selectedProduct)}
              >
                Edit product
              </button>
              {!damageOnly && <button className="module-secondary" type="button" onClick={() => setStockFormOpen((open) => !open)}>
                {stockFormOpen ? "Close manual entry" : "Manual stock entry"}
              </button>}
              <button
                className="module-secondary"
                onClick={() => void toggleCustomerVisibility(selectedProduct)}
              >
                {selectedProduct.customerVisible !== false ? "Disable customer visibility" : "Enable customer visibility"}
              </button>
              <button
                className="module-secondary barcode-print-detail-action"
                onClick={() => void printBarcode(selectedProduct)}
                disabled={printingBarcodeSku !== null || printingMultipleBarcodes}
              >
                <Printer size={15} strokeWidth={1.8} aria-hidden="true" />
                {printingBarcodeSku === selectedProduct.sku ? "Opening print options…" : "Print barcode"}
              </button>
              <button
                className="module-secondary"
                onClick={closeProductDetails}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {damageDialog}
    </section>
  );
}

function parseCsv(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let inQuotes = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (character === '"') {
      if (inQuotes && csv[index + 1] === '"') {
        value += '"';
        index += 1;
      } else inQuotes = !inQuotes;
    } else if (character === "," && !inQuotes) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !inQuotes) {
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      value = "";
    } else value += character;
  }
  if (value || row.length) {
    row.push(value);
    if (row.some((cell) => cell.trim())) rows.push(row);
  }
  return rows;
}

export default AdminLoginGate;
