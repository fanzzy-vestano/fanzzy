import { parsePoDraft, parsePoReceipt, poStatuses, poUuid, PoValidationError, type PoStatus } from "../../../../../lib/purchase-order";
import { purchaseOrderResponse, purchaseOrderRpc, readPoBody } from "../../../../../lib/purchase-order-server";

type Context = { params: Promise<{ id: string }> };
const orderId = async ({ params }: Context) => {
  const { id } = await params;
  if (!poUuid(id)) throw new PoValidationError("Invalid purchase order reference.");
  return id;
};

export const GET = (request: Request, context: Context) => purchaseOrderResponse(request,
  async () => purchaseOrderRpc("get", await orderId(context)));

export const PATCH = (request: Request, context: Context) => purchaseOrderResponse(request, async () => {
  const body = await readPoBody(request);
  const id = await orderId(context);
  if (body.status !== undefined) {
    if (!poStatuses.includes(body.status as PoStatus)) throw new PoValidationError("Invalid purchase order status.");
    return purchaseOrderRpc("status", id, { status: body.status });
  }
  if (typeof body.revision !== "number" || !Number.isInteger(body.revision) || body.revision < 1) throw new PoValidationError("Reload the purchase order before editing.");
  return purchaseOrderRpc("edit", id, { ...parsePoDraft(body), revision: body.revision });
});
