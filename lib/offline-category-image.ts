type CategoryImage = { name: string; image?: string };
type CategoryProductImage = { category: string; image?: string; vendorId?: string; status?: string; customerVisible?: boolean };

const categoryKey = (name: string) => name.replace(/\s*·\s*lx\s*$/i, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Display fallback only: never updates a category or product record. */
export function offlineCategoryImage(category: CategoryImage, products: CategoryProductImage[], fallback: string, offline: boolean): string {
  const source = category.image || fallback;
  if (!offline || (source.startsWith("/") && !source.startsWith("//"))) return source;
  return products.find(product => !product.vendorId && product.status !== "Draft" && product.customerVisible !== false
    && categoryKey(product.category) === categoryKey(category.name)
    && product.image?.startsWith("/images/offline-snapshot/"))?.image || "/category-placeholder.svg";
}
