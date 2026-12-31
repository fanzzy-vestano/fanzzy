type LocalOrderView = {
  environment?: string;
  mode?: string;
  view?: string;
  copiedIds?: string;
  pathname?: string;
  search?: string;
};

export function resolveLocalOrderView(context: LocalOrderView): string {
  if (context.environment !== "local-test" || context.mode !== "production-snapshot"
    || !/^\/admin(?:\/|$)/.test(context.pathname || "")) return "";
  // An explicit sandbox view must not depend on a public environment snapshot
  // retained by an already-open development tab. It changes presentation only.
  if (new URLSearchParams(context.search || "").get("local-orders") === "all") return "all-local-orders";
  return context.view || "";
}

// This is an admin display preference for a writable offline copy. Never infer
// test orders from names, payment methods, ID prefixes, or history markers.
export function filterLocalOrderView<T>(orders: T[], context: LocalOrderView): T[] {
  if (resolveLocalOrderView(context) !== "copied-live-only") return orders;
  const ids: unknown = JSON.parse(context.copiedIds || "null");
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.length > 0)) {
    throw new Error("The copied local order history is unavailable.");
  }
  const copiedIds = new Set(ids);
  return orders.filter(order => order !== null && typeof order === "object"
    && "id" in order && copiedIds.has(order.id));
}
