import assert from "node:assert/strict";
import test from "node:test";
import { loadPurchaseVendorProfiles, purchaseVendorOptions, selectDefaultPurchaseVendor } from "../lib/purchase-vendors.ts";

test("Purchase Entry offers saved profiles without inventing missing vendors", () => {
  const saved = [{ id: "thrissur", name: "Thrissur bill", isDefault: true }];
  const options = purchaseVendorOptions(saved);
  assert.deepEqual(options.map((vendor) => vendor.name), ["Thrissur bill"]);
  assert.equal(options[0].isDefault, true);
  assert.deepEqual(purchaseVendorOptions([]), []);
  assert.equal(saved.length, 1);
});

const storedRegistry = (vendors, marker = null) => {
  const values = new Map([["suppliers", JSON.stringify(vendors)], ["purchaseVendorProfilesV1", marker]]);
  const writes = [];
  return {
    values, writes,
    read: async (key) => ({ value: values.get(key) ?? null, error: null }),
    write: async (key, value) => { writes.push(key); values.set(key, value); return null; },
  };
};

test("changing the default selects one vendor and persists after reload", async () => {
  const original = [{ id: "thrissur", name: "Thrissur bill", isDefault: true }, { id: "mumbai", name: "Mumbai", phone: "1234567890" }];
  const selected = selectDefaultPurchaseVendor(original, "mumbai");
  assert.deepEqual(selected.filter((vendor) => vendor.isDefault).map((vendor) => vendor.id), ["mumbai"]);
  assert.equal(selected[1].phone, original[1].phone);
  assert.equal(original[0].isDefault, true);
  const reloaded = await loadPurchaseVendorProfiles(storedRegistry(selected, "2"));
  assert.equal(purchaseVendorOptions(reloaded.vendors).find((vendor) => vendor.isDefault)?.id, "mumbai");
});

test("missing and inactive vendors cannot become the default", () => {
  const vendors = [{ id: "inactive", name: "Inactive vendor", status: "Inactive" }];
  assert.throws(() => selectDefaultPurchaseVendor(vendors, "inactive"), /active vendor/);
  assert.throws(() => selectDefaultPurchaseVendor(vendors, "missing"), /active vendor/);
});

test("legacy Mumbai is saved before migration completes and survives reload", async () => {
  const storage = storedRegistry([{ id: "thrissur", name: "Thrissur bill", isDefault: true }]);
  const migrated = await loadPurchaseVendorProfiles(storage);
  assert.deepEqual(storage.writes, ["suppliers", "purchaseVendorProfilesV1"]);
  assert.deepEqual(migrated.vendors.map((vendor) => vendor.name), ["Thrissur bill", "Mumbai"]);
  assert.equal(migrated.vendors[1].id, "legacy-mumbai");
  assert.deepEqual(JSON.parse(storage.values.get("suppliers")), migrated.vendors);
  const reloaded = await loadPurchaseVendorProfiles(storage);
  assert.deepEqual(reloaded.vendors, migrated.vendors);
  assert.equal(reloaded.changed, false);
  assert.equal(storage.writes.length, 2);
});

test("renamed and deleted vendors stay renamed or deleted after reload", async () => {
  const storage = storedRegistry([]);
  await loadPurchaseVendorProfiles(storage);
  const renamed = [{ id: "legacy-mumbai", name: "Mumbai Warehouse", phone: "1234567890" }];
  storage.values.set("suppliers", JSON.stringify(renamed));
  assert.deepEqual((await loadPurchaseVendorProfiles(storage)).vendors, renamed);
  storage.values.set("suppliers", "[]");
  assert.deepEqual((await loadPurchaseVendorProfiles(storage)).vendors, []);
  assert.deepEqual(purchaseVendorOptions((await loadPurchaseVendorProfiles(storage)).vendors), []);
  assert.equal(storage.writes.length, 2);
});

test("migration preserves saved and inactive Mumbai profiles without duplicates", async () => {
  for (const name of ["Mumbai", " Mumbai bill ", "MUMBAI"]) {
    const vendors = [{ id: "real-mumbai", name, phone: "1234567890", status: "Inactive" }, { id: "thrissur", name: "Thrissur bill", isDefault: true }];
    const storage = storedRegistry(vendors);
    assert.deepEqual((await loadPurchaseVendorProfiles(storage)).vendors, vendors);
    assert.deepEqual(storage.writes, ["suppliers", "purchaseVendorProfilesV1"]);
  }
});

test("failed reads or invalid data never overwrite the vendor list", async () => {
  const storage = storedRegistry([]);
  await assert.rejects(loadPurchaseVendorProfiles({ ...storage, read: async () => ({ value: null, error: new Error("offline") }) }), /Could not load/);
  storage.values.set("suppliers", JSON.stringify([{ name: "Missing ID" }]));
  await assert.rejects(loadPurchaseVendorProfiles(storage), /invalid/);
  assert.equal(storage.writes.length, 0);
});

test("failed saves do not mark migration complete and can be retried", async () => {
  const storage = storedRegistry([]);
  await assert.rejects(loadPurchaseVendorProfiles({ ...storage, write: async () => new Error("save failed") }), /Could not save/);
  assert.equal(storage.values.get("purchaseVendorProfilesV1"), null);
  assert.equal((await loadPurchaseVendorProfiles(storage)).vendors.length, 2);
});

test("new vendor bills remain saved and selectable after reload", async () => {
  const vendor = { id: "new-vendor", name: "Delhi bill", phone: "1234567890", location: "Delhi", status: "Active" };
  const storage = storedRegistry([vendor], "2");
  const reloaded = await loadPurchaseVendorProfiles(storage);
  assert.deepEqual(reloaded.vendors, [vendor]);
  assert.deepEqual(purchaseVendorOptions(reloaded.vendors), [vendor]);
  assert.equal(storage.writes.length, 0);
});

test("saved Mumbai profiles keep their details and are not duplicated", () => {
  for (const name of ["Mumbai", " Mumbai bill ", "MUMBAI"]) {
    const vendor = { id: "saved-mumbai", name, phone: "1234567890", location: "Maharashtra" };
    assert.deepEqual(purchaseVendorOptions([vendor]), [vendor]);
  }
});

test("inactive Mumbai profiles are not replaced with an active fallback", () => {
  assert.deepEqual(purchaseVendorOptions([{ id: "mumbai", name: "Mumbai", status: "Inactive" }]), []);
  assert.deepEqual(purchaseVendorOptions([{ id: "mumbai", name: "Mumbai bill", status: "Inactive" }]), []);
});
