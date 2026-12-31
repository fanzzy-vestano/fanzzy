import { getCustomerSession } from "../../../../lib/customer-sms-auth";
import { customerCodDestinationStatus, saveCustomerCodDestination } from "../../../../lib/cod-return-payouts";

const validRequestId = (value: string) => /^#?RF-[A-Za-z0-9-]{4,100}$/.test(value);

export async function GET(request: Request) {
  const customer = getCustomerSession(request);
  if (!customer) return Response.json({ error: "Sign in before viewing payout details." }, { status: 401 });
  const requestId = new URL(request.url).searchParams.get("requestId") || "";
  if (!validRequestId(requestId)) return Response.json({ error: "Invalid return request ID." }, { status: 400 });
  try {
    return Response.json({ destination: await customerCodDestinationStatus(requestId, customer.id) },
      { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Payout details could not be loaded." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const customer = getCustomerSession(request);
  if (!customer) return Response.json({ error: "Sign in before submitting payout details." }, { status: 401 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const requestId = String(body.requestId || "").trim();
    if (!validRequestId(requestId))
      return Response.json({ error: "Invalid return request ID." }, { status: 400 });
    const result = await saveCustomerCodDestination(requestId, customer.id, body);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Payout details could not be saved." }, { status: 400 });
  }
}
