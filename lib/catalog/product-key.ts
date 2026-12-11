export const normalizeProductKey = (value?: string) =>
  String(value || "")
    .trim()
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();

export const matchesProductKey = (
  product: { id?: string; sku?: string },
  value?: string,
) => {
  const normalizedValue = normalizeProductKey(value);
  return (
    Boolean(normalizedValue) &&
    (normalizedValue === normalizeProductKey(product.id) ||
      normalizedValue === normalizeProductKey(product.sku))
  );
};

export const getProductSetting = <T,>(
  settings: Record<string, T>,
  ...keys: Array<string | undefined>
) => {
  for (const key of keys) {
    if (key && settings[key] !== undefined) return settings[key];
  }
  const normalizedKeys = new Set(keys.map(normalizeProductKey).filter(Boolean));
  return Object.entries(settings).find(([key]) =>
    normalizedKeys.has(normalizeProductKey(key)),
  )?.[1];
};
