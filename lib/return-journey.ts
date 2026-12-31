export type ReturnJourney = {
  returnId: string;
  approvedAt: string;
  dispatchDeadline: string;
  courierName?: string;
  trackingNumber?: string;
  dispatchedOn?: string;
  trackingSubmittedAt?: string;
  shipmentVerifiedAt?: string;
  receivedAt?: string;
  inspectedAt?: string;
  inspectionResult?: "accepted" | "rejected";
  resolution?: "refund" | "exchange";
};

const DAY = 86_400_000;
const indiaDay = (value: Date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const dateOnly = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const approveReturn = (requestId: string, at = new Date()): ReturnJourney => {
  const approvedAt = at.toISOString();
  const approvedDay = Date.parse(`${indiaDay(at)}T00:00:00Z`);
  return {
    returnId: `RET-${requestId.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`,
    approvedAt,
    dispatchDeadline: new Date(approvedDay + 8 * DAY - 1 - 330 * 60_000).toISOString(),
  };
};

export const returnDispatchDates = (journey: ReturnJourney, at = new Date()): string[] => {
  const firstDay = indiaDay(new Date(journey.approvedAt));
  const lastDay = [indiaDay(new Date(journey.dispatchDeadline)), indiaDay(at)].sort()[0];
  const dates: string[] = [];
  for (let day = Date.parse(`${firstDay}T00:00:00Z`); day <= Date.parse(`${lastDay}T00:00:00Z`); day += DAY) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
};

export const recordReturnDispatch = (
  journey: ReturnJourney, courierName: string, trackingNumber: string, dispatchedOn: string,
  at = new Date(),
): ReturnJourney => {
  const carrier = courierName.trim();
  const tracking = trackingNumber.trim();
  if (!carrier || carrier.length > 100 || !tracking || tracking.length > 120) {
    throw new Error("Enter the courier name and tracking number.");
  }
  if (!dateOnly(dispatchedOn)) throw new Error("Enter a valid dispatch date.");
  if (dispatchedOn < indiaDay(new Date(journey.approvedAt)) ||
      dispatchedOn > indiaDay(new Date(journey.dispatchDeadline)) ||
      dispatchedOn > indiaDay(at)) {
    throw new Error("Dispatch must be after approval and within the 7-day deadline.");
  }
  if (journey.shipmentVerifiedAt || journey.receivedAt) throw new Error("This shipment has already been verified.");
  return { ...journey, courierName: carrier, trackingNumber: tracking,
    dispatchedOn, trackingSubmittedAt: at.toISOString() };
};

export const verifyReturnShipment = (journey: ReturnJourney, at = new Date()): ReturnJourney => {
  if (!journey.trackingNumber || !journey.dispatchedOn) throw new Error("Customer tracking details are required.");
  if (journey.shipmentVerifiedAt) return journey;
  // Recheck the saved dispatch date before staff can accept a shipment.
  recordReturnDispatch(journey, journey.courierName || "", journey.trackingNumber, journey.dispatchedOn, at);
  return { ...journey, shipmentVerifiedAt: at.toISOString() };
};

export const receiveReturn = (journey: ReturnJourney, at = new Date()): ReturnJourney => {
  if (!journey.shipmentVerifiedAt) throw new Error("Verify the courier shipment first.");
  return journey.receivedAt ? journey : { ...journey, receivedAt: at.toISOString() };
};

export const inspectReturn = (journey: ReturnJourney, result: "accepted" | "rejected", at = new Date()): ReturnJourney => {
  if (!journey.receivedAt) throw new Error("Record warehouse receipt first.");
  if (journey.inspectedAt) throw new Error("Warehouse inspection has already been recorded.");
  return { ...journey, inspectionResult: result, inspectedAt: at.toISOString() };
};

export const returnReadyForResolution = (journey?: ReturnJourney) =>
  Boolean(journey?.shipmentVerifiedAt && journey.receivedAt && journey.inspectedAt &&
    journey.inspectionResult === "accepted");
