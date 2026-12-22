import { isAdminSessionValid } from "../../../../../../lib/admin-auth";
import { createExchangeDelhiveryShipment } from "../../../../../../lib/exchange-fulfillment";

const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status });

export async function POST(request: Request) {
  if (!isAdminSessionValid(request)) return json({ error: "Admin authentication required." }, 401);
  let body: { requestId?: unknown; weightGrams?: unknown; pickupLocation?: unknown; pickupTime?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return json({ error: "Invalid exchange shipment request body." }, 400);
  }
  const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
  const weightGrams = Number(body.weightGrams);
  const pickupLocation = typeof body.pickupLocation === "string" ? body.pickupLocation.trim() : "";
  const pickupTime = typeof body.pickupTime === "string" ? body.pickupTime.trim() : "";
  if (!requestId || requestId.length > 120) return json({ error: "A valid exchange request ID is required." }, 400);
  if (!Number.isFinite(weightGrams) || weightGrams < 500 || weightGrams > 30_000) return json({ error: "Packed parcel weight must be between 500 and 30,000 grams." }, 400);
  if (!pickupLocation) return json({ error: "Select the configured Delhivery pickup location." }, 400);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime)) return json({ error: "Enter a valid Delhivery pickup time." }, 400);
  try {
    const exchangeRequest = await createExchangeDelhiveryShipment(requestId, { weightGrams, pickupLocation, pickupTime });
    return json({ created: Boolean(exchangeRequest.exchangeShipment?.awb), request: exchangeRequest });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Could not create the exchange shipment." }, 502);
  }
}
