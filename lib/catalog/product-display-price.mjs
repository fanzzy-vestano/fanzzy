// MRP is display-only. Checkout always uses the saved selling price.
export function productDisplayPrice(priceValue, compareAtValue) {
  const price = Number(priceValue);
  const compareAt = compareAtValue === null || compareAtValue === undefined || compareAtValue === ""
    ? Number.NaN
    : Number(compareAtValue);
  const validPrice = Number.isFinite(price) && price > 0;
  const hasDiscount = validPrice && Number.isFinite(compareAt) && compareAt > price;
  return {
    compareAt: hasDiscount ? compareAt : validPrice ? price : 0,
    discountPercent: hasDiscount ? Math.round(((compareAt - price) / compareAt) * 100) : 0,
    hasDiscount,
  };
}
