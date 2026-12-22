import { parsePoDraft, parsePoList, poUuid, PoValidationError } from "../../../../lib/purchase-order";
import { purchaseOrderResponse, purchaseOrderRpc, readPoBody } from "../../../../lib/purchase-order-server";

export const GET = (request: Request) => purchaseOrderResponse(request,
  () => purchaseOrderRpc("list", null, parsePoList(new URL(request.url))));

export const POST = (request: Request) => purchaseOrderResponse(request, async () => {
  const body = await readPoBody(request);
  if (typeof body.requestId !== "string" || !poUuid(body.requestId)) throw new PoValidationError("A unique order reference is required.");
  return purchaseOrderRpc("create", body.requestId, parsePoDraft(body));
}, 201);
