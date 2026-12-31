"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Printer, X } from "lucide-react";
import styles from "./pos-sale-complete.module.css";

export default function PosSaleCompleteDialog({ order, onPrint, onClose }: {
  order: { id: string; total: string };
  onPrint: () => Promise<boolean>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const printingRef = useRef(false);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog?.showModal();
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const printBill = async () => {
    if (printingRef.current) return;
    printingRef.current = true;
    setPrinting(true);
    setPrintError("");
    try {
      if (!await onPrint()) setPrintError("The print dialog could not open. Try Print bill again.");
    } catch {
      setPrintError("The print dialog could not open. Try Print bill again.");
    } finally {
      printingRef.current = false;
      setPrinting(false);
    }
  };

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="pos-sale-complete-title" aria-describedby="pos-sale-complete-description" onCancel={(event) => { event.preventDefault(); if (!printingRef.current) onClose(); }}>
      <button type="button" className={styles.close} aria-label="Close sale confirmation" onClick={onClose} disabled={printing}><X size={20} aria-hidden="true" /></button>
      <span className={styles.check}><Check size={28} aria-hidden="true" /></span>
      <p className={styles.eyebrow}>PURCHASE SUCCESSFUL</p>
      <h3 id="pos-sale-complete-title">Sale completed</h3>
      <p id="pos-sale-complete-description">The sale has been saved. Print the customer’s bill below.</p>
      <div className={styles.summary}><span>{order.id}</span><strong>{order.total}</strong></div>
      {printError && <p className={styles.error} role="alert">{printError} Your sale is already saved.</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.print} onClick={() => void printBill()} disabled={printing} aria-busy={printing}><Printer size={18} aria-hidden="true" />{printing ? "Opening print options…" : "Print bill"}</button>
        <button type="button" className={styles.next} onClick={onClose} disabled={printing}>New sale</button>
      </div>
    </dialog>
  );
}
