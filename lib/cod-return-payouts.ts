import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { completeOnlineRefund, previewOnlineRefund, refundRequestSettingKey, type OnlineRefundRequest } from "./online-refunds";
import { readTransactionalOrders, patchTransactionalOrders } from "./transactional-checkout";
import { walkInReturnsConfigFromEnv } from "./walk-in-returns";

type Destination =
  | { method: "UPI"; upiId: string }
  | { method: "Bank"; holderName: string; accountNumber: string; ifsc: string };
type StoredDetails = { request_id: string; user_id: string; order_id: string; masked_destination: string;
  encrypted_details: string; payout_id?: string | null; payout_status?: string | null;
  payout_amount_paise?: number | null; idempotency_key?: string | null };

const payoutTable = "return_payout_details";
const localManualMode = () => process.env.FANZZY_ENV === "local-test" &&
  process.env.FANZZY_LOCAL_WRITABLE_SANDBOX === "1";
const service = () => {
  const config = walkInReturnsConfigFromEnv();
  if (!localManualMode()) {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (process.env.NODE_ENV !== "production" || process.env.FANZZY_ENV === "local-test" ||
      !serviceKey || config.supabaseKey !== serviceKey ||
      new URL(config.supabaseUrl).origin !== "https://pdrcrkxeyqxqgpwfxqpu.supabase.co")
      throw new Error("Private COD payout storage is not configured for this environment.");
  }
  return { url: config.supabaseUrl, headers: { apikey: config.supabaseKey,
    Authorization: `Bearer ${config.supabaseKey}`, "Content-Type": "application/json" } };
};
const key = () => {
  const secret = process.env.ADMIN_AUTH_SECRET || "";
  if (secret.length < 24) throw new Error("Private payout storage is not configured.");
  return createHash("sha256").update(`fanzzy-local-cod-payout:${secret}`).digest();
};
const seal = (details: Destination) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(details), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
};
const unseal = (value: string): Destination => {
  const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  if (!iv || iv.length !== 12 || !tag || tag.length !== 16 || !data) throw new Error("Saved payout details are invalid.");
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8")) as Destination;
};

