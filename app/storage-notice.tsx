"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { STORAGE_PERSISTENCE_EVENT, type StoragePersistenceEventDetail } from "../lib/storage-persistence-event";

export default function StorageNotice() {
  const [unavailable, setUnavailable] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = (event: Event) => setUnavailable(!(event as CustomEvent<StoragePersistenceEventDetail>).detail.persistent);
    window.addEventListener(STORAGE_PERSISTENCE_EVENT, update);
    return () => window.removeEventListener(STORAGE_PERSISTENCE_EVENT, update);
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!unavailable || !noticeRef.current) {
      root.style.removeProperty("--storage-notice-height");
      return;
    }
    const headers = Array.from(document.querySelectorAll<HTMLElement>(".site-header"));
    const originalHeaderOffsets = headers.map((header) => ({
      header,
      value: header.style.getPropertyValue("top"),
      priority: header.style.getPropertyPriority("top"),
    }));
    const updateOffset = () => {
      const offset = `${Math.ceil(noticeRef.current?.getBoundingClientRect().height ?? 0)}px`;
      root.style.setProperty("--storage-notice-height", offset);
      headers.forEach((header) => header.style.setProperty("top", offset));
    };
    updateOffset();
    const observer = new ResizeObserver(updateOffset);
    observer.observe(noticeRef.current);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--storage-notice-height");
      originalHeaderOffsets.forEach(({ header, value, priority }) => {
        if (value) header.style.setProperty("top", value, priority);
        else header.style.removeProperty("top");
      });
    };
  }, [unavailable]);
  if (!unavailable) return null;
  return <div ref={noticeRef} role="status" style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 10000, padding: "10px 16px", background: "#4b1c2b", color: "white", fontSize: 14 }}>
    Your browser cannot save this visit. Keep this tab open to retain your login and cart. Completed orders remain saved online.
  </div>;
}
