export type PurchaseVendor = {
  id: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  billingAddress?: string;
  location?: string;
  status?: "Active" | "Inactive";
  isDefault?: boolean;
  createdAt?: string;
};

export const legacyMumbaiVendor: PurchaseVendor = { id: "legacy-mumbai", name: "Mumbai", status: "Active" };

export const purchaseVendorOptions = (vendors: PurchaseVendor[]): PurchaseVendor[] => {
  return vendors.filter((vendor) => vendor.name.trim() && vendor.status !== "Inactive");
};

export function selectDefaultPurchaseVendor<T extends PurchaseVendor>(vendors: T[], id: string): T[] {
  const selected = vendors.find((vendor) => vendor.id === id);
  if (!selected || selected.status === "Inactive") throw new Error("Choose an active vendor as the default.");
  return vendors.map((vendor) => ({ ...vendor, isDefault: vendor.id === id }));
}

type VendorSetting = "suppliers" | "purchaseVendorProfilesV1";
type VendorStorage = {
  read: (key: VendorSetting) => Promise<{ value: string | null; error: unknown }>;
  write: (key: VendorSetting, value: string) => Promise<unknown>;
};

export async function loadPurchaseVendorProfiles(storage: VendorStorage) {
  const [records, migration] = await Promise.all([storage.read("suppliers"), storage.read("purchaseVendorProfilesV1")]);
  if (records.error || migration.error) throw new Error("Could not load vendor profiles. Please try again.");
  const parsed: unknown = records.value ? JSON.parse(records.value) : [];
  if (!Array.isArray(parsed) || parsed.some((vendor) => !vendor || typeof vendor.id !== "string" || typeof vendor.name !== "string")) {
    throw new Error("Saved vendor profiles are invalid; no changes were made.");
  }
  let vendors = parsed as PurchaseVendor[];
  let changed = false;
  if (migration.value !== "2") {
    const hasMumbai = vendors.some((vendor) => vendor.id === legacyMumbaiVendor.id || /^(mumbai|mumbai bill)$/i.test(vendor.name.trim()));
    if (!hasMumbai) {
      vendors = [...vendors, { ...legacyMumbaiVendor, createdAt: new Date().toISOString() }];
      changed = true;
    }
    if (!vendors.some((vendor) => vendor.name.trim().toLowerCase() === "thrissur bill")) {
      vendors = [...vendors, { id: "legacy-thrissur", name: "Thrissur bill", status: "Active", isDefault: !vendors.some((vendor) => vendor.isDefault), createdAt: new Date().toISOString() }];
      changed = true;
    }
    // Also persist profiles recovered from the local cache before completing repair.
    const saveError = await storage.write("suppliers", JSON.stringify(vendors));
    if (saveError) throw new Error("Could not save the existing vendor profiles. Please try again.");
    const error = await storage.write("purchaseVendorProfilesV1", "2");
    if (error) throw new Error("Could not finish updating vendor profiles. Please try again.");
  }
  return { vendors, changed };
}
