import { isAdminSessionValid } from "../../../../../lib/admin-auth";
import { CheckoutError, readTransactionalOrders } from "../../../../../lib/transactional-checkout";
import type { RazorpayPayment } from "../../../../../lib/razorpay-payment-sync";
import { razorpayRead } from "../../../../../lib/razorpay-provider";
import { publicCheckoutOrder } from "../../../../../lib/checkout-http";

export async function POST(request: Request) {
  if (!isAdminSessionValid(request)) return Response.json({ error: "Admin authentication required." }, { status: 401 });
  let body: { orderId?: unknown; items?: unknown };
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request body." }, { status: 400 }); }
  if (typeof body.orderId !== "string" || !/^#FZ-POS-[A-Za-z0-9-]{6,80}$/.test(body.orderId) || !Array.isArray(body.items) || !body.items.length) {
    return Response.json({ error: "A POS bill and its ordered items are required." }, { status: 400 });
  }
  try {
    const bill = (await readTransactionalOrders()).find(order => order.id === body.orderId);
    if (!bill?.razorpayPaymentId || !/^pay_[A-Za-z0-9]+$/.test(bill.razorpayPaymentId)) throw new CheckoutError("A captured payment must be linked to this POS bill.");
    const payment = await razorpayRead<RazorpayPayment & { method?: string; amount_refunded?: number }>(`payments/${encodeURIComponent(bill.razorpayPaymentId)}`);
    const total = Math.round(Number(String(bill.total).replace(/[^0-9.-]/g, "")) * 100);
    if (payment.id !== bill.razorpayPaymentId || payment.order_id !== bill.razorpayOrderId || payment.method !== "upi" || payment.amount_refunded !== 0 || payment.status !== "captured" || payment.captured !== true || payment.currency !== "INR" || !Number.isSafeInteger(total) || total < 100 || payment.amount !== total) {
      throw new CheckoutError("The original captured UPI payment needs review before restoring items.");
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new CheckoutError("Order repair is not configured.", 503);
    const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/repair_pos_bill_items`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(20_000),
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ p_order_id: body.orderId, p_items: body.items }),
    });
    const result = await response.json() as { order?: Parameters<typeof publicCheckoutOrder>[0]; message?: string; inventoryPreserved?: boolean };
    if (!response.ok || !result.order || result.inventoryPreserved !== true) throw new CheckoutError(response.status === 404 ? "The order repair database update is required." : result.message || "Order details could not be restored.", response.status === 404 ? 503 : 409);
    return Response.json({ repaired: true, order: publicCheckoutOrder(result.order), inventoryPreserved: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Order repair failed." }, { status: error instanceof CheckoutError ? error.status : 503 });
  }
}
