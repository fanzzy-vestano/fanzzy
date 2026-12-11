type StorefrontProductCandidate = {
  name: string;
  category: string;
  vendorName?: string | null;
  stock: number;
  price: number;
};

type StorefrontProductSelectorInput<Product extends StorefrontProductCandidate> = {
  products: readonly Product[];
  search: string;
  sort: string;
  categoryMatches: (product: Product) => boolean;
  getCustomerPrice: (product: Pick<Product, "price">) => number;
};

/** Select storefront products without taking ownership of page or pricing state. */
export function selectStorefrontProducts<Product extends StorefrontProductCandidate>({
  products,
  search,
  sort,
  categoryMatches,
  getCustomerPrice,
}: StorefrontProductSelectorInput<Product>): Product[] {
  const query = search.trim().toLowerCase();
  return products
    .filter((product) => {
      const categoryMatch = categoryMatches(product);
      const searchMatch =
        !query ||
        `${product.name} ${product.category} ${product.vendorName || ""}`
          .toLowerCase()
          .includes(query);
      return categoryMatch && searchMatch;
    })
    .sort((left, right) => {
      // Keep low-to-high as the initial storefront order, while allowing customers to change it.
      switch (sort) {
        case "price-high":
          return getCustomerPrice(right) - getCustomerPrice(left);
        case "name":
          return left.name.localeCompare(right.name);
        case "stock":
          return right.stock - left.stock;
        case "featured":
          return 0;
        case "price-low":
        default:
          return getCustomerPrice(left) - getCustomerPrice(right);
      }
    });
}
