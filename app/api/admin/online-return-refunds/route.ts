import { isAdminSessionValid } from "../../../../lib/admin-auth";
import { verifyOnlineRazorpayRefund } from "../../../../lib/online-refunds";

const json = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: Request) {
  if (!isAdminSessionValid(request)) return json({ error: "Admin authentication required." }, 401);
  let body: { requestId?: unknown; refundReference?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  try {
    const result = await verifyOnlineRazorpayRefund(
      typeof body.requestId === "string" ? body.requestId.trim() : "",
      typeof body.refundReference === "string" ? body.refundReference.trim() : "",
    );
    return json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not verify the Razorpay refund.";
    return json({ error: message }, /valid|matching|already|pending|approved|inspection|captured/i.test(message) ? 400 : 502);
  }
}
