export const hasWishlistId = (wishlist: readonly string[], productId: string) =>
  wishlist.includes(productId);

export const toggleWishlistId = (
  wishlist: readonly string[],
  productId: string,
): string[] =>
  hasWishlistId(wishlist, productId)
    ? wishlist.filter((id) => id !== productId)
    : [...wishlist, productId];
