import { PGlite } from "../work/portable-build/node_modules/@electric-sql/pglite/dist/index.js";
import { mkdirSync } from "node:fs";

// Keep a client lease for the entire transaction. PGlite has one PostgreSQL
// connection, so concurrent HTTP requests must not interleave transactions.
export async function createPortablePool(directory) {
  mkdirSync(directory, { recursive: true });
  const db = new PGlite(directory);
  await db.waitReady;
  let queue = Promise.resolve();
  const acquire = async () => {
    const previous = queue;
    let unlock;
    queue = new Promise(resolve => { unlock = resolve; });
    await previous;
    return unlock;
  };
  const query = async (sql, values = []) => {
    const result = values.length ? await db.query(sql, values) : (await db.exec(sql)).at(-1);
    return { ...result, rows: result?.rows || [], rowCount: Math.max(result?.affectedRows ?? 0, result?.rows?.length ?? 0) };
  };
  return {
    async query(sql, values) {
      const release = await acquire();
      try { return await query(sql, values); } finally { release(); }
    },
    async connect() {
      const unlock = await acquire();
      let released = false;
      return { query, release() { if (!released) { released = true; unlock(); } } };
    },
    async end() { await queue; await db.close(); },
  };
}
