import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { loadSanitizedEnv } from "../../scripts/dev-test.mjs";

const origin = process.env.FANZZY_BROWSER_URL || "http://localhost:3000";
const target = new URL(origin);
if (target.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(target.hostname)) {
  throw new Error("Purchasing browser tests only run against a loopback local app.");
}
const { env, errors } = loadSanitizedEnv(fileURLToPath(new URL("../../.env.local.test", import.meta.url)));
if (errors.length || !env?.ADMIN_LOGIN_EMAIL || !env.ADMIN_LOGIN_PASSWORD) {
  throw new Error("A valid .env.local.test with local admin credentials is required.");
}

const openAdmin = async (browser, viewport) => {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const login = await context.request.post(`${origin}/api/admin-auth`, {
    data: { email: env.ADMIN_LOGIN_EMAIL, password: env.ADMIN_LOGIN_PASSWORD },
  });
  assert.equal(login.status(), 200, "local admin login succeeds");
  assert.equal((await login.json()).authenticated, true);
  const page = await context.newPage();
  await page.goto(`${origin}/admin`, { waitUntil: "domcontentloaded" });
  await page.locator(".admin-nav").waitFor({ state: "attached", timeout: 25_000 });
  return { context, page };
};

const navigate = async (page, label) => {
  if (!await page.locator(".admin-nav").isVisible()) {
    await page.locator(".admin-mobile-menu-toggle").click();
  }
  await page.locator(".admin-nav button").filter({ hasText: label }).first().click();
};

test("desktop purchasing forms show and focus required fields without saving data", { timeout: 120_000 }, async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let context;
  try {
    const opened = await openAdmin(browser, { width: 1440, height: 900 });
    context = opened.context;
    const { page } = opened;
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await navigate(page, "Purchase Entry");
    await page.getByRole("heading", { name: "Purchase entry", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /PO vs Purchase Entry/i }).count(), 0);
    await page.getByRole("button", { name: "Create new purchase entry" }).click();
    const entry = page.locator(".purchase-entry-form-card");
    await entry.waitFor();
    const supplier = entry.locator(".product-form-grid").first().locator("select").first();
    if (!await supplier.inputValue()) await supplier.selectOption({ index: 1 });
    await entry.getByRole("button", { name: "Confirm & receive purchase" }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "INV-0001");
    await entry.getByPlaceholder("INV-0001").fill("BROWSER-VALIDATION-NOT-SAVED");
    await entry.getByRole("button", { name: "Confirm & receive purchase" }).click();
    await page.waitForFunction(() => document.activeElement?.matches("[data-purchase-product-line]"));
    const entryRow = entry.locator("tbody tr").first();
    await entryRow.getByRole("combobox").first().fill("Local Test Ring");
    await page.getByRole("option", { name: /Local Test Ring/ }).first().click();
    assert.ok(Number(await entryRow.getByRole("spinbutton", { name: "Unit price", exact: true }).inputValue()) > 0,
      "purchase entry prefills the selected product cost");
    await entry.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await entry.count(), 0);

    await navigate(page, "Purchase Orders");
    await page.getByRole("heading", { name: "Purchase orders", exact: true }).waitFor();
    await page.getByRole("button", { name: "Create purchase order", exact: true }).click();
    const order = page.locator("form.supplier-form-card");
    await order.getByRole("button", { name: "Confirm purchase order" }).click();
    const supplierField = order.locator('[data-validation-key="supplier"]');
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-validation-key") === "supplier");
    assert.match(await order.locator(".po-submit-error").innerText(), /Vendor is required/);
    await supplierField.selectOption({ index: 1 });
    await order.getByRole("button", { name: "Confirm purchase order" }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-validation-key") === "delivery-address");
    assert.match(await order.locator(".po-submit-error").innerText(), /Delivery address is required/);
    await order.locator('[data-validation-key="delivery-address"]').fill("Browser test delivery address");
    const productSelect = order.locator('[data-validation-key="line-0-product"]');
    await productSelect.selectOption("LOCAL-RING");
    const price = order.locator('[data-validation-key="line-0-unitPrice"]');
    assert.equal(await price.getAttribute("required"), null, "PO price remains optional for a first purchase");
    assert.ok(Number(await price.inputValue()) >= 0, "PO uses vendor purchase history without requiring a quoted price");
    await order.getByRole("button", { name: "Back", exact: true }).click();

    await navigate(page, "Products");
    await page.getByRole("button", { name: /Add product/i }).last().click();
    const product = page.getByRole("dialog", { name: "Add a product" });
    await product.waitFor();
    await product.getByRole("button", { name: "Save product" }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "e.g. Celeste Hoops");
    await product.getByPlaceholder("e.g. Celeste Hoops").fill("Browser Validation Product");
    await product.getByRole("button", { name: "Save product" }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "e.g. 7117");
    assert.match(await product.getByRole("alert").innerText(), /HSN code is required/);
    await product.getByRole("button", { name: "Cancel", exact: true }).click();

    await navigate(page, "Vendor Details");
    await page.getByRole("heading", { name: "Vendor details", exact: true }).waitFor();
    await page.getByRole("button", { name: /Add vendor/i }).click();
    await page.getByRole("heading", { name: "Add vendor", exact: true }).waitFor();
    await page.locator(".supplier-profile-form-head").getByRole("button", { name: "Cancel", exact: true }).click();
    assert.deepEqual(pageErrors, [], "no uncaught browser errors");
  } finally {
    await context?.close();
    await browser.close();
  }
});

