export const orderTrackingStages = [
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

export const customerOrderTrackingStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (/delivered|successfully delivered/.test(normalized)) return 4;
  if (/out for delivery|out-for-delivery/.test(normalized)) return 3;
  if (/transit|dispatched|picked|shipped|reached destination/.test(normalized))
    return 2;
  if (/pickup|schedule|booked/.test(normalized)) return 1;
  return 0;
};

export const publicTrackOrderStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (/delivered|successfully delivered/.test(normalized)) return 4;
  if (/out for delivery|out-for-delivery/.test(normalized)) return 3;
  if (/on the way|in transit|dispatched|picked|shipped|reached destination/.test(normalized)) return 2;
  if (/preparing|processing|packed|manifested|confirmed|shipment created|order received|pickup|schedule|booked/.test(normalized)) return 1;
  return 0;
};

export const customerShipmentStatusLabel = (status?: string) =>
  /^manifested$/i.test(String(status || "").trim())
    ? "Confirmed"
    : status || "Shipment created";

export const publicTrackOrderStatusLabel = (status: string) =>
  /^manifested$/i.test(status.trim())
    ? "Confirmed"
    : status || "Order received";

export const formatOrderTrackingDate = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};
