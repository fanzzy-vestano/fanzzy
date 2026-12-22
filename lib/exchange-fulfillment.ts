import {
  createDelhiveryPickupRequest,
  loadDelhiveryAdminOptions,
  manifestDelhiveryShipment,
  trackDelhiveryShipment,
  type DelhiveryTrackingResult,
} from "./delhivery";
import { walkInReturnsConfigFromEnv } from "./walk-in-returns";

type StoreConfig = { supabaseUrl: string; supabaseKey: string };
type ExchangeRequestStatus = "Requested" | "Approved" | "Rejected" | "Refunded" | "Delivered";

export type ExchangeShipment = {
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
  scans?: DelhiveryTrackingResult["scans"];
  error?: string;
  createdAt?: string;
  requestedAt?: string;
};

type ExchangeRequest = {
  id: string;
  orderId: string;
  status: ExchangeRequestStatus;
  requestType: "Return" | "Exchange";
  customerName: string;
  phone: string;
  exchangeDelivery?: {
    recipientName?: string;
    phone?: string;
    address?: string;
  };
  exchangeDetails?: {
    replacement?: {
      productName?: string;
      variantName?: string;
      size?: string;
    };
  };
  exchangeShipment?: ExchangeShipment;
  updatedAt?: string;
  completedAt?: string;
  [key: string]: unknown;
};

type StoredOrder = {
  id: string;
  customerName?: string;
  phone?: string;
  userPhone?: string;
  address?: string;
  items?: Array<{ name?: string; productName?: string; quantity?: number; price?: string; hsnCode?: string }>;
};

const settingsHeaders = (config: StoreConfig) => ({
  apikey: config.supabaseKey,
  Authorization: `Bearer ${config.supabaseKey}`,
  "Content-Type": "application/json",
});

const refundRequestSettingKey = () =>
  process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" &&
  process.env.NEXT_PUBLIC_FANZZY_DATA_MODE !== "production-snapshot"
    ? "local_test_refund_requests"
    : "refund_requests";

const readJsonSetting = async <T>(config: StoreConfig, key: string, fallback: T): Promise<T> => {
  const response = await fetch(
    `${config.supabaseUrl}/rest/v1/store_settings?key=eq.${encodeURIComponent(key)}&select=value`,
    { headers: settingsHeaders(config), cache: "no-store" },
  );
  if (!response.ok) throw new Error(`Could not read ${key}.`);
  const rows = (await response.json()) as Array<{ value?: string }>;
  try {
    return JSON.parse(rows[0]?.value || "") as T;
  } catch {
    return fallback;
  }
};