test("mobile Purchase Entry remains usable without the removed comparison", { timeout: 60_000 }, async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let context;
  try {
    const opened = await openAdmin(browser, { width: 531, height: 667 });
    context = opened.context;
    const { page } = opened;
    await navigate(page, "Purchase Entry");
    await page.getByRole("heading", { name: "Purchase entry", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /PO vs Purchase Entry/i }).count(), 0);
    await page.getByRole("button", { name: "Create new purchase entry" }).click();
    await page.locator(".purchase-entry-form-card").waitFor();
    assert.equal(await page.locator(".purchase-entry-form-card input[placeholder='INV-0001']").count(), 1);
    const layout = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      panelRight: document.querySelector(".purchase-entry-workspace")?.getBoundingClientRect().right,
    }));
    assert.ok(layout.documentWidth <= layout.viewport + 1, "mobile page has no horizontal overflow");
    assert.ok(layout.panelRight <= layout.viewport + 1, "purchase panel fits the mobile viewport");
  } finally {
    await context?.close();
    await browser.close();
  }
});

test("saved Purchase Entry opens a clean printable document and PDF", { timeout: 60_000 }, async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let context;
  try {
    const opened = await openAdmin(browser, { width: 1440, height: 900 });
    context = opened.context;
    const { page } = opened;
    const printFixture = {
      id: "PUR-BROWSER-PRINT", supplierName: "Browser Fixture Supplier", supplierInvoiceNumber: "BROWSER-INV-1",
      purchaseDate: "2026-11-20", supplierInvoiceDate: "2026-11-20", status: "Received",
      createdAt: "2026-11-20T00:00:00.000Z", totalDiscount: 0, additionalCharges: 0, roundOff: 0,
      payments: [], receipts: [], lines: [{ id: "fixture-line", productSku: "BROWSER-ITEM", productName: "Browser print item",
        unit: "Pieces", quantity: 2, freeQuantity: 0, piecesPerUnit: 1, unitPrice: 160,
        gstRate: 3, discountPercent: 0, recoverableGst: true, receivedQuantity: 2 }],
    };
    await context.route(/\/rest\/v1\/store_settings(?:\?|$)/, async (route) => {
      const requestUrl = new URL(route.request().url());
      if (route.request().method() !== "GET" || requestUrl.searchParams.get("key") !== "eq.purchase_entries") return route.continue();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ value: JSON.stringify([printFixture]) }) });
    });
    await navigate(page, "Purchase Entry");
    await page.getByRole("heading", { name: "Purchase entry", exact: true }).waitFor();
    await page.getByText("PUR-BROWSER-PRINT", { exact: true }).waitFor();
    const first = page.locator(".purchase-entry-list tbody tr").filter({ hasText: "PUR-BROWSER-PRINT" });
    await first.getByRole("button", { name: "View" }).click();
    // Suppress the operating-system dialog while inspecting the actual same-page
    // printable frame; init scripts also run in newly attached child frames.
    await context.addInitScript(() => { window.print = () => {}; });
    await page.getByRole("button", { name: "Print / PDF" }).click();
    const printFrame = page.locator('iframe[title="Purchase print document"]');
    await printFrame.waitFor({ state: "attached" });
    const html = await printFrame.evaluate(frame => frame.contentDocument.documentElement.outerHTML);
    assert.equal(context.pages().length, 1, "printing does not open another tab");
    assert.match(html, /Vendor invoice/);
    assert.match(html, /PUR-BROWSER-PRINT/);
    assert.match(html, /Generated by Fanzzy/);
    assert.doesNotMatch(html, /admin-shell|admin-nav|report-table-wrap/);
    const pdfPage = await context.newPage();
    await pdfPage.setContent(html);
    const pdf = await pdfPage.pdf({ format: "A4" });
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    assert.ok(pdf.length > 5000, "PDF contains printable purchase content");
    await pdfPage.close();
  } finally {
    await context?.close();
    await browser.close();
  }
});
