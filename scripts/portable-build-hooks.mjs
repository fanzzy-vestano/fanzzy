// Select an isolated, WebAssembly-based toolchain on Windows machines whose
// application policy does not allow the native Rolldown build component.
import { createRequire, registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const portable = pathToFileURL(resolve(import.meta.dirname, "../work/portable-build/package.json")).href;
const pglite = createRequire(portable).resolve("@electric-sql/pglite");
const vite = pathToFileURL(resolve(import.meta.dirname, "portable-vite.mjs")).href;
const packages = ["vite", "rollup", "esbuild", "@vitejs/plugin-react", "@electric-sql/pglite"];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const normalized = specifier.replaceAll("\\", "/");
    if (specifier === "@electric-sql/pglite") return nextResolve(pglite, context);
    if (normalized.includes("/node_modules/@vitejs/plugin-react/") && !normalized.includes("/work/portable-build/")) {
      return nextResolve("@vitejs/plugin-react", { ...context, parentURL: portable });
    }
    if (specifier === "vite") return nextResolve(vite, context);
    if (packages.some(name => specifier === name || specifier.startsWith(name + "/"))) {
      return nextResolve(specifier, { ...context, parentURL: portable });
    }
    return nextResolve(specifier, context);
  },
});
