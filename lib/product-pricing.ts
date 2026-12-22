export type ProductPriceMode = "automatic" | "manual";

export type ProductPricingRule = {
  gstRate?: number;
  markup?: number;
  priceMode?: ProductPriceMode;
};

const nonNegative = (value: unknown) => Math.max(0, Number(value) || 0);

// Existing catalogues did not record a price mode. Treat their prices as
// deliberate manual values instead of unexpectedly overwriting them on the
// next stock receipt.
export const productPriceMode = (rule?: ProductPricingRule): ProductPriceMode =>
  rule?.priceMode === "automatic" ? "automatic" : "manual";

export const calculateAutomaticSellingPrice = (weightedCost: number, rule?: ProductPricingRule) => {
  const cost = nonNegative(weightedCost);
  if (!cost) return 0;
  const gstMultiplier = 1 + nonNegative(rule?.gstRate) / 100;
  const markupMultiplier = 1 + nonNegative(rule?.markup) / 100;
  return Math.ceil(cost * gstMultiplier * markupMultiplier);
};

export const parseProductPricingRules = (value: string | null | undefined): Record<string, ProductPricingRule> => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, ProductPricingRule>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([sku, rule]) => {
      if (!sku || !rule || typeof rule !== "object") return [];
      return [[sku, {
        gstRate: nonNegative(rule.gstRate),
        markup: nonNegative(rule.markup),
        priceMode: productPriceMode(rule),
      } satisfies ProductPricingRule]];
    }));
  } catch {
    return {};
  }
};