export const validateCodDestination = (input: Record<string, unknown>): Destination => {
  if (input.method === "UPI") {
    const upiId = String(input.upiId || "").trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,100}@[a-z0-9.-]{2,64}$/.test(upiId)) throw new Error("Enter a valid UPI ID.");
    return { method: "UPI", upiId };
  }
  if (input.method === "Bank") {
    const holderName = String(input.holderName || "").trim().replace(/\s+/g, " ");
    const accountNumber = String(input.accountNumber || "").trim();
    const ifsc = String(input.ifsc || "").trim().toUpperCase();
    if (!/^[A-Za-z .'-]{3,80}$/.test(holderName)) throw new Error("Enter the bank account holder's name.");
    if (!/^[0-9]{6,24}$/.test(accountNumber)) throw new Error("Enter a valid bank account number.");
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new Error("Enter a valid IFSC code.");
    return { method: "Bank", holderName, accountNumber, ifsc };
  }
  throw new Error("Choose UPI or bank transfer.");
};
const mask = (details: Destination) => details.method === "UPI"
  ? `UPI · ${details.upiId.slice(0, 2)}…@${details.upiId.split("@")[1]}`
  : `Bank · account ending ${details.accountNumber.slice(-4)} · ${details.ifsc}`;

async function readDetails(requestId: string): Promise<StoredDetails | null> {
  const { url, headers } = service();
  const response = await fetch(`${url}/rest/v1/${payoutTable}?request_id=eq.${encodeURIComponent(requestId)}&select=*`,
    { headers, cache: "no-store" });
  if (!response.ok) throw new Error("Private payout records are unavailable.");
  return ((await response.json()) as StoredDetails[])[0] || null;
}
async function saveDetails(row: StoredDetails) {
  const { url, headers } = service();
  const response = await fetch(`${url}/rest/v1/${payoutTable}?on_conflict=request_id`, {
    method: "POST", headers: { ...headers, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([row]),
  });
  if (!response.ok) throw new Error("Private payout details could not be saved.");
}

/** The signed-in customer submits this separately from the public courier record. */
export async function saveCustomerCodDestination(requestId: string, userId: string, input: Record<string, unknown>) {
  const details = validateCodDestination(input);
  const { url, headers } = service();
  const response = await fetch(`${url}/rest/v1/store_settings?key=eq.${encodeURIComponent(refundRequestSettingKey)}&select=value`,
    { headers, cache: "no-store" });
  if (!response.ok) throw new Error("Return records could not be loaded.");
  const records = await response.json() as Array<{ value: string }>;
  const requests = JSON.parse(records[0]?.value || "[]") as OnlineRefundRequest[];
  const saved = requests.find((item) => item.id === requestId && item.userId === userId);
  const order = (await readTransactionalOrders()).find((item) => item.id === saved?.orderId);
  if (!saved || saved.status !== "Approved" || !order || order.paymentMethod !== "cod" ||
      !saved.returnJourney?.returnId)
    throw new Error("This return is not ready for COD payout details.");
  const existing = await readDetails(requestId);
  if (existing?.payout_id || existing?.idempotency_key) throw new Error("The payout is already being processed.");
  if (saved.returnJourney.trackingNumber && existing)
    throw new Error("Payout details were already submitted. Contact support to correct them.");
  await saveDetails({ request_id: requestId, user_id: userId, order_id: order.id,
    masked_destination: mask(details), encrypted_details: seal(details) });
  return { maskedDestination: mask(details) };
}

export async function customerCodDestinationStatus(requestId: string, userId: string) {
  const row = await readDetails(requestId);
  if (!row || row.user_id !== userId) return null;
  return { maskedDestination: row.masked_destination, status: row.payout_status || "Awaiting payout" };
}

export async function codDestinationStatus(requestId: string) {
  const row = await readDetails(requestId);
  return row ? { maskedDestination: row.masked_destination, payoutId: row.payout_id || "",
    status: row.payout_status || "Awaiting payout", destination: unseal(row.encrypted_details) } : null;
}

const requireManualPayout = () => {
  const database = new URL(service().url);
  if (localManualMode() &&
      (database.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(database.hostname) ||
       database.pathname !== "/local-db" || process.env.FANZZY_DATA_MODE !== "production-snapshot"))
    throw new Error("Manual COD payout recording requires the local sandbox database.");
  return localManualMode() ? "manual_test_recorded" : "manual_recorded";
};

/** Records a payout already processed in the matching RazorpayX dashboard. No provider request is made. */
export async function recordManualCodPayout(requestId: string, payoutId: string, processedConfirmed: boolean) {
  const status = requireManualPayout();
  if (!processedConfirmed) throw new Error("Confirm the payout is processed in RazorpayX.");
  const reference = payoutId.trim();
  if (!/^pout_[A-Za-z0-9]{6,}$/.test(reference)) throw new Error("Enter the payout ID shown in RazorpayX.");
  const preview = await previewOnlineRefund(requestId, walkInReturnsConfigFromEnv());
  if (preview.order.paymentMethod !== "cod") throw new Error("Only COD returns use RazorpayX payouts.");
  const savedOrder = (await readTransactionalOrders()).find((item) => item.id.toLowerCase() === preview.order.id.toLowerCase());
  if (!savedOrder || savedOrder.paymentMethod !== "cod" || savedOrder.status !== "Delivered" || savedOrder.posSale)
    throw new Error("The delivered COD order could not be verified.");
  const row = await readDetails(requestId);
  if (!row || row.user_id !== preview.request.userId || row.order_id !== preview.order.id)
    throw new Error("The customer has not submitted valid payout details.");
  const amount = preview.amount;
  if (row.payout_amount_paise && row.payout_amount_paise !== amount)
    throw new Error("The payout amount changed after preparation. Reconcile before retrying.");
  if (row.payout_id && row.payout_id !== reference) throw new Error("This return already has a different payout ID.");
  const method = unseal(row.encrypted_details).method;
  await saveDetails({ ...row, payout_id: reference, payout_status: status,
    payout_amount_paise: amount });
  const completed = await completeOnlineRefund(requestId, walkInReturnsConfigFromEnv(),
    { reference, status,
      codPayout: { id: reference, amountPaise: amount,
        status, method, reference } },
    { skipOrderWrite: true });
  const orders = await readTransactionalOrders();
  const index = orders.findIndex((item) => item.id.toLowerCase() === completed.order.id.toLowerCase());
  if (index < 0) throw new Error("Payout processed, but the saved order needs reconciliation.");
  orders[index] = { ...orders[index], returnStatus: "Refunded", refundStatus: "Refunded", refundReference: reference };
  await patchTransactionalOrders(orders);
  return { payoutId: reference, status, completed: true,
    requests: completed.requests, orders: completed.orders };
}
