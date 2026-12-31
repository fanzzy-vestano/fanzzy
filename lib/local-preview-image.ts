type LocalImageContext = { environment?: string; databaseUrl?: string };

/** Render existing sandbox uploads on the current origin; never rewrite records. */
export function localPreviewImageSource<T extends string | undefined>(source: T, context: LocalImageContext = {
  environment: process.env.NEXT_PUBLIC_FANZZY_ENV,
  databaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
}): T {
  if (!source || context.environment !== "local-test" || !source.startsWith("http://")) return source;
  try {
    const database = new URL(context.databaseUrl || ""), image = new URL(source);
    const loopback = (url: URL) => url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
      && Boolean(url.port) && !url.username && !url.password;
    if (!loopback(database) || database.pathname !== "/local-db" || database.search || database.hash
      || !loopback(image) || image.port !== database.port
      || !/^\/local-db\/storage\/v1\/object\/public\/fanzzy-assets\/(?:products|homepage|categories|collections|vendors|exchange-requests)\/[a-zA-Z0-9-]+\.(?:jpe?g|png|webp|avif)$/i.test(image.pathname)) return source;
    return `${image.pathname}${image.search}${image.hash}` as T;
  } catch { return source; }
}
