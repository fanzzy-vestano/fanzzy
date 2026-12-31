export type OnlineReturnOrder = {
  status?: string;
  posSale?: boolean;
  deliveredAt?: string;
  delhiveryLiveStatus?: string;
  delhiveryLiveStatusDate?: string;
  delhiveryScans?: Array<{ status?: string; date?: string }>;
};

export type OnlineReturnEligibility = {
  eligible: boolean;
  message: string;
  deliveredAt: string | null;
  deadline: string | null;
};

const returnWindowMs = 7 * 86_400_000;
const confirmsDelivery = (status?: string) =>
  /\bdelivered\b/i.test(status || "") && !/\bnot\s+delivered\b/i.test(status || "");
const validDeliveryTime = (value?: string) => {
  const datePrefix = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/.exec(value || "")?.[1];
  if (datePrefix) {
    const day = new Date(`${datePrefix}T00:00:00Z`);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== datePrefix) return null;
  }
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
};

export const getOnlineReturnEligibility = (order: OnlineReturnOrder, at = new Date()): OnlineReturnEligibility => {
  if (order.posSale) return { eligible: false, message: "POS returns are handled at the counter.", deliveredAt: null, deadline: null };
  if (order.status !== "Delivered") return { eligible: false, message: "Return requests are available after delivery.", deliveredAt: null, deadline: null };

  const deliveredScan = order.delhiveryScans?.find((scan) => confirmsDelivery(scan.status) && validDeliveryTime(scan.date) !== null);
  const carrierDate = confirmsDelivery(order.delhiveryLiveStatus) ? order.delhiveryLiveStatusDate : undefined;
  const deliveredAtMs = [order.deliveredAt, deliveredScan?.date, carrierDate]
    .map(validDeliveryTime).find((value) => value !== null);
  if (deliveredAtMs === undefined) return {
    eligible: false,
    message: "The delivery date is unavailable. Please contact support about this return.",
    deliveredAt: null,
    deadline: null,
  };

  const deadlineMs = deliveredAtMs + returnWindowMs;
  const requestedAtMs = at.getTime();
  const eligible = Number.isFinite(requestedAtMs) &&
    requestedAtMs >= deliveredAtMs && requestedAtMs <= deadlineMs;
  return {
    eligible,
    message: eligible ? "Return request is within 7 days of delivery." : "The 7-day return period has ended for this order.",
    deliveredAt: new Date(deliveredAtMs).toISOString(),
    deadline: new Date(deadlineMs).toISOString(),
  };
};
