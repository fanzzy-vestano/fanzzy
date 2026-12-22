import { browserLocalStorage } from "./browser-storage";
import { fetchStoreSetting, saveStoreSetting } from "./supabase/catalog";
import { loadPurchaseVendorProfiles } from "./purchase-vendors";

let pending: Promise<{ value: string | null; error: Error | null }> | null = null;

export function fetchPurchaseVendorProfiles() {
  if (pending) return pending;
  pending = (async () => {
    try {
      const result = await loadPurchaseVendorProfiles({
        read: async (key) => {
          const result = await fetchStoreSetting(key);
          if (key === "suppliers" && !result.error && result.value === null) {
            return { ...result, value: browserLocalStorage.getItem("fanzzy-suppliers") };
          }
          return result;
        },
        write: saveStoreSetting,
      });
      const value = JSON.stringify(result.vendors);
      try { browserLocalStorage.setItem("fanzzy-suppliers", value); } catch { /* Shared storage remains authoritative. */ }
      if (result.changed) window.dispatchEvent(new Event("fanzzy-suppliers-updated"));
      return { value, error: null };
    } catch (caught) {
      return { value: null, error: caught instanceof Error ? caught : new Error("Could not load vendor profiles.") };
    } finally {
      pending = null;
    }
  })();
  return pending;
}
