export type DataCacheKind = "fanzzy-products" | "fanzzy-orders" | "fanzzy-product-variants" | "fanzzy-customers" | "fanzzy-pos-sales" | "fanzzy-order-history-deletions";

type DataSource = {
  environment?: string;
  mode?: string;
  supabaseUrl?: string;
  siteApiUrl?: string;
};

// Keep old unscoped keys untouched. Their provenance cannot be established.
export function dataCacheKey(kind: DataCacheKind, source: DataSource = {
  environment: process.env.NEXT_PUBLIC_FANZZY_ENV,
  mode: process.env.NEXT_PUBLIC_FANZZY_DATA_MODE,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" ? "" : "https://pdrcrkxeyqxqgpwfxqpu.supabase.co"),
  siteApiUrl: process.env.NEXT_PUBLIC_SITE_API_URL,
}): string {
  const identity = [source.environment || "default", source.mode || "default", source.supabaseUrl || "unconfigured", source.siteApiUrl || "same-origin"]
    .map((part) => part.trim().replace(/\/$/, "").toLowerCase())
    .join("|");
  return `${kind}:source-v2:${encodeURIComponent(identity)}`;
}

export function authoritativeRecords<T>(remote: { data: T[] | null; error: unknown }, local: T[]): T[] {
  return !remote.error && Array.isArray(remote.data) ? remote.data : local;
}
