import { releaseReservedOrderInventory } from "../../../../lib/razorpay-payment-sync";
import { getCustomerSession } from "../../../../lib/customer-sms-auth";
import { CheckoutError } from "../../../../lib/transactional-checkout";

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function POST(request: Request) {
  const identity = getCustomerSession(request);
  if (!identity) return json({ error: "Customer authentication required." }, 401);
  let body: { fanzzyOrderId?: unknown };
  try {
    body = await request.json() as { fanzzyOrderId?: unknown };
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const orderId = typeof body.fanzzyOrderId === "string" ? body.fanzzyOrderId.trim() : "";
  if (!/^#FZ-[A-Z0-9-]+$/i.test(orderId)) return json({ error: "A valid order id is required" }, 400);

  try {
    const order = await releaseReservedOrderInventory(orderId, identity);
    return json({ released: order.inventoryReleased === true, ...(order.paymentStatus === "paid" ? {
      order: { id: order.id, paymentStatus: order.paymentStatus, razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: order.razorpayPaymentId, inventoryAdjusted: order.inventoryAdjusted },
    } : {}) });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not release reserved stock" }, error instanceof CheckoutError ? error.status : 502);
  }
}
