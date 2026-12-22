import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { loadSanitizedEnv } from "../../scripts/dev-test.mjs";

const origin = process.env.FANZZY_BROWSER_URL;
if (origin !== "http://localhost:3003") throw new Error("Persisted purchase E2E runs only on the isolated browser QA instance at localhost:3003.");
const { env, errors } = loadSanitizedEnv(fileURLToPath(new URL("../../.env.local.test", import.meta.url)));
if (errors.length || !env?.ADMIN_LOGIN_EMAIL || !env.ADMIN_LOGIN_PASSWORD) throw new Error("Local test credentials are required.");

const navigate = async (page, label) => page.locator(".admin-nav button").filter({ hasText: label }).first().click();
const catalogRow = (page, sku) => page.locator(".product-list-row").filter({ hasText: sku });

test("isolated browser QA: product and vendor creation, PO, receipt, stock, price, reload", { timeout: 180_000 }, async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  try {
    const login = await context.request.post(`${origin}/api/admin-auth`, {
      data: { email: env.ADMIN_LOGIN_EMAIL, password: env.ADMIN_LOGIN_PASSWORD },
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const readProduct = async (sku) => {
      const response = await context.request.get(`${origin}/local-db/rest/v1/products?sku=eq.${encodeURIComponent(sku)}&select=sku,stock,cost,price,status`, {
        headers: { apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
      });
      assert.equal(response.status(), 200, `read stored product ${sku}`);
      const rows = await response.json();
      assert.equal(rows.length, 1, `product ${sku} is persisted`);
      return rows[0];
    };
    await page.goto(`${origin}/admin`, { waitUntil: "domcontentloaded" });
    await page.locator(".admin-nav").waitFor();

    const suffix = Date.now().toString(36);
    const supplierName = `QA Purchase Supplier ${suffix}`;
    const first = { name: `QA Receipt Earrings ${suffix}`, sku: `QA-EAR-${suffix.toUpperCase()}`, poQty: 10, receiptQty: 10, receiptCost: 160 };
    const second = { name: `QA Receipt Bracelet ${suffix}`, sku: `QA-BRA-${suffix.toUpperCase()}`, poQty: 50, receiptQty: 50, receiptCost: 30 };

    await navigate(page, "Vendor Details");
    await page.getByRole("button", { name: /Add vendor/i }).click();
    const vendorForm = page.locator(".supplier-profile-form");
    await vendorForm.getByPlaceholder("e.g. ABC Collections").fill(supplierName);
    await vendorForm.getByPlaceholder("Mobile number").fill("9000000001");
    await vendorForm.getByRole("button", { name: "Save vendor" }).click();
    await vendorForm.waitFor({ state: "detached" });
    await page.getByText(supplierName, { exact: true }).first().waitFor();
    const vendorRow = page.locator(".supplier-bill-summary-row").filter({ hasText: supplierName });
    await vendorRow.getByRole("button", { name: "Edit" }).click();
    await vendorForm.getByPlaceholder("Name").fill("QA Receiving Contact");
    await vendorForm.getByRole("button", { name: "Save changes" }).click();
    await vendorForm.waitFor({ state: "detached" });

    await navigate(page, "Products");
    for (const product of [first, second]) {
      await page.getByRole("button", { name: /Add product/i }).last().click();
      const form = page.getByRole("dialog", { name: "Add a product" });
      await form.getByPlaceholder("e.g. Celeste Hoops").fill(product.name);
      await form.getByPlaceholder("FZ-CEL-05").fill(product.sku);
      await form.getByPlaceholder("e.g. 7117").fill("7117");
      await form.getByPlaceholder("e.g. 5").fill("3");
      await form.getByRole("button", { name: "Save product" }).click();
      await form.waitFor({ state: "detached", timeout: 30_000 });
      await page.getByText(product.name, { exact: true }).first().waitFor();
      const row = catalogRow(page, product.sku);
      assert.match(await row.innerText(), /Draft/);
      const stored = await readProduct(product.sku);
      assert.equal(Number(stored.stock), 0);
      assert.equal(stored.status, "Draft");
    }

    await navigate(page, "Purchase Orders");
    await page.getByRole("button", { name: "Create purchase order", exact: true }).click();
    const orderForm = page.locator("form.supplier-form-card");
    await orderForm.locator('[data-validation-key="supplier"]').selectOption({ label: supplierName });
    await orderForm.locator('[data-validation-key="delivery-address"]').fill("QA local receiving desk");
    await orderForm.locator('[data-validation-key="line-0-product"]').selectOption(first.sku);
    await orderForm.locator('[data-validation-key="line-0-quantity"]').fill(String(first.poQty));
    await orderForm.locator('[data-validation-key="line-0-unitPrice"]').fill("150");
    await orderForm.locator('[data-validation-key="line-0-supplier-type"]').selectOption("RD");
    await orderForm.getByRole("button", { name: "+ Add product" }).click();
    await orderForm.locator('[data-validation-key="line-1-product"]').selectOption(second.sku);
    await orderForm.locator('[data-validation-key="line-1-quantity"]').fill(String(second.poQty));
    await orderForm.locator('[data-validation-key="line-1-unitPrice"]').fill("25");
    assert.match(await orderForm.locator(".module-summary").last().innerText(), /₹2,832\.50/);
    await orderForm.getByRole("button", { name: "Confirm purchase order" }).click();
    await orderForm.waitFor({ state: "detached", timeout: 30_000 });
    await page.getByText(first.sku, { exact: true }).first().waitFor();

    await navigate(page, "Products");
    for (const product of [first, second]) {
      assert.match(await catalogRow(page, product.sku).innerText(), /Draft/);
      assert.equal(Number((await readProduct(product.sku)).stock), 0, "PO creation does not receive stock");
    }

    await navigate(page, "Purchase Entry");
    await page.getByRole("button", { name: "Create new purchase entry" }).click();
    const entry = page.locator(".purchase-entry-form-card");
    await entry.locator(".product-form-grid").first().locator("select").first().selectOption({ label: supplierName });
    await entry.getByPlaceholder("INV-0001").fill(`QA-INV-${suffix}`);
    const line = entry.locator("tbody tr").first();
    await line.locator("td:first-child select").selectOption(first.sku);
    await line.locator("td:nth-child(4) input").fill(String(first.receiptQty));
    await line.locator("td:nth-child(8) input").fill(String(first.receiptCost));
    await line.locator("td:nth-child(9) input").fill("3");
    await entry.getByRole("button", { name: "+ Add product" }).click();
    const secondLine = entry.locator("tbody tr").nth(1);
    await secondLine.locator("td:first-child select").selectOption(second.sku);
    await secondLine.locator("td:nth-child(4) input").fill(String(second.receiptQty));
    await secondLine.locator("td:nth-child(8) input").fill(String(second.receiptCost));
    await secondLine.locator("td:nth-child(9) input").fill("3");
    assert.match(await entry.locator(".module-summary").last().innerText(), /₹3,193\.00/);
    await entry.getByRole("button", { name: "Confirm & receive purchase" }).click();
    await entry.waitFor({ state: "detached", timeout: 30_000 });
    await page.getByText(`QA-INV-${suffix}`, { exact: true }).first().waitFor();
    const purchaseRow = page.locator(".purchase-entry-list tbody tr").filter({ hasText: `QA-INV-${suffix}` }).first();
    assert.match(await purchaseRow.innerText(), /Received/i);
    const popupPromise = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print / PDF" }).click();
    const printPage = await popupPromise;
    await printPage.waitForLoadState("domcontentloaded");
    const printed = await printPage.content();
    assert.match(printed, new RegExp(first.sku));
    assert.match(printed, new RegExp(second.sku));
    assert.doesNotMatch(printed, /admin-shell|admin-nav|report-table-wrap/);
    const pdf = await printPage.pdf({ format: "A4" });
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
    await printPage.close();
    await page.locator('.purchase-entry-list input[placeholder="ID, supplier or invoice"]').fill(`QA-INV-${suffix}`);
    await page.getByRole("heading", { name: "1 purchases" }).waitFor();

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".admin-nav").waitFor();
    await navigate(page, "Vendor Details");
    await page.locator(".supplier-bill-summary-row").filter({ hasText: supplierName }).waitFor();
    await navigate(page, "Products");
    for (const product of [first, second]) {
      const row = catalogRow(page, product.sku);
      await row.waitFor();
      assert.match(await row.innerText(), new RegExp(`${product.receiptQty} in stock`));
      assert.match(await row.innerText(), new RegExp(`Weighted cost: ₹${product.receiptCost}`));
      const stored = await readProduct(product.sku);
      assert.equal(Number(stored.stock), product.receiptQty);
      assert.equal(Number(stored.cost), product.receiptCost);
      assert.equal(Number(stored.price), product.receiptCost === 160 ? 248 : 47);
      assert.equal(stored.status, "Published");
    }
    await navigate(page, "Purchase Entry");
    await page.locator('.purchase-entry-list input[placeholder="ID, supplier or invoice"]').fill(`QA-INV-${suffix}`);
    const receivedRow = page.locator(".purchase-entry-list tbody tr").filter({ hasText: `QA-INV-${suffix}` }).first();
    await receivedRow.getByRole("button", { name: "View" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Cancel purchase" }).click();
    await receivedRow.locator(".status-pill").filter({ hasText: /Cancelled/i }).waitFor();
    for (const product of [first, second]) assert.equal(Number((await readProduct(product.sku)).stock), 0, "cancellation reverses received stock");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".admin-nav").waitFor();
    await navigate(page, "Purchase Entry");
    await page.locator('.purchase-entry-list input[placeholder="ID, supplier or invoice"]').fill(`QA-INV-${suffix}`);
    assert.match(await page.locator(".purchase-entry-list tbody tr").filter({ hasText: `QA-INV-${suffix}` }).first().innerText(), /Cancelled/i);
    for (const product of [first, second]) assert.equal(Number((await readProduct(product.sku)).stock), 0);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
    await browser.close();
  }
});
