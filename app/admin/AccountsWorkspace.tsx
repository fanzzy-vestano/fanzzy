"use client";
import { browserLocalStorage } from "../../lib/browser-storage";


import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchStoreSetting, saveStoreSetting } from "../../lib/supabase/catalog";
import { purchaseTotals, type Purchase, type PurchasePaymentMethod } from "../../lib/purchase-entry";

const purchaseStorageKey = "fanzzy-purchase-entries";
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value || 0);
const number = (value: unknown) => Math.max(0, Number(value) || 0);

const parsePurchases = (value: string | null): Purchase[] => {
  try {
    const parsed = value ? JSON.parse(value) as Purchase[] : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((purchase) => purchase?.id && purchase.supplierName && Array.isArray(purchase.lines)).map((purchase) => ({
      ...purchase,
      totalDiscount: number(purchase.totalDiscount),
      additionalCharges: number(purchase.additionalCharges),
      roundOff: Number(purchase.roundOff) || 0,
      payments: Array.isArray(purchase.payments) ? purchase.payments : [],
      receipts: Array.isArray(purchase.receipts) ? purchase.receipts : [],
    }));
  } catch {
    return [];
  }
};

type PaymentDraft = { amount: string; method: PurchasePaymentMethod; reference: string; notes: string };
const blankPayment = (): PaymentDraft => ({ amount: "", method: "UPI", reference: "", notes: "" });

