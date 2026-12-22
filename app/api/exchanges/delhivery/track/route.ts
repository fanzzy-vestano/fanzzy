import { refreshExchangeDelhiveryTracking } from "../../../../../lib/exchange-fulfillment";

const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
});

export async function POST(request: Request) {
  let body: { requestId?: unknown; waybill?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return json({ error: "Invalid tracking request body." }, 400);
  }
  const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
  const waybill = typeof body.waybill === "string" ? body.waybill.trim() : "";
  if (!requestId || requestId.length > 120 || !/^[A-Za-z0-9-]{6,40}$/.test(waybill)) {
    return json({ error: "A valid exchange request ID and Delhivery waybill are required." }, 400);
  }
  try {
    const { request: exchangeRequest, tracking } = await refreshExchangeDelhiveryTracking(requestId, waybill);
    return json({
      tracking,
      status: exchangeRequest.status,
      exchangeShipment: exchangeRequest.exchangeShipment,
    });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not update replacement tracking." }, 502);
  }
}
