import { cpSync, copyFileSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { loadSanitizedEnv, configureLocalPreviewUrls } from "./dev-test.mjs";

const root = resolve(import.meta.dirname, "..");
const local = process.argv.includes("--local");
const preview = join(root, local ? "work/portable-local-app" : "work/portable-export");
mkdirSync(preview, { recursive: true });
for (const dir of ["app", "lib", "types", "worker", "config", "db", "supabase/functions"]) {
  if (existsSync(join(root, dir))) cpSync(join(root, dir), join(preview, dir), { recursive: true });
}
for (const file of ["package.json", "next.config.ts", "vite.config.ts", "tsconfig.json", "postcss.config.mjs", ".env.local"]) {
  if (local && file === ".env.local") continue;
  if (existsSync(join(root, file))) copyFileSync(join(root, file), join(preview, file));
}
for (const dir of ["node_modules", "public"]) {
  if (!existsSync(join(preview, dir))) symlinkSync(join(root, dir), join(preview, dir), process.platform === "win32" ? "junction" : "dir");
}
const hooks = pathToFileURL(join(root, "scripts/portable-build-hooks.mjs")).href;
let env = { ...process.env, GITHUB_PAGES: "true", NODE_OPTIONS: `--import=${hooks}` };
if (local) {
  const loaded = loadSanitizedEnv(join(root, ".env.local.test"));
  if (!loaded.env || loaded.errors.length) throw new Error(loaded.errors.join("\n"));
  env = loaded.env;
  configureLocalPreviewUrls(env, "3000", true);
  env.FANZZY_DATA_MODE = env.NEXT_PUBLIC_FANZZY_DATA_MODE = "production-snapshot";
  env.NODE_OPTIONS = `--import=${hooks}`;
}
const child = spawn(process.execPath, [join(root, "node_modules/vinext/dist/cli.js"), "build"], {
  cwd: preview, env, stdio: "inherit", windowsHide: true,
});
child.on("error", error => { console.error(error.message); process.exitCode = 1; });
child.on("exit", code => {
  if (code !== 0) { process.exitCode = code ?? 1; return; }
  const assets = spawn(process.execPath, [join(root, "scripts/ensure-build-assets.mjs")], { cwd: preview, stdio: "inherit", windowsHide: true });
  assets.on("error", error => { console.error(error.message); process.exitCode = 1; });
  assets.on("exit", result => {
    process.exitCode = result ?? 1;
    if (result === 0 && !local) {
      writeFileSync(join(preview, "dist/client/CNAME"), "fanzzy.in\n");
      writeFileSync(join(preview, "dist/client/.nojekyll"), "GitHub Pages static site.\n");
    }
  });
});
