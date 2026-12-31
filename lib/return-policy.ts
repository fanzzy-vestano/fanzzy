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

const returnWindowDays = 4;
const indiaDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});
const indiaDate = (value: Date) => {
  const parts = Object.fromEntries(indiaDateFormatter.formatToParts(value).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const dayNumber = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};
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

  // Customer policy uses calendar dates in the store's time zone. A delivery
  // late in the evening gets the same four dates as one early in the morning.
  const deliveredDay = dayNumber(indiaDate(new Date(deliveredAtMs)));
  const deadlineMs = (deliveredDay + returnWindowDays + 1) * 86_400_000 - 1 - 330 * 60_000;
  const requestedAtMs = at.getTime();
  const eligible = Number.isFinite(requestedAtMs) &&
    dayNumber(indiaDate(at)) >= deliveredDay && requestedAtMs <= deadlineMs;
  return {
    eligible,
    message: eligible ? "Return request is within 4 days of delivery." : "The 4-day return period has ended for this order.",
    deliveredAt: new Date(deliveredAtMs).toISOString(),
    deadline: new Date(deadlineMs).toISOString(),
  };
};
