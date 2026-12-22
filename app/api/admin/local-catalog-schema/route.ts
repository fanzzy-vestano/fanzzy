import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { isAdminSessionValid } from "../../../../lib/admin-auth";

// This route upgrades a persistent local-test database already running when
// a new catalog column is introduced. Production uses the SQL migration.
export async function POST(request: Request) {
  const url = new URL(request.url);
  if (process.env.FANZZY_ENV !== "local-test" || process.env.FANZZY_DATA_MODE !== "test-fixtures"
    || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    return Response.json({ error: "Available only in local test mode." }, { status: 404 });
  }
  if (request.headers.get("origin") !== url.origin) {
    return Response.json({ error: "Local origin required." }, { status: 403 });
  }
  if (!isAdminSessionValid(request)) {
    return Response.json({ error: "Admin authentication required." }, { status: 401 });
  }
  const port = Number(process.env.FANZZY_LOCAL_POSTGRES_PORT || 55432);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return Response.json({ error: "Invalid local database port." }, { status: 500 });
  }
  try {
    const runtime = resolve(process.env.FANZZY_TEST_PG_RUNTIME || join(process.cwd(), "../../../payment-audit-2026-10-19/db-test/node_modules"));
    const pg = createRequire(import.meta.url)(join(runtime, "pg/lib/index.js"));
    const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: "postgres", ssl: false, connectionTimeoutMillis: 5000 });
    try {
      await client.connect();
      await client.query("alter table public.products add column if not exists customer_visible boolean not null default true; alter table public.products add column if not exists barcode text; create unique index if not exists products_barcode_unique on public.products(barcode) where barcode is not null");
    } finally {
      await client.end();
    }
    return Response.json({ updated: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not update the local product database." }, { status: 500 });
  }
}
