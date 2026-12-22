type SearchableOrder = {
  id?: unknown;
  invoiceNumber?: unknown;
  customerName?: unknown;
  userId?: unknown;
  phone?: unknown;
  userPhone?: unknown;
  email?: unknown;
  items?: unknown;
};

export function matchesAdminOrderSearch(order: SearchableOrder, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;

  const itemFields = Array.isArray(order.items) ? order.items.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    return [row.name, row.productName, row.productId, row.sku, row.productSku, row.variantName, row.size];
  }) : [];
  const phones = [order.phone, order.userPhone].filter((value): value is string => typeof value === "string");
  const fields = [
    order.id, order.invoiceNumber, order.customerName, order.userId, order.email,
    ...phones, ...phones.map((phone) => phone.replace(/\D/g, "")), ...itemFields,
  ].filter((value) => typeof value === "string" || typeof value === "number")
    .map((value) => String(value).toLowerCase());

  return terms.every((term) => fields.some((field) => field.includes(term)));
}
