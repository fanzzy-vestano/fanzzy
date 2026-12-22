import { getAdminCredentials, isAdminSessionValid } from "./admin-auth";
import { PoValidationError } from "./purchase-order";

class PoRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function readPoBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const raw = await request.text();
    if (raw.length > 125000) throw new Error();
    const data: unknown = JSON.parse(raw);
    if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch { throw new PoValidationError("Invalid purchase order request."); }
}

export async function purchaseOrderResponse(request: Request, action: () => Promise<unknown>, status = 200) {
  const headers = { "cache-control": "no-store" };
  if (!isAdminSessionValid(request)) return Response.json({ error: "Admin authentication required." }, { status: 401, headers });
  try { return Response.json(await action(), { status, headers }); }
  catch (error) {
    const known = error instanceof PoRequestError || error instanceof PoValidationError;
    return Response.json({ error: known ? error.message : "Purchase order service is unavailable." },
      { status: error instanceof PoRequestError ? error.status : error instanceof PoValidationError ? 400 : 503, headers });
  }
}

export async function purchaseOrderRpc(action: string, id?: string | null, data = {}) {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const actor = getAdminCredentials().email;
  if (!url || !key || !actor) throw new PoRequestError("Purchase order storage is not configured.", 503);
  if (process.env.FANZZY_ENV === "local-test" && process.env.FANZZY_LOCAL_LIVE_READ_ONLY === "1") {
    const { readOnlyPurchaseOrders } = await import("./local-readonly-purchase-orders.mjs");
    return readOnlyPurchaseOrders(url, key, action, id, data);
  }
  const response = await fetch(`${url}/rest/v1/rpc/fanzzy_purchase_order`, {
    method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ p_action: action, p_id: id ?? null, p_actor: actor, p_data: data }),
  });
  const result = await response.json();
  if (response.ok) return result;
  if (result.code === "P0002") throw new PoRequestError("Purchase order or product not found.", 404);
  if (result.code === "23505") throw new PoRequestError("A duplicate product or receipt reference was submitted.", 409);
  if (result.code === "P0001") throw new PoRequestError(result.message || "Purchase order validation failed.", 409);
  throw new PoRequestError("Purchase order storage is unavailable. Retry with the same reference.", 503);
}
