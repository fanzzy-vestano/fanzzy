import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const tools = join(root, "work/build-tools/pnpm-11.25.0");
const portable = join(root, "work/portable-build");
mkdirSync(tools, { recursive: true });
mkdirSync(portable, { recursive: true });
const metadataResponse = await fetch("https://registry.npmjs.org/pnpm/11.25.0");
if (!metadataResponse.ok) throw new Error("Could not download portable package manager metadata");
const metadata = await metadataResponse.json();
const response = await fetch(metadata.dist.tarball);
if (!response.ok) throw new Error("Could not download portable package manager");
const bytes = Buffer.from(await response.arrayBuffer());
if (`sha512-${createHash("sha512").update(bytes).digest("base64")}` !== metadata.dist.integrity) throw new Error("Package integrity mismatch");
const archive = join(tools, "package.tgz");
writeFileSync(archive, bytes);
execFileSync("tar", ["-xzf", archive, "-C", tools], { windowsHide: true });
writeFileSync(join(portable, "package.json"), JSON.stringify({
  private: true, type: "module",
  dependencies: {
    vite: "7.3.8", rollup: "npm:@rollup/wasm-node@4.70.0", esbuild: "npm:esbuild-wasm@0.27.0",
    "@vitejs/plugin-react": "5.1.4", "@electric-sql/pglite": "0.5.10",
  },
}, null, 2));
writeFileSync(join(portable, "pnpm-workspace.yaml"), "overrides:\n  rollup: npm:@rollup/wasm-node@4.70.0\n  esbuild: npm:esbuild-wasm@0.27.0\n");
execFileSync(process.execPath, [join(tools, "package/bin/pnpm.cjs"), "--dir", portable, "install", "--ignore-scripts", "--ignore-workspace"], { stdio: "inherit", windowsHide: true });
console.log("Portable build dependencies ready. Run node scripts/preview-portable.mjs.");
