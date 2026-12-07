import { paymentConfigurationError } from "../../../../lib/payment-policy";

// Read-only availability. Never return credentials or create a provider order.
export async function GET() {
  return Response.json({ available: paymentConfigurationError(process.env) === null }, {
    headers: { "cache-control": "no-store" },
  });
}
