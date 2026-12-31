import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { sourceHandler } from "./helpers/source-handler.mjs";

test("admin sidebar renders the versioned original logo under the configured site path", () => {
  const admin = readFileSync(new URL("../app/admin/page.tsx", import.meta.url), "utf8");
  const logo = readFileSync(new URL("../public/fanzzy-mark.png", import.meta.url));
  const version = createHash("sha256").update(logo).digest("hex").slice(0, 12);
  const mark = admin.match(/<span\b[^>]*className="admin-brand-mark"[^>]*>[\s\S]*?<\/span>/);
  assert.ok(mark, "Admin sidebar must contain its brand mark");
  const snippet = ts.transpileModule("const mark = (" + mark[0] + ");", {
    fileName: "brand.tsx",
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const renderMark = new Function("require", "exports", "siteAsset", "localPreviewImageSource", snippet + "\nreturn mark;");
  const makeSiteAsset = sourceHandler("app/admin/page.tsx", "siteAsset");
  for (const siteBasePath of ["", "/shop"]) {
    const html = renderToStaticMarkup(renderMark(() => jsxRuntime, {}, makeSiteAsset({ siteBasePath }), value => value));
    assert.ok(html.includes('src="' + siteBasePath + '/fanzzy-mark.png?v=' + version + '"'), html);
  }
});
