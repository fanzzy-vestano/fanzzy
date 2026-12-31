import { isAdminSessionValid } from "../../../../lib/admin-auth";
import { codDestinationStatus, recordManualCodPayout } from "../../../../lib/cod-return-payouts";

export async function GET(request: Request) {
  if (!isAdminSessionValid(request)) return Response.json({ error: "Admin authentication required." }, { status: 401 });
  const requestId = new URL(request.url).searchParams.get("requestId") || "";
  try {
    return Response.json({ destination: await codDestinationStatus(requestId) },
      { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Payout details could not be loaded." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  if (!isAdminSessionValid(request)) return Response.json({ error: "Admin authentication required." }, { status: 401 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const result = await recordManualCodPayout(String(body.requestId || ""), String(body.payoutId || ""), body.processedConfirmed === true);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "COD payout could not be processed." }, { status: 400 });
  }
}
