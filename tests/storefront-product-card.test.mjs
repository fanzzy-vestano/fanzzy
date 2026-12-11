import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import Module from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const componentPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../app/storefront-product-card.tsx",
);
const { outputText: code } = ts.transpileModule(
  readFileSync(componentPath, "utf8"),
  {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
);
const componentModule = new Module(componentPath);
componentModule.filename = componentPath;
componentModule.paths = Module._nodeModulePaths(process.cwd());
componentModule._compile(code, componentPath);
const { StorefrontProductCard } = componentModule.exports;

const product = (overrides = {}) => ({
  id: "product-1",
  name: "Amber Ring",
  category: "Rings",
  stock: 1,
  image: "/amber.jpg",
  hoverImage: "/amber-hover.jpg",
  tone: "#faf4e8",
  ...overrides,
});

const renderCard = (overrides = {}) =>
  renderToStaticMarkup(
    React.createElement(StorefrontProductCard, {
      product: product(),
      wished: false,
      cartQuantity: 0,
      isOutOfStock: false,
      showVariantPreview: false,
      discountPercent: 12,
      priceLabel: "₹100",
      comparePriceLabel: "₹114",
      couponName: "",
      imageStyle: () => ({ objectPosition: "50% 50%", transform: "none" }),
      onWishlist() {},
      onAdd() {},
      onDecrease() {},
      onIncrease() {},
      onQuickView() {},
      onImageZoom() {},
      ...overrides,
    }),
  );

test("product card renders sold-out, luxury, promotion, wishlist, and variant states", () => {
  const html = renderCard({
    product: product({
      stock: 1,
      tag: "New",
      variants: [{ name: "Gold", image: "/gold.jpg" }],
      vendorId: "vendor-1",
      vendorName: "Mira",
      vendorSlug: "mira",
    }),
    wished: true,
    isLuxury: true,
    isOutOfStock: true,
    showVariantPreview: true,
    discountPercent: 68,
    promotionBadge: { id: "offer-1", label: "Buy 1 Get 1" },
    couponName: "Studio offer",
  });

  assert.match(html, /product-card luxury-product-card/);
  assert.match(html, /stock-out-overlay/);
  assert.match(html, /aria-label="Amber Ring is sold out"/);
  assert.match(html, /Premium edit/);
  assert.match(html, /promotion-badge/);
  assert.match(html, /product-variants-preview/);
  assert.match(html, /Remove Amber Ring from wishlist/);
  assert.match(html, /Mira’S PRODUCT/);
  assert.match(html, /Studio offer · Applied at checkout/);
});

test("product card keeps add and quantity controls mutually exclusive", () => {
  const availableHtml = renderCard();
  assert.match(availableHtml, /Add Amber Ring to cart/);
  assert.doesNotMatch(availableHtml, /product-cart-control/);

  const inCartHtml = renderCard({ cartQuantity: 2 });
  assert.match(inCartHtml, /Decrease Amber Ring quantity/);
  assert.match(inCartHtml, /<span>2<\/span>/);
  assert.match(inCartHtml, /Increase Amber Ring quantity/);
  assert.doesNotMatch(inCartHtml, /Add Amber Ring to cart/);
});
