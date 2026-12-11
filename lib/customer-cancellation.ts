export const customerCancellationReasons = [
  "Ordered by mistake",
  "Need to change items or delivery details",
  "Delivery is taking too long",
  "Found a better price",
  "Other",
] as const;

export type CustomerCancellationReason =
  (typeof customerCancellationReasons)[number];

export type CustomerCancellationRecord = {
  id: string;
  itemIndexes: number[];
  refundAmount: number;
  refundStatus: "Not applicable" | "Pending" | "Completed";
  reason: CustomerCancellationReason;
  description?: string;
  createdAt: string;
  fullOrder: boolean;
  refundReference?: string;
};

export type CustomerCancellationEligibility = {
  eligible: boolean;
  message: string;
};

type CustomerCancellationOrderState = {
  status: string;
  delhiveryAwb?: string | null;
  delhiveryShipmentStatus?: string | null;
  createdAt?: string | null;
};

const customerOrderCancellationWindowMs = 12 * 60 * 60 * 1000;

const formatCancellationTimeLeft = (milliseconds: number) => {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};

export const getCustomerCancellationEligibility = (
  order: CustomerCancellationOrderState,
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
    message: `Cancel available for ${formatCancellationTimeLeft(remaining)}.`,
  };
};

export const isCustomerCancellationReason = (
  value: unknown,
): value is CustomerCancellationReason =>
  typeof value === "string" &&
  (customerCancellationReasons as readonly string[]).includes(value);
