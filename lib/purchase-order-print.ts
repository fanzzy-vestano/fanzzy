import { poItemInput, poLineAmounts, poTotals, type PurchaseOrder } from "./purchase-order";

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);

export function purchaseOrderPrintHtml(order: PurchaseOrder, logoUrl: string) {
  const totals = poTotals(order.items.map(poItemInput), order.shipping);
  const hasPendingPrice = order.items.some((item) => item.unit_price <= 0);
  const hasDiscount = order.items.some((item) => item.discount_percent > 0);
  const hasGst = order.items.some((item) => item.gst_rate > 0);
  const extraFields = [["Payment terms", order.payment_terms], ["Terms and conditions", order.terms], ["Notes", order.notes]]
    .filter(([, value]) => Boolean(value));
  const paperHeight = Math.min(280, Math.max(110, 85 + order.items.length * 17 + extraFields.length * 12));
  const rows = order.items.map((item) => {
    const amounts = poLineAmounts(poItemInput(item));
    return `<div class="item"><strong>${escape(item.product_name)}</strong><small>${escape(item.sku)}${item.variant ? ` · ${escape(item.variant)}` : ""}</small>
      <div class="item-line"><span>${item.quantity} ${escape(item.unit)} × ${item.unit_price > 0 ? money(item.unit_price) : "Price pending"}</span><b>${item.unit_price > 0 ? money(amounts.total) : "Pending"}</b></div>
      ${item.pieces_per_unit > 1 ? `<small>${item.pieces_per_unit} pieces per unit</small>` : ""}</div>`;
  }).join("");
  const fields = extraFields.map(([label, value]) => `<section><b>${escape(label)}</b><p>${escape(value)}</p></section>`).join("");
  const summary = [["Subtotal", totals.subtotal], ...(hasDiscount ? [["Discount", -totals.discount] as const] : []),
    ...(hasGst ? [["GST", totals.gst] as const] : []), ["Shipping", totals.shipping], ["Grand total", totals.grandTotal]]
    .map(([label, value]) => `<div class="${label === "Grand total" ? "grand" : ""}"><span>${label}</span><strong>${hasPendingPrice && (label === "Subtotal" || label === "Grand total") ? "Pending price" : money(Number(value))}</strong></div>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${escape(order.po_number)} - Fanzzy Purchase Order</title><style>
    @page{size:58mm ${paperHeight}mm;margin:2mm}*{box-sizing:border-box}html,body{width:54mm;margin:0;padding:0}
    body{font:9px/1.35 Arial,sans-serif;color:#161616}p{margin:2px 0;white-space:pre-wrap;overflow-wrap:anywhere}
    header{text-align:center;border-bottom:1px solid #222;padding-bottom:5px;margin-bottom:6px}
    img{width:24px;height:24px;object-fit:contain}.brand{font-size:14px;letter-spacing:.08em}.sub{font-size:8px;color:#444}
    h1{font-size:12px;margin:4px 0 2px}h2{font-size:9px;margin:0 0 2px}.meta{display:flex;justify-content:space-between;gap:4px}
    section{padding:5px 0;border-bottom:1px dashed #777;break-inside:avoid}.item{padding:5px 0;border-bottom:1px dashed #777;break-inside:avoid}
    .item strong,.item small{display:block;overflow-wrap:anywhere}.item small{font-size:8px;color:#444}.item-line,.summary div{display:flex;justify-content:space-between;gap:4px}
    .summary{padding:6px 0}.summary div{padding:2px 0}.grand{font-size:11px;border-top:1px solid #222;margin-top:3px;padding-top:4px!important}
    .signature{border-top:1px solid #222;margin-top:12px;padding-top:3px;font-size:8px;break-inside:avoid}
    </style></head><body>
    <header><img src="${escape(logoUrl)}" alt=""><div class="brand">FANZZY</div><div class="sub">Vestano Retail · fanzzy.in</div><h1>Purchase Order</h1><div>${escape(order.po_number)}</div><div class="meta"><span>${escape(order.po_date)}</span>${order.expected_delivery ? `<span>Expected ${escape(order.expected_delivery)}</span>` : ""}</div></header>
    <section><h2>Vendor</h2><p><strong>${escape(order.supplier.name)}</strong>${order.supplier.address || order.supplier.location ? `<br>${escape(order.supplier.address || order.supplier.location)}` : ""}${order.supplier.gstin ? `<br>GSTIN: ${escape(order.supplier.gstin)}` : ""}${order.supplier.phone ? `<br>${escape(order.supplier.phone)}` : ""}</p></section>
    <section><h2>Deliver to</h2><p>${escape(order.delivery_address)}</p></section>
    <div>${rows}</div><div class="summary">${summary}</div>${fields}<div class="signature">Authorized signature</div></body></html>`;
}

export function openPurchaseOrderPrint(order: PurchaseOrder) {
  const frame = document.createElement("iframe");
  frame.title = "Purchase order print document";
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, { position: "fixed", left: "-10000px", top: "0", width: "900px", height: "700px", border: "0", opacity: "0", pointerEvents: "none" });
  document.body.appendChild(frame);
  const print = frame.contentWindow;
  if (!print) { frame.remove(); return false; }
  print.addEventListener("afterprint", () => frame.remove(), { once: true });
  print.document.open();
  print.document.write(purchaseOrderPrintHtml(order, new URL("/fanzzy-logo.png", window.location.origin).href));
  print.document.close();
  window.setTimeout(() => {
    const contentHeight = print.document.body?.getBoundingClientRect().height;
    if (contentHeight && Number.isFinite(contentHeight)) {
      const pageHeight = Math.min(280, Math.max(85, Math.ceil(contentHeight * 25.4 / 96) + 6));
      const pageStyle = print.document.createElement("style");
      pageStyle.textContent = `@page{size:58mm ${pageHeight}mm;margin:2mm}`;
      print.document.head.appendChild(pageStyle);
    }
    print.focus();
    print.print();
  }, 250);
  return true;
}
