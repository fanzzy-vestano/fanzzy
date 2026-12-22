import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

const root = new URL("../", import.meta.url);
const docs = new URL("../docs/", import.meta.url);

const routes = [
  "404.html",
  "index.html",
  "admin/index.html",
  "collections/index.html",
  "track-order/index.html",
  "vendor/index.html",
  "vendor/login/index.html",
  "vendors/index.html",
  "vendors/store/index.html",
];

test("exports every public GitHub Pages route", async () => {
  for (const route of routes) {
    const html = await readFile(new URL(route, docs), "utf8");
    assert.match(html, /<!DOCTYPE html>/i, route);
    assert.match(html, /<meta name="viewport"/i, route);
    assert.doesNotMatch(html, /chatgpt|openai|codex-preview|_sites-preview/i, route);
  }
  assert.equal((await readFile(new URL("CNAME", docs), "utf8")).trim(), "fanzzy.in");
  await access(new URL(".nojekyll", docs));
});

test("ships the external APIs required by the static application", async () => {
  const assetNames = (await readdir(new URL("assets/", docs))).filter((name) => name.endsWith(".js"));
  const bundles = await Promise.all(assetNames.map((name) => readFile(new URL(`assets/${name}`, docs), "utf8")));
  const javascript = bundles.join("\n");
  if (process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test") {
    // An isolated build must retain same-origin routes and omit live endpoints.
    // Production export assertions below remain unchanged for that target.
    assert.doesNotMatch(javascript, /https:\/\/fanzzy-razorpay-api\.fanzzy\.workers\.dev/);
    assert.doesNotMatch(javascript, /https:\/\/[^"'\s]+\/functions\/v1\/customer-auth/);
    const localRoutes = new Set();
    for (const bundle of bundles) {
      const ast = ts.createSourceFile("bundle.js", bundle, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      const visit = node => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) localRoutes.add(node.text);
        ts.forEachChild(node, visit);
      };
      visit(ast);
    }
    assert.ok([...localRoutes].some(route => route === "/api" || route.startsWith("/api/")), "Same-origin API route is present");
    assert.ok([...localRoutes].some(route => route.includes("/customer-auth")), "Same-origin customer auth route is present");
    assert.match(javascript, /local-test/);
  } else {
    assert.match(javascript, /fanzzy-razorpay-api\.fanzzy\.workers\.dev/);
    assert.match(javascript, /functions\/v1\/customer-auth/);
  }
  assert.match(javascript, /fanzzy-vendor-session-token/);
  assert.match(javascript, /vendors\/store\/\?slug=/);
});

test("ships valid manifests and every required icon", async () => {
  for (const manifestName of ["manifest.webmanifest", "admin.webmanifest"]) {
    const manifest = JSON.parse(await readFile(new URL(manifestName, docs), "utf8"));
    assert.equal(typeof manifest.name, "string");
    assert.ok(manifest.name.length > 0);
    assert.ok(Array.isArray(manifest.icons));
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      assert.equal(typeof icon.src, "string");
      await access(join(fileURLToPath(docs), icon.src.replace(/^\//, "")));
    }
  }
  await access(new URL("sw.js", docs));
  await access(new URL("favicon.svg", docs));
});

test("does not publish private environment files", async () => {
  const published = await readdir(docs, { recursive: true });
  assert.equal(published.some((name) => /(^|[\\/])\.env(?:\.|$)/i.test(name)), false);
  assert.equal(published.some((name) => /hosting\.json$/i.test(name)), false);
  await assert.rejects(access(new URL(".openai/hosting.json", root)));
});
