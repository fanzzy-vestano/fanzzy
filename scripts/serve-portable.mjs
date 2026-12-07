import { createServer, request as proxyRequest } from "node:http";
import { resolve, join, relative, isAbsolute, extname } from "node:path";
import { existsSync, createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { loadSanitizedEnv, configureLocalPreviewUrls } from "./dev-test.mjs";
import { startLocalDatabase } from "./local-database.mjs";

const root = resolve(import.meta.dirname, "..");
const preview = join(root, "work/portable-local-app");
if (!existsSync(join(preview, "dist/server"))) throw new Error("Run node scripts/build-portable.mjs --local first.");
const { env, errors } = loadSanitizedEnv(join(root, ".env.local.test"));
if (!env || errors.length) throw new Error(errors.join("\n"));
configureLocalPreviewUrls(env, "3000", true);
env.FANZZY_DATA_MODE = env.NEXT_PUBLIC_FANZZY_DATA_MODE = "production-snapshot";
env.FANZZY_LOCAL_DATABASE_ENGINE = "pglite";
env.FANZZY_LOCAL_DATABASE_DIRECTORY = ".local-portable-preview";
env.FANZZY_LOCAL_DATABASE_PORT = "54325";
env.NODE_OPTIONS = `--import=${pathToFileURL(join(root, "scripts/portable-build-hooks.mjs")).href}`;
const database = await startLocalDatabase(env);
const app = spawn(process.execPath, [join(root, "node_modules/vinext/dist/cli.js"), "start", "--port", "3001", "--hostname", "127.0.0.1"], {
  cwd: preview, env, stdio: "inherit", windowsHide: true,
});
// Production Vinext has no Vite /local-db proxy. Keep browser and server DB
// traffic on the same local origin as the current app and its checkout APIs.
const clientRoot = join(preview, "dist/client");
const mime = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4" };
const server = createServer(async (req, res) => {
  // Vinext's static-file cache uses Windows filesystem separators in URL keys.
  // Serve the compiled public assets directly with normalized URL paths.
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (["GET", "HEAD"].includes(req.method) && pathname !== "/" && !pathname.startsWith("/api/") && !pathname.startsWith("/local-db/") && !pathname.split("/").some(part => part.startsWith("."))) {
      const file = resolve(clientRoot, "." + pathname);
      const rel = relative(clientRoot, file);
      if (!rel.startsWith("..") && !isAbsolute(rel)) {
        const info = await stat(file).catch(() => null);
        if (info?.isFile()) {
          res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "content-length": info.size, "cache-control": "no-store" });
          if (req.method === "HEAD") res.end(); else createReadStream(file).on("error", () => res.destroy()).pipe(res);
          return;
        }
      }
    }
  } catch { res.writeHead(400).end(); return; }
  const databaseRequest = /^\/local-db(?:\/|\?|$)/.test(req.url || "");
  const target = proxyRequest({
    hostname: "127.0.0.1", port: databaseRequest ? 54325 : 3001,
    path: databaseRequest ? (req.url.slice("/local-db".length) || "/") : req.url,
    method: req.method, headers: { ...req.headers, host: databaseRequest ? "127.0.0.1:54325" : req.headers.host },
  }, upstream => { res.writeHead(upstream.statusCode || 502, upstream.headers); upstream.pipe(res); });
  target.on("error", () => {
    if (!res.headersSent) res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "The local app is starting. Please try again shortly." }));
  });
  req.on("aborted", () => target.destroy());
  req.pipe(target);
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(3000, "127.0.0.1", resolve); });
console.log("Portable local checkout: http://localhost:3000 · Razorpay Test Mode");
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close();
  app.kill();
  await database.stop();
  process.exit(code);
}
app.on("error", error => { console.error(error.message); void stop(1); });
app.on("exit", code => { void stop(code ?? 1); });
process.on("SIGINT", () => { void stop(0); });
process.on("SIGTERM", () => { void stop(0); });
