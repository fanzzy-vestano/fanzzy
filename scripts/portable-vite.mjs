export * from "../work/portable-build/node_modules/vite/dist/node/index.js";
import { transformWithEsbuild } from "../work/portable-build/node_modules/vite/dist/node/index.js";

// Vinext imports this Vite 8 symbol even when its Vite 7 branch is selected.
// Keep that import linkable using the equivalent supported transform.
export const transformWithOxc = (code, filename, options = {}) => transformWithEsbuild(code, filename, {
  loader: options.lang || "tsx",
  jsx: options.jsx?.runtime === "automatic" ? "automatic" : "transform",
  sourcemap: options.sourcemap,
});
