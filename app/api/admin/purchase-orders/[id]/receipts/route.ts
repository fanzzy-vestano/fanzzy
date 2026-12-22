import { parsePoReceipt, poUuid, PoValidationError } from "../../../../../../lib/purchase-order";
import { purchaseOrderResponse, purchaseOrderRpc, readPoBody } from "../../../../../../lib/purchase-order-server";

export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  purchaseOrderResponse(request, async () => {
    const { id } = await params;
    if (!poUuid(id)) throw new PoValidationError("Invalid purchase order reference.");
    return purchaseOrderRpc("receive", id, parsePoReceipt(await readPoBody(request)));
  }, 201);
