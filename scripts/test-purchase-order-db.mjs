import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { buildSanitizedLocalTestEnv } from "./dev-test.mjs";
import { startLocalDatabase } from "./local-database.mjs";

const root = resolve(import.meta.dirname, "..");
// No .env file, existing database, production snapshot or inherited app secrets.
const directory = `.local-application-audit-po-${Date.now()}`;
if (existsSync(resolve(root, directory))) throw Error("Expected a fresh PO test directory.");
const env = buildSanitizedLocalTestEnv({
  ...(process.env.FANZZY_TEST_PG_RUNTIME ? { FANZZY_TEST_PG_RUNTIME: process.env.FANZZY_TEST_PG_RUNTIME } : {}),
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3036/local-db",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-po-public", SUPABASE_SERVICE_ROLE_KEY: "synthetic-po-service",
  FANZZY_DATA_MODE: "test-fixtures", NEXT_PUBLIC_FANZZY_DATA_MODE: "test-fixtures",
  FANZZY_LOCAL_DATABASE_DIRECTORY: directory, FANZZY_LOCAL_POSTGRES_PORT: "56447", FANZZY_LOCAL_DATABASE_PORT: "54347",
  FANZZY_PO_DB_TEST: "1", FANZZY_PO_TEST_PORT: "56447", FANZZY_PO_TEST_DIRECTORY: directory,
});
await import("./live-readonly-network.cjs");
const database = await startLocalDatabase(env);
try {
  execFileSync(process.execPath, ["--require", "./scripts/live-readonly-network.cjs", "--test", "tests/purchase-order.test.mjs"], {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
    timeout: 120_000,
  });
} finally {
  await database.stop();
}
