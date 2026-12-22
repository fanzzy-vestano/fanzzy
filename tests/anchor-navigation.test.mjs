import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";
import { sourceHandler } from "./helpers/source-handler.mjs";
import { createCatalogRefreshQueue, withCatalogTimeout } from "../lib/catalog/refresh-queue.ts";
const source = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const links = [];
function visit(node) {
  if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(ast) === "a") links.push(node.attributes.getText(ast).replace(/\s+/g, " "));
  ts.forEachChild(node, visit);
}
visit(ast);
test("storefront has one top anchor and explicit About/logo navigation", () => {
  assert.equal((source.match(/id="top"/g) || []).length, 1);
  for (const id of ["top", "footer"]) assert.ok(links.some(link => link.includes('href="#'+id+'"') && link.includes('scrollToPageAnchor(event, "'+id+'")')), id);
  assert.match(source, /addEventListener\("popstate",/);
});
test("desktop and mobile anchors stay in the mounted page without changing history", () => {
  for (const id of ["shop", "categories", "story"]) {
    const matching = links.filter(link => link.includes('href="#'+id+'"') && link.includes('scrollToPageAnchor(event, "'+id+'")'));
    assert.ok(matching.length >= 2, id);
    assert.ok(matching.some(link => link.includes("closeMobileNav()")), id);
  }
  let prevented = false, scrolled;
  const style = { scrollBehavior: "smooth" };
  sourceHandler("app/page.tsx", "scrollToPageAnchor")({
    cancelOverlayScrollRestore: undefined,
    document: { documentElement: { style }, getElementById: () => ({ getBoundingClientRect: () => ({ top: 40 }) }) },
    window: { scrollY: 60, scrollTo: value => { scrolled = value; }, history: new Proxy({}, { get: () => { throw Error("Must not navigate"); } }) },
  })({ preventDefault: () => { prevented = true; } }, "shop");
  assert.equal(prevented, true); assert.equal(scrolled.top, 100); assert.equal(style.scrollBehavior, "smooth");
});
test("Shop all targets the listing and All pieces can leave a filtered collection", () => {
  const link = links.find(link => link.includes('className="text-link"') && link.includes('activeMerchCollection ?'));
  assert.ok(link);
  assert.ok(link.includes('siteBasePath}/#shop') && link.includes(': "#shop"'));
  assert.match(link, /scrollToPageAnchor\(event, "shop"\)/);
  assert.match(source, /Retry loading pieces/);
});
test("overlay scroll restoration cancels on user input and remains bounded", () => {
  const helper = source.slice(source.indexOf("let cancelOverlayScrollRestore:"), source.indexOf("const scrollToPageAnchor ="));
  assert.doesNotMatch(helper, /style\.minHeight/);
  const callbacks = new Map(), listeners = new Map(), scrolls = []; let id = 0;
  const window = { scrollX: 0, scrollTo: value => scrolls.push(value.top),
    requestAnimationFrame: callback => { callbacks.set(++id, callback); return id; }, cancelAnimationFrame: key => callbacks.delete(key),
    addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: type => listeners.delete(type) };
  const code = ts.transpileModule(helper + "\nreturn restoreOverlayScrollPosition;", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const restore = new Function("window", code)(window);
  restore(120); listeners.get("wheel")();
  assert.deepEqual(scrolls, [120]); assert.equal(callbacks.size, 0); assert.equal(listeners.size, 0);
  restore(220); restore(320);
  for (let i = 0; callbacks.size && i < 10; i++) { const [key, callback] = callbacks.entries().next().value; callbacks.delete(key); callback(); }
  assert.equal(callbacks.size, 0); assert.equal(listeners.size, 0);
  assert.deepEqual(scrolls, [120, 220, 320, 320, 320]);
});
test("catalog refreshes coalesce bursts and dispose without another request", async () => {
  assert.match(source, /createCatalogRefreshQueue\(syncProducts,/);
  const releases = []; let calls = 0;
  const queue = createCatalogRefreshQueue(() => { calls++; return new Promise(resolve => releases.push(resolve)); }, error => { throw error; });
  const first = queue.run(); queue.run(); queue.run();
  assert.equal(calls, 1); releases.shift()(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2); queue.dispose(); releases.shift()(); await first; await queue.run(); assert.equal(calls, 2);
});
test("catalog requests time out and retain an explicit retry action", async () => {
  assert.match(source, /withCatalogTimeout\(Promise\.all\(/);
  await assert.rejects(withCatalogTimeout(new Promise(() => {}), 5), /timed out/);
  assert.equal(await withCatalogTimeout(Promise.resolve("fresh"), 100), "fresh");
  assert.match(source, /Retry loading pieces/);
});
test("a successful empty remote catalog overrides scoped cached products", async () => {
  const cached = [{ id: "stale", sku: "STALE", name: "Old", variants: [] }]; let products, persisted;
  const sync = sourceHandler("app/page.tsx", "syncProducts", "Home")({
    active: true, setCatalogLoadFailed: () => {}, withCatalogTimeout, fetchCatalogProducts: async () => ({ data: [], error: null }),
    fetchStoreSettings: async keys => Object.fromEntries(keys.map(key => [key, { value: null }])),
    browserLocalStorage: { getItem: key => key === "scoped:fanzzy-products" ? JSON.stringify(cached) : null },
    dataCacheKey: key => "scoped:"+key, filterCatalogProducts: rows => rows, isDemoProduct: () => false, normalizeStoredProduct: row => row,
    getProductSetting: () => undefined, defaultProducts: [], setProducts: rows => { products = rows; },
    persistStorefrontProductCache: rows => { persisted = rows; }, setCatalogLoading: () => {},
  });
  await sync(); assert.deepEqual(products, []); assert.deepEqual(persisted, []);
  assert.match(source, /useState<Product\[\]>\(defaultProducts\)/);
});
test("hero settings persist refreshed slides and use cached slides only on read failure", async () => {
  const cache = new Map([["fanzzy-hero-slides", '["/old.webp"]']]); let slides;
  const run = (value, error = null) => sourceHandler("app/page.tsx", "syncHeroSlides", "Home")({
    fetchHomepageSettings: async () => ({ heroSlides: { value, error }, heroImage: { value: null, error } }),
    browserLocalStorage: { getItem: key => cache.get(key) || null, setItem: (key, value) => cache.set(key, value), removeItem: key => cache.delete(key) },
    blockedHeroImage: "blocked", setHeroSlides: value => { slides = value; },
  })();
  await run('["/new.webp","blocked"]'); assert.deepEqual(slides, ["/new.webp"]);
  assert.equal(cache.get("fanzzy-hero-slides"), '["/new.webp"]');
  await run(null, new Error("offline")); assert.deepEqual(slides, ["/new.webp"]);
  await run("[]"); assert.deepEqual(slides, []);
});