const writeJsonSetting = async (config: StoreConfig, key: string, value: unknown) => {
  const response = await fetch(
    `${config.supabaseUrl}/rest/v1/store_settings?on_conflict=key`,
    {
      method: "POST",
      headers: {
        ...settingsHeaders(config),
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify([
        { key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
      ]),
    },
  );
  if (!response.ok) throw new Error(`Could not update ${key}.`);
};

const normalizedId = (value: string) => value.trim().toLowerCase();
const replacementReference = (request: ExchangeRequest) =>
  `FZ-EX-${request.id.replace(/[^a-z0-9]/gi, "").slice(-28).toUpperCase()}`;

const isDeliveredTracking = (tracking: DelhiveryTrackingResult) => {
  const hasDelivered = (value: unknown) => /\bdelivered\b/i.test(String(value || ""));
  return hasDelivered(tracking.status)
    || hasDelivered(tracking.statusType)
    || tracking.scans.some((scan) => hasDelivered(`${scan.status} ${scan.instructions || ""}`));
};

const updateRequest = async (
  requestId: string,
  updater: (request: ExchangeRequest, order: StoredOrder) => ExchangeRequest | Promise<ExchangeRequest>,
  config: StoreConfig,
) => {
  const [requests, orders] = await Promise.all([
    readJsonSetting<ExchangeRequest[]>(config, refundRequestSettingKey(), []),
    readJsonSetting<StoredOrder[]>(config, "orders", []),
  ]);
  const requestIndex = requests.findIndex((request) => normalizedId(request.id) === normalizedId(requestId));
  if (requestIndex < 0) throw new Error("Exchange request could not be found.");
  const request = requests[requestIndex];
  if (request.requestType !== "Exchange") throw new Error("This request is not an exchange.");
  const order = orders.find((candidate) => normalizedId(candidate.id) === normalizedId(request.orderId));
  if (!order) throw new Error("The original order could not be found.");
  const nextRequest = await updater(request, order);
  const nextRequests = requests.map((item, index) => index === requestIndex ? nextRequest : item);
  await writeJsonSetting(config, refundRequestSettingKey(), nextRequests);
  return nextRequest;
};

export async function createExchangeDelhiveryShipment(
  requestId: string,
  input: { weightGrams: number; pickupLocation: string; pickupTime: string },
  config: StoreConfig = walkInReturnsConfigFromEnv(),
) {
  const weightGrams = Math.round(Number(input.weightGrams));
  const pickupLocation = input.pickupLocation.trim();
  const pickupTime = input.pickupTime.trim();
  if (!requestId.trim() || requestId.length > 120) throw new Error("Enter a valid exchange request ID.");
  if (!Number.isFinite(weightGrams) || weightGrams < 500 || weightGrams > 30_000) {
    throw new Error("Packed parcel weight must be between 500 and 30,000 grams.");
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime)) throw new Error("Enter a valid Delhivery pickup time.");
  const options = await loadDelhiveryAdminOptions();
  if (!options.pickupLocations.includes(pickupLocation)) throw new Error("Select the configured Delhivery pickup location.");

  const pending = await updateRequest(requestId, (request) => {
    if (request.status !== "Approved") throw new Error("Approve the exchange before creating its replacement shipment.");
    if (request.exchangeShipment?.awb) return request;
    if (request.exchangeShipment?.status === "pending") throw new Error("Replacement shipment creation is already in progress. Reconcile the shipment before trying again.");
    return {
      ...request,
      exchangeShipment: {
        status: "pending",
        weightGrams,
        pickupLocation,
        pickupRequestTime: pickupTime,
        requestedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    };
  }, config);

  if (pending.exchangeShipment?.awb) return pending;

  try {
    await updateRequest(requestId, async (request, order) => {
      const delivery = request.exchangeDelivery || {};
      const replacement = request.exchangeDetails?.replacement;
      const originalItem = order.items?.[0];
      const productName = replacement?.productName || originalItem?.productName || originalItem?.name || "Replacement item";
      const variant = [replacement?.variantName, replacement?.size ? `Size ${replacement.size}` : ""]
        .filter(Boolean)
        .join(" · ");
      const shipment = await manifestDelhiveryShipment({
        id: replacementReference(request),
        total: "₹0",
        customerName: delivery.recipientName?.trim() || order.customerName || request.customerName,
        phone: delivery.phone?.trim() || order.phone || order.userPhone || request.phone,
        address: delivery.address?.trim() || order.address,
        paymentMethod: "online",
        delhiveryWeightGrams: weightGrams,
        delhiveryPickupLocation: pickupLocation,
        items: [{
          name: [productName, variant].filter(Boolean).join(" · "),
          quantity: 1,
          price: "₹0",
          hsnCode: originalItem?.hsnCode,
        }],
      });
      return {
        ...request,
        exchangeShipment: {
          status: "created",
          awb: shipment.waybill,
          trackingUrl: shipment.trackingUrl,
          weightGrams,
          pickupLocation,
          pickupRequestStatus: "pending",
          pickupRequestTime: pickupTime,
          createdAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      };
    }, config);

    try {
      const pickup = await createDelhiveryPickupRequest(1, pickupLocation, pickupTime);
      return updateRequest(requestId, (request) => ({
        ...request,
        exchangeShipment: {
          ...request.exchangeShipment,
          status: "created",
          pickupRequestStatus: pickup.status.toLowerCase() === "scheduled" ? "created" : "covered",
          pickupRequestId: pickup.pickupId,
          pickupRequestDate: pickup.pickupDate,
          pickupRequestTime: pickup.pickupTime,
        },
        updatedAt: new Date().toISOString(),
      }), config);
    } catch (error) {
      return updateRequest(requestId, (request) => ({
        ...request,
        exchangeShipment: {
          ...request.exchangeShipment,
          status: "created",
          pickupRequestStatus: "failed",
          pickupRequestError: error instanceof Error ? error.message : "Delhivery pickup request could not be created.",
        },
        updatedAt: new Date().toISOString(),
      }), config);
    }
  } catch (error) {
    await updateRequest(requestId, (request) => ({
      ...request,
      exchangeShipment: {
        ...request.exchangeShipment,
        status: "failed",
        error: error instanceof Error ? error.message : "Could not create the replacement shipment.",
      },
      updatedAt: new Date().toISOString(),
    }), config).catch(() => undefined);
    throw error;
  }
}

export async function refreshExchangeDelhiveryTracking(
  requestId: string,
  waybill: string,
  config: StoreConfig = walkInReturnsConfigFromEnv(),
) {
  const trimmedWaybill = waybill.trim();
  if (!requestId.trim() || requestId.length > 120 || !/^[A-Za-z0-9-]{6,40}$/.test(trimmedWaybill)) {
    throw new Error("A valid exchange request ID and Delhivery waybill are required.");
  }
  let latestTracking: DelhiveryTrackingResult | undefined;
  const request = await updateRequest(requestId, async (request) => {
    if (request.exchangeShipment?.awb !== trimmedWaybill) throw new Error("Shipment does not match this exchange request.");
    const tracking = await trackDelhiveryShipment(trimmedWaybill, replacementReference(request));
    latestTracking = tracking;
    const now = new Date().toISOString();
    const delivered = isDeliveredTracking(tracking);
    return {
      ...request,
      status: delivered && request.status === "Approved" ? "Delivered" : request.status,
      completedAt: delivered ? now : request.completedAt,
      exchangeShipment: {
        ...request.exchangeShipment,
        status: "created",
        liveStatus: tracking.status,
        liveStatusType: tracking.statusType,
        liveStatusDate: tracking.statusDate,
        liveLocation: tracking.location,
        lastTrackedAt: now,
        scans: tracking.scans,
      },
      updatedAt: now,
    };
  }, config);
  if (!latestTracking) throw new Error("Delhivery tracking could not be read.");
  return {
    request,
    tracking: latestTracking,
  };
}
