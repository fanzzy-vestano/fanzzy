import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const runtimeDirectory = process.env.FANZZY_TEST_PG_RUNTIME;

export async function loadLocalPostgresClient() {
  const entry = runtimeDirectory
    ? pathToFileURL(resolve(runtimeDirectory, "pg/lib/index.js"))
    : "pg";
  return (await import(entry)).default;
}

export async function loadLocalPostgresBinaries() {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const packageName = `@embedded-postgres/${platform}-${process.arch}`;
  let entry;
  try {
    // Resolve the platform package through its owner for pnpm's isolated linker.
    entry = runtimeDirectory
      ? resolve(runtimeDirectory, packageName, "dist/index.js")
      : createRequire(import.meta.resolve("embedded-postgres")).resolve(packageName);
  } catch (error) {
    throw new Error(`Local PostgreSQL is unavailable for ${platform}-${process.arch}. Run pnpm install with development and optional dependencies.`, { cause: error });
  }
  const { initdb, pg_ctl } = await import(pathToFileURL(entry));
  if (!existsSync(initdb) || !existsSync(pg_ctl)) {
    throw new Error(`Local PostgreSQL binaries are missing from ${packageName}. Run pnpm install.`);
  }
  return { initdb, pg_ctl };
}
