import { isAdminSessionValid } from "../../../../lib/admin-auth";

type PosRefundPayload = {
  id?: unknown;
  orderId?: unknown;
  customerName?: unknown;
  amount?: unknown;
  paymentMethod?: unknown;
  reason?: unknown;
  createdAt?: unknown;
};

const json = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const validRefund = (record: PosRefundPayload) => {
  const amount = Number(record.amount);
  return typeof record.id === "string" && /^POS-RFD-[A-Z0-9-]{6,80}$/.test(record.id)
    && typeof record.orderId === "string" && /^#FZ-POS-[A-Za-z0-9-]{6,80}$/.test(record.orderId)
    && typeof record.customerName === "string" && record.customerName.length <= 160
    && Number.isFinite(amount) && amount > 0 && amount <= 10_000_000
    && (record.paymentMethod === "Cash" || record.paymentMethod === "UPI" || record.paymentMethod === "Card")
    && typeof record.reason === "string" && record.reason.trim().length > 0 && record.reason.length <= 500
    && typeof record.createdAt === "string" && Number.isFinite(Date.parse(record.createdAt));
};

export async function GET(request: Request) {
  if (!isAdminSessionValid(request)) return json({ error: "Admin authentication required." }, 401);

  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return json({ error: "POS refund history is not configured." }, 503);

  const settingKey = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && !["production-snapshot", "live-read-only"].includes(process.env.NEXT_PUBLIC_FANZZY_DATA_MODE || "")
    ? "local_test_pos_refunds"
    : "pos_refunds";
  try {
    const response = await fetch(`${url}/rest/v1/store_settings?key=eq.${encodeURIComponent(settingKey)}&select=value`, {
      headers: { apikey: key, authorization: `Bearer ${key}` },
    });
    if (!response.ok) return json({ error: "Could not load POS refund history." }, 502);
    const rows = await response.json().catch(() => []) as Array<{ value?: unknown }>;
    let refunds: PosRefundPayload[] = [];
    try {
      const parsed = JSON.parse(typeof rows[0]?.value === "string" ? rows[0].value : "[]") as unknown;
      if (Array.isArray(parsed)) refunds = parsed.filter((record): record is PosRefundPayload => Boolean(record) && typeof record === "object" && validRefund(record as PosRefundPayload));
    } catch {
      // Treat an invalid stored value as no history instead of exposing it to the admin UI.
    }
    return json({ refunds });
  } catch {
    return json({ error: "Could not reach the POS refund store." }, 502);
  }
}

export async function POST(request: Request) {
  if (!isAdminSessionValid(request)) return json({ error: "Admin authentication required." }, 401);

  let refunds: PosRefundPayload[];
  try {
    const body = await request.json() as { refunds?: unknown };
    if (!Array.isArray(body.refunds) || body.refunds.length > 500 || !body.refunds.every((record) => record && typeof record === "object" && validRefund(record as PosRefundPayload))) throw new Error();
    refunds = body.refunds as PosRefundPayload[];
  } catch {
    return json({ error: "Invalid POS refund record." }, 400);
  }

  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return json({ error: "POS refund saving is not configured." }, 503);

  const settingKey = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE !== "production-snapshot"
    ? "local_test_pos_refunds"
    : "pos_refunds";
  try {
    const response = await fetch(`${url}/rest/v1/store_settings?on_conflict=key`, {
      method: "POST",
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify({ key: settingKey, value: JSON.stringify(refunds), updated_at: new Date().toISOString() }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null) as { message?: unknown } | null;
      return json({ error: typeof result?.message === "string" ? result.message : "Could not save the POS refund record." }, 502);
    }
    return json({ refunds });
  } catch {
    return json({ error: "Could not reach the POS refund store." }, 502);
  }
}
