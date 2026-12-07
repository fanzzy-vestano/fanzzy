import { checkoutRequest } from "./checkout-request";

export async function requireOnlinePaymentAvailability(url: string, timeoutMs = 8_000): Promise<void> {
  const response = await checkoutRequest(signal => fetch(url, { signal, cache: "no-store" }), timeoutMs);
  const body = await response.json().catch(() => null) as { available?: unknown } | null;
  if (!response.ok || body?.available !== true) {
    throw new Error("Online payment is temporarily unavailable. Please try again later or choose another available payment method.");
  }
}
