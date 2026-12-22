export type ProductBarcodePrintInput = {
  productName: string;
  sku?: string;
  barcode: string;
  price?: string | number;
  copies?: number;
};

// Code 128 bar/space widths for values 0-106. The supplied PRN uses Code 128M,
// which switches numeric runs to Code 128C. Reproduce that compact encoding in
// the browser so the bars have the same width as the printer-native template.
const code128Patterns = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
] as const;

const escapeHtml = (value: unknown) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

const normalizedCopies = (copies: unknown) => Math.min(100, Math.max(1, Math.floor(Number(copies) || 1)));

const validateBarcode = (barcode: unknown) => {
  const value = String(barcode || "").trim();
  if (!value) throw new Error("This product does not have a barcode yet.");
  if (!/^\d{5}$/.test(value)) throw new Error("Barcode must be exactly five digits. Refresh the product catalog to update old barcodes.");
  return value;
};

const barcodeSvg = (value: string) => {
  const dataCodes = value.length % 2 === 0
    ? [105, ...value.match(/\d{2}/g)!.map(Number)]
    : [104, value.charCodeAt(0) - 32, 99, ...value.slice(1).match(/\d{2}/g)!.map(Number)];
  const checksum = (dataCodes[0] + dataCodes.slice(1).reduce((sum, code, index) => sum + code * (index + 1), 0)) % 103;
  const codes = [...dataCodes, checksum, 106];
  const quietZone = 10;
  let x = quietZone;
  const bars: string[] = [];

  for (const code of codes) {
    const pattern = code128Patterns[code];
    for (let index = 0; index < pattern.length; index += 1) {
      const width = Number(pattern[index]);
      if (index % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${width}" height="34" />`);
      x += width;
    }
  }

  const totalWidth = x + quietZone;
  return `<svg class="barcode-bars" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 34" preserveAspectRatio="none" role="img" aria-label="Barcode ${escapeHtml(value)}"><g fill="#000">${bars.join("")}</g></svg>`;
};

const printablePrice = (value: string | number | undefined) => {
  const rawValue = String(value ?? "").trim();
  if (!rawValue) return "";
  const amount = Number(rawValue.replace(/[^\d.-]/g, ""));
  return Number.isFinite(amount) ? `FRP: ${amount.toFixed(2)}` : "";
};

const labelMarkup = (input: ProductBarcodePrintInput) => {
  const barcode = validateBarcode(input.barcode);
  const price = printablePrice(input.price);
  const productName = (String(input.productName || "").replace(/\s+/g, " ").trim() || "Fanzzy product").slice(0, 22);
  return `<section class="label">
    <div class="label-copy">
      <strong class="brand">fanZZy</strong>
      <span class="product-name">${escapeHtml(productName)}</span>
      ${price ? `<span class="price">${escapeHtml(price)}</span>` : ""}
    </div>
    <div class="barcode-block">
      ${barcodeSvg(barcode)}
      <span class="barcode-number">${escapeHtml(barcode)}</span>
    </div>
  </section>`;
};

export const renderBarcodePrintDocument = (inputs: ProductBarcodePrintInput[]) => {
  const labels = inputs.flatMap((input) => Array.from({ length: normalizedCopies(input.copies) }, () => labelMarkup(input)));
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Fanzzy barcode labels</title>
<style>
  @page { size: 79.5mm 12mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { font-family: Arial, Helvetica, sans-serif; }
  .label {
    width: 79.5mm;
    height: 12mm;
    position: relative;
    overflow: hidden;
    break-after: page;
    page-break-after: always;
  }
  .label:last-child { break-after: auto; page-break-after: auto; }
  /* Positions are the supplied 203-dpi PRN coordinates, rotated upright. */
  .label-copy { line-height: 1; }
  .brand, .product-name, .price, .barcode-block { position: absolute; }
  .brand { left: 2.125mm; top: .625mm; font-size: 8pt; letter-spacing: .2pt; }
  .product-name { left: 2.125mm; top: 4mm; width: 22mm; overflow: hidden; white-space: nowrap; font-size: 6pt; }
  .price { left: 6.125mm; top: 8.125mm; white-space: nowrap; font-size: 6pt; font-weight: 700; }
  .barcode-block { left: 24.25mm; top: 1.25mm; width: 24.25mm; display: flex; flex-direction: column; align-items: stretch; }
  .barcode-bars { display: block; width: 100%; height: 4.625mm; shape-rendering: crispEdges; }
  .barcode-number { margin-top: .75mm; text-align: center; font-family: Arial, Helvetica, sans-serif; font-size: 6pt; letter-spacing: 1pt; line-height: 1; }
  @media screen {
    body { padding: 14px; background: #d8d8d8; }
    .label { margin: 0 auto 14px; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.2); }
  }
  @media print {
    html, body { width: 79.5mm; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style></head><body>${labels.join("")}</body></html>`;
};

const showBarcodePrintPreview = (markup: string) => {
  document.getElementById("fanzzy-barcode-print-preview")?.remove();
  const backdrop = document.createElement("div");
  backdrop.id = "fanzzy-barcode-print-preview";
  backdrop.className = "barcode-print-preview-backdrop";
  backdrop.setAttribute("role", "presentation");

  const dialog = document.createElement("section");
  dialog.className = "barcode-print-preview";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", "Barcode label preview");

  const heading = document.createElement("h2");
  heading.textContent = "Barcode labels ready";
  const help = document.createElement("p");
  help.textContent = "Print the labels below. If the print dialog is blocked, download the label sheet and open it in your browser.";
  const actions = document.createElement("div");
  actions.className = "barcode-print-preview-actions";
  const printButton = document.createElement("button");
  printButton.type = "button";
  printButton.textContent = "Print labels";
  const download = document.createElement("a");
  download.textContent = "Download labels";
  download.download = "fanzzy-barcode-labels.html";
  download.href = URL.createObjectURL(new Blob([markup], { type: "text/html;charset=utf-8" }));
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.textContent = "Close";
  const frame = document.createElement("iframe");
  frame.title = "Printable barcode labels";
  frame.srcdoc = markup;

  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    URL.revokeObjectURL(download.href);
    backdrop.remove();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };
  printButton.addEventListener("click", () => {
    const printFrame = frame.contentWindow;
    if (!printFrame) {
      help.textContent = "Print dialog unavailable here. Download the label sheet and open it in your browser to print.";
      return;
    }
    try {
      printFrame.focus();
      printFrame.print();
    } catch {
      help.textContent = "Print dialog unavailable here. Download the label sheet and open it in your browser to print.";
    }
  });
  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", onKeyDown);
  actions.append(printButton, download, closeButton);
  dialog.append(heading, help, actions, frame);
  backdrop.append(dialog);
  document.body.append(backdrop);
  printButton.focus();
};

const openBarcodePrintDialog = (inputs: ProductBarcodePrintInput[]) => {
  if (typeof window === "undefined") throw new Error("Barcode printing is only available in the browser.");
  showBarcodePrintPreview(renderBarcodePrintDocument(inputs));
  return "inline";
};

export async function printProductBarcode(input: ProductBarcodePrintInput) {
  const barcode = validateBarcode(input.barcode);
  const job = { ...input, barcode, copies: normalizedCopies(input.copies) };
  const preview = openBarcodePrintDialog([job]);
  return { preview, printedProducts: 1, printedLabels: job.copies };
}

export async function printProductBarcodes(inputs: ProductBarcodePrintInput[]) {
  const jobs = inputs
    .filter((input) => String(input.barcode || "").trim())
    .map((input) => ({ ...input, barcode: validateBarcode(input.barcode), copies: normalizedCopies(input.copies) }));
  if (!jobs.length) throw new Error("Select at least one product with a barcode.");

  const preview = openBarcodePrintDialog(jobs);
  return {
    preview,
    printedProducts: jobs.length,
    printedLabels: jobs.reduce((sum, input) => sum + input.copies, 0),
  };
}