export default function AccountsWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<Record<string, PaymentDraft>>({});
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | "Paid" | "Partial" | "Unpaid">("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    void fetchStoreSetting("purchaseEntries").then((result) => {
      if (!active) return;
      const local = typeof window !== "undefined" ? browserLocalStorage.getItem(purchaseStorageKey) : null;
      setPurchases(parsePurchases(result.value || local));
      setError(result.error && !local ? "Could not load purchase accounts." : "");
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!expandedId) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpandedId(null);
    };
    window.addEventListener("keydown", onEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onEscape);
      previousFocus?.focus();
    };
  }, [expandedId]);

  const accountPurchases = useMemo(() => purchases
    .filter((purchase) => purchase.status !== "Draft" && purchase.status !== "Cancelled")
    .filter((purchase) => {
      const totals = purchaseTotals(purchase);
      const matchesSearch = !search.trim() || `${purchase.id} ${purchase.supplierName} ${purchase.supplierInvoiceNumber}`.toLowerCase().includes(search.trim().toLowerCase());
      return matchesSearch && (!status || totals.paymentStatus === status);
    })
    .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate)), [purchases, search, status]);

  const outstanding = accountPurchases.reduce((total, purchase) => total + purchaseTotals(purchase).balanceDue, 0);

  const updatePayment = (purchaseId: string, patch: Partial<PaymentDraft>) => {
    setPayments((current) => ({ ...current, [purchaseId]: { ...(current[purchaseId] || blankPayment()), ...patch } }));
  };

  const recordPayment = async (purchase: Purchase) => {
    const draft = payments[purchase.id] || blankPayment();
    const amount = number(draft.amount);
    const totals = purchaseTotals(purchase);
    if (!amount || amount > totals.balanceDue) return onNotify("Enter an amount no greater than the balance due.");
    const updated: Purchase = {
      ...purchase,
      payments: [...purchase.payments, {
        id: `payment-${crypto.randomUUID?.() || Date.now()}`,
        amount,
        method: draft.method,
        reference: draft.reference.trim(),
        notes: draft.notes.trim(),
        paidAt: new Date().toISOString(),
      }],
    };
    const next = purchases.map((item) => item.id === purchase.id ? updated : item);
    setSavingId(purchase.id);
    const saveError = await saveStoreSetting("purchaseEntries", JSON.stringify(next));
    try { browserLocalStorage.setItem(purchaseStorageKey, JSON.stringify(next)); } catch { /* shared storage remains authoritative */ }
    setPurchases(next);
    setPayments((current) => ({ ...current, [purchase.id]: blankPayment() }));
    setExpandedId((current) => current === purchase.id ? null : current);
    setSavingId(null);
    window.dispatchEvent(new Event("fanzzy-purchase-entries-updated"));
    onNotify(saveError ? "Payment saved locally; shared storage needs attention" : "Supplier payment recorded");
  };

  return <section className="panel module-workspace accounts-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">ACCOUNTS</p><h2>Purchase accounts</h2><p>Record supplier payments and reconcile balances separately from inventory receiving.</p></div><div className="module-summary supplier-bills-total"><span><i className="status-light" />{accountPurchases.length} invoices</span><strong>{money(outstanding)} due</strong></div></div>
    <div className="accounts-filters"><label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Purchase ID, supplier or invoice" /></label><label>Payment status<select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="">All statuses</option><option>Unpaid</option><option>Partial</option><option>Paid</option></select></label></div>
    {loading && <div className="supplier-bill-empty">Loading purchase accounts…</div>}
    {!loading && error && <div className="supplier-bill-empty">{error}</div>}
    {!loading && !error && !accountPurchases.length && <div className="supplier-bill-empty">No purchase invoices match these filters.</div>}
    <div className="accounts-purchase-list">{accountPurchases.map((purchase) => { const totals = purchaseTotals(purchase); const draft = payments[purchase.id] || blankPayment(); const expanded = expandedId === purchase.id; return <div className="accounts-bill-record" key={purchase.id}>
      <article className="accounts-bill-row"><div><strong>{purchase.supplierInvoiceNumber}</strong><small>{purchase.id}</small></div><div><span>{purchase.supplierName}</span><small>{purchase.purchaseDate}</small></div><div><span>Invoice total</span><strong>{money(totals.grandTotal)}</strong></div><div><span>Balance due</span><strong>{money(totals.balanceDue)}</strong></div><span className={`status-pill ${totals.paymentStatus.toLowerCase()}`}>{totals.paymentStatus}</span><button className="module-secondary" type="button" onClick={() => setExpandedId(purchase.id)} aria-haspopup="dialog">View</button></article>
      {expanded && typeof document !== "undefined" && createPortal(<div className="accounts-detail-backdrop" onClick={() => setExpandedId(null)}>
        <article className="accounts-purchase-card accounts-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="accounts-detail-title" onClick={(event) => event.stopPropagation()}>
        <header><div><p className="eyebrow">BILL DETAILS</p><h3 id="accounts-detail-title">{purchase.supplierInvoiceNumber}</h3><span>{purchase.supplierName} · {purchase.id} · {purchase.purchaseDate}</span></div><div className="accounts-detail-actions"><span className={`status-pill ${totals.paymentStatus.toLowerCase()}`}>{totals.paymentStatus}</span><button ref={closeButtonRef} className="module-secondary" type="button" onClick={() => setExpandedId(null)} aria-label="Close invoice details">Close</button></div></header>
        <div className="purchase-payment-summary"><div><span>Invoice total</span><strong>{money(totals.grandTotal)}</strong></div><div><span>Amount paid</span><strong>{money(totals.amountPaid)}</strong></div><div><span>Balance due</span><strong>{money(totals.balanceDue)}</strong></div></div>
        {totals.balanceDue > 0 ? <div className="accounts-payment-form"><label>Payment amount<input type="number" min="0.01" max={totals.balanceDue} step="0.01" value={draft.amount} onChange={(event) => updatePayment(purchase.id, { amount: event.target.value })} /></label><label>Method<select value={draft.method} onChange={(event) => updatePayment(purchase.id, { method: event.target.value as PurchasePaymentMethod })}>{["Cash", "UPI", "Bank Transfer", "Card", "Other"].map((method) => <option key={method}>{method}</option>)}</select></label><label>Reference<input value={draft.reference} onChange={(event) => updatePayment(purchase.id, { reference: event.target.value })} placeholder="Transaction or cheque reference" /></label><label>Payment notes<input value={draft.notes} onChange={(event) => updatePayment(purchase.id, { notes: event.target.value })} /></label><button className="module-primary" type="button" disabled={savingId === purchase.id} onClick={() => void recordPayment(purchase)}>{savingId === purchase.id ? "Recording…" : "Record payment"}</button></div> : <p className="accounts-paid-message">This supplier invoice is fully paid.</p>}
        {purchase.payments.length > 0 && <div className="accounts-payment-history"><strong>Payment history</strong><ul>{purchase.payments.map((payment) => <li key={payment.id}>
          <div className="accounts-payment-history-head"><span>{payment.paidAt.slice(0, 10)}</span><b>{money(payment.amount)}</b></div>
          <dl><div><dt>Method</dt><dd>{payment.method}</dd></div><div><dt>Reference</dt><dd>{payment.reference || "—"}</dd></div><div><dt>Notes</dt><dd>{payment.notes || "—"}</dd></div></dl>
        </li>)}</ul></div>}
        </article>
      </div>, document.querySelector(".admin-redesign") || document.body)}
    </div>; })}</div>
  </section>;
}
