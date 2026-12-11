// @ts-expect-error TypeScript disallows .ts import paths without allowImportingTsExtensions.
import { normalizeProductKey } from "./product-key.ts";

export type CatalogDisplayPriceInput = {
  id?: string;
  sku?: string;
  price: number;
};

export const getDisplayDiscountPercent = (
  product: CatalogDisplayPriceInput,
) => {
  const salePrice = Number(product.price);
  if (!Number.isFinite(salePrice) || salePrice <= 0) return 0;
  const key = normalizeProductKey(product.id || product.sku);
  const maxExclusive = salePrice < 100 ? 9 : 10;
  const hash = Array.from(key).reduce(
    (total, character) => (total * 31 + character.charCodeAt(0)) % maxExclusive,
    0,
  );
  return (salePrice < 100 ? 68 : 51) + hash;
};

export const getDisplayComparePrice = (
  product: CatalogDisplayPriceInput,
) => {
  const salePrice = Number(product.price);
  const discount = getDisplayDiscountPercent(product);
  if (!Number.isFinite(salePrice) || salePrice <= 0 || discount <= 0)
    return salePrice;
  const idealMrp = Math.max(
    salePrice + 1,
    Math.ceil(salePrice / (1 - discount / 100)),
  );
  for (
    let mrp = Math.max(salePrice + 1, idealMrp - 2);
    mrp <= idealMrp + 2;
    mrp += 1
  ) {
    if (Math.round(((mrp - salePrice) / mrp) * 100) === discount) return mrp;
  }
  return idealMrp;
};
