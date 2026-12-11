type ProductVariantType = "normal" | "size";

export type StockVariant = {
  name: string;
  size?: string;
  stock?: number | null;
};

export type StockProduct<TVariant extends StockVariant = StockVariant> = {
  stock: number;
  sizeStock?: Record<string, number>;
  variantType?: ProductVariantType;
  sizes?: string[];
  variants?: TVariant[];
  size?: string | null;
};

export const getProductVariantType = (
  product: Pick<StockProduct, "variantType" | "sizes" | "sizeStock" | "variants">,
): ProductVariantType =>
  product.variantType ||
  (product.sizes?.length ||
  Object.keys(product.sizeStock || {}).length ||
  product.variants?.some((variant) => Boolean(variant.size))
    ? "size"
    : "normal");

export const getProductSizes = (
  product: Pick<StockProduct, "variantType" | "sizes" | "sizeStock" | "variants">,
) =>
  getProductVariantType(product) === "size" && product.variants?.length
    ? product.variants
        .map((variant) => variant.size || variant.name)
        .filter(Boolean)
    : product.sizes || [];

export const getSizeVariant = <TVariant extends StockVariant>(
  product: Pick<StockProduct<TVariant>, "variantType" | "sizes" | "sizeStock" | "variants"> & Partial<Pick<StockProduct<TVariant>, "stock">>,
  size?: string | null,
) =>
  size
    ? product.variants?.find(
        (variant) =>
          getProductVariantType(product) === "size" &&
          (variant.size || variant.name) === size,
      )
    : undefined;

export const getSizeStock = <TVariant extends StockVariant>(
  product: StockProduct<TVariant>,
  size?: string | null,
) => {
  if (!size) return product.stock;
  const normalizedSize = String(size)
    .trim()
    .replace(/^size\s+/i, "")
    .toLowerCase();
  const sizeStockKey = Object.keys(product.sizeStock || {}).find(
    (key) =>
      key
        .trim()
        .replace(/^size\s+/i, "")
        .toLowerCase() === normalizedSize,
  );
  const savedSizeStock = sizeStockKey
    ? product.sizeStock?.[sizeStockKey]
    : undefined;
  // The dedicated size-stock record is shared inventory and therefore takes
  // priority over any cached variant value from an older browser session.
  if (savedSizeStock !== undefined)
    return Math.max(0, Math.floor(Number(savedSizeStock) || 0));
  const sizeVariant = product.variants?.find(
    (variant) =>
      String(variant.size || variant.name)
        .trim()
        .replace(/^size\s+/i, "")
        .toLowerCase() === normalizedSize,
  );
  if (sizeVariant?.stock !== undefined && sizeVariant.stock !== null) {
    const variantStock = Number(sizeVariant.stock);
    if (Number.isFinite(variantStock))
      return Math.max(0, Math.floor(variantStock));
  }
  return product.stock;
};

export const getVariantStock = <TVariant extends StockVariant>(
  product: StockProduct<TVariant>,
  variant?: TVariant | null,
) => {
  if (getProductVariantType(product) === "size" && product.size)
    return getSizeStock(product, product.size);
  if (variant?.stock === undefined || variant.stock === null)
    return product.stock;
  const stock = Number(variant.stock);
  return Number.isFinite(stock)
    ? Math.max(0, Math.floor(stock))
    : product.stock;
};

export const getSelectionStock = <TVariant extends StockVariant>(
  product: Pick<StockProduct<TVariant>, "stock" | "sizeStock" | "variantType" | "sizes" | "variants">,
  variant?: TVariant | null,
  size?: string | null,
) => {
  if (getProductVariantType(product) === "size")
    return getSizeStock(product, size);
  return variant ? getVariantStock(product, variant) : product.stock;
};

export const isProductOutOfStock = <TVariant extends StockVariant>(
  product: StockProduct<TVariant>,
) =>
  getProductVariantType(product) === "normal" && product.variants?.length
    ? product.variants.every(
        (variant) => getVariantStock(product, variant) <= 0,
      )
    : getProductVariantType(product) === "size" &&
        getProductSizes(product).length
      ? getProductSizes(product).every(
          (size) => getSizeStock(product, size) <= 0,
        )
      : product.stock <= 0;
