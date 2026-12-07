import { createCustomerSessionToken, getCustomerAuthSecret, getCustomerSession, normalizeMobileNumber } from "./customer-sms-auth";

// The static storefront signs in through the Supabase Edge auth service. Its
// signing key can differ from the API Worker's key. Verify with that issuer
// before translating a session for the existing authenticated route handlers.
export async function bridgeCustomerSession(request: Request, supabaseUrl: string): Promise<Request> {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token || getCustomerSession(request)) return request;
  let payload: { kind?: string; id?: string; phone?: string; expiresAt?: number };
  try { payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")); }
  catch { return request; }
  const phone = normalizeMobileNumber(payload?.phone);
  if (payload?.kind !== "session" || !phone || payload.id !== `phone:${phone}` || !Number.isFinite(payload.expiresAt) || Number(payload.expiresAt) <= Date.now()) return request;
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/customer-auth/session`, {
    headers: { authorization: `Bearer ${token}` }, cache: "no-store",
    redirect: "manual", signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("We could not verify your sign-in. Please try again shortly.");
  const result = await response.json() as { user?: { id?: string; phone?: string } | null };
  if (!result.user || result.user.id !== payload.id || normalizeMobileNumber(result.user.phone) !== phone) return request;
  if (!getCustomerAuthSecret()) throw new Error("Customer sign-in verification is temporarily unavailable.");
  const headers = new Headers(request.headers);
  headers.set("authorization", `Bearer ${createCustomerSessionToken(phone)}`);
  return new Request(request, { headers });
}
