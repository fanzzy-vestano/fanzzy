export type CartVariantIdentity = {
  name?: string;
  image?: string;
} | null;

export function buildCartItemKey(
  productId: string,
  variant: CartVariantIdentity,
  size: string | null,
): string {
  return [productId, variant ? variant.name || variant.image : "", size || ""]
    .filter(Boolean)
    .join("::");
}

export function mergeGuestAccountCart<TVariant>({
  guestCart,
  accountCart,
  guestVariants,
  accountVariants,
  guestSizes,
  accountSizes,
}: {
  guestCart: Record<string, number>;
  accountCart: Record<string, number>;
  guestVariants: Record<string, TVariant>;
  accountVariants: Record<string, TVariant>;
  guestSizes: Record<string, string | null>;
  accountSizes: Record<string, string | null>;
}) {
  const cart = { ...accountCart };
  Object.entries(guestCart).forEach(([cartKey, quantity]) => {
    cart[cartKey] = (cart[cartKey] ?? 0) + quantity;
  });

  return {
    cart,
    variants: { ...guestVariants, ...accountVariants },
    sizes: { ...guestSizes, ...accountSizes },
  };
}

export const isCartQuantityAtStockLimit = (
  currentQuantity: number,
  availableStock: number,
) => availableStock <= currentQuantity;

export function applyCartQuantityDelta(
  cart: Record<string, number>,
  cartKey: string,
  delta: number,
): Record<string, number> {
  const next = Math.max(0, (cart[cartKey] ?? 0) + delta);
  const updated = { ...cart };
  if (next === 0) delete updated[cartKey];
  else updated[cartKey] = next;
  return updated;
}

export const shouldRemoveCartLineMetadata = (
  currentQuantity: number,
  delta: number,
) => currentQuantity + delta <= 0;
