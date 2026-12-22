"use client";

import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { uploadStoreImage } from "../../lib/supabase/catalog";
import { adminApiFetch } from "../../lib/site-api-client";
import { isValidPhoneNumber, sanitizePhoneInput } from "../../lib/indian-mobile-number";

type Vendor = {
  id: string;
  business_name: string;
  owner_name: string;
  login_email: string;
  phone?: string;
  whatsapp?: string;
  logo_url?: string | null;
  cover_url?: string | null;
  description?: string;
  address?: string;
  city?: string;
  state?: string;
  pin_code?: string;
  gst_number?: string;
  pan_number?: string;
  status: string;
  store_visibility: string;
  featured: boolean;
  slug: string;
  commission_rate: number;
  commission_mode?: "percentage" | "fixed";
  commission_fixed?: number;
  automatic_approval: boolean;
};

type VendorProduct = {
  sku: string;
  name: string;
  category?: string;
  stock?: number;
  price?: number;
  status?: string;
  vendor_status?: string;
  vendor_rejection_reason?: string | null;
};

type VendorOrder = {
  id: string;
  sub_order_number: string;
  main_order_id: string;
  order_date: string;
  status: string;
  payment_status: string;
  vendor_net_amount: number;
  gross_product_amount?: number;
  commission_amount?: number;
  payout_status?: string;
};

type CommissionRule = {
  id: string;
  scope_type: "global" | "vendor" | "category" | "product";
  scope_id?: string | null;
  mode: "percentage" | "fixed";
  rate: number;
  fixed_amount: number;
  active: boolean;
};

type VendorPayout = {
  id: string;
  vendor_id: string;
  payout_number: string;
  status: string;
  amount: number;
  payment_method?: string;
  transaction_reference?: string | null;
  payout_date?: string | null;
};

type VendorReport = {
  rows: Array<{ vendorId: string; vendorName: string; status: string; orderCount: number; deliveredOrders: number; grossSales: number; commission: number; vendorEarnings: number; paidOut: number; productCount: number; publishedProducts: number; lowStockProducts: number }>;
  totals: { vendors: number; orders: number; grossSales: number; commission: number; vendorEarnings: number; paidOut: number; products: number; publishedProducts: number };
};

const empty = {
  businessName: "", ownerName: "", loginEmail: "", initialPassword: "", confirmPassword: "", phone: "", whatsappNumber: "", logoUrl: "", coverUrl: "", description: "", address: "", city: "", state: "", pinCode: "", gstNumber: "", panNumber: "", accountHolderName: "", accountNumber: "", bankName: "", branchName: "", ifscCode: "", upiId: "", commissionPercentage: "0", status: "Active", storeVisibility: "Visible", featured: false, automaticApproval: false,
};

const vendorTabs = ["All Vendors", "Create Vendor", "Vendor Products", "Vendor Orders", "Commissions", "Payouts", "Vendor Reports", "Vendor Settings"];
const supplierTabLabel = (tab: string) => tab.replace("Vendors", "Suppliers").replace("Vendor", "Supplier");
const money = (value: unknown) => `₹${(Number(value) || 0).toLocaleString("en-IN")}`;
const sanitizeSupplierPhone = (value: string) => {
  let digits = 0;
  return sanitizePhoneInput(value).split("").filter((character) => {
    if (!/\d/.test(character)) return true;
    digits += 1;
    return digits <= 15;
  }).join("");
};

export default function AdminVendorsWorkspace({ onNotify }: { onNotify: (message: string) => void }) {
  const readOnlyPreview = process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" && process.env.NEXT_PUBLIC_FANZZY_DATA_MODE === "live-read-only";
  const [tab, setTab] = useState("All Vendors");
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [form, setForm] = useState(empty);
  const [editingVendorId, setEditingVendorId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Vendor | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof typeof empty, string>>>({});
  const [detailError, setDetailError] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [vendorProducts, setVendorProducts] = useState<VendorProduct[]>([]);
  const [vendorOrders, setVendorOrders] = useState<VendorOrder[]>([]);
  const [commissionRules, setCommissionRules] = useState<CommissionRule[]>([]);
  const [commissionLoading, setCommissionLoading] = useState(false);
  const [commissionForm, setCommissionForm] = useState({ id: "", scopeType: "global", scopeId: "", mode: "percentage", rate: "0", fixedAmount: "0", active: true });
  const [payouts, setPayouts] = useState<VendorPayout[]>([]);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [payoutVendorId, setPayoutVendorId] = useState("");
  const [payoutOrderIds, setPayoutOrderIds] = useState<string[]>([]);
  const [payoutForm, setPayoutForm] = useState({ paymentMethod: "Bank transfer", transactionReference: "" });
  const [report, setReport] = useState<VendorReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [settingsVendorId, setSettingsVendorId] = useState("");
  const [settingsDraft, setSettingsDraft] = useState({ status: "Active", storeVisibility: "Hidden", commissionMode: "percentage", commissionPercentage: "0", commissionFixed: "0", automaticApproval: false, featured: false });
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState("");
  const [coverPreview, setCoverPreview] = useState("");
  const vendorFormRef = useRef<HTMLFormElement>(null);

  const load = async (): Promise<Vendor[]> => {
    try {
      const response = await adminApiFetch("/admin/vendors", { cache: "no-store" });
      const body = await response.json() as { vendors?: Vendor[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load vendors");
      const nextVendors = body.vendors || [];
      setVendors(nextVendors);
      return nextVendors;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load vendors");
      return [];
    }
  };

  const loadCommissions = async () => {
    setCommissionLoading(true);
    try {
      const response = await adminApiFetch("/admin/vendor-commissions", { cache: "no-store" });
      const body = await response.json() as { rules?: CommissionRule[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load commission rules");
      setCommissionRules(body.rules || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load commission rules");
    } finally {
      setCommissionLoading(false);
    }
  };

  const loadPayouts = async () => {
    setPayoutLoading(true);
    try {
      const response = await adminApiFetch("/admin/vendor-payouts", { cache: "no-store" });
      const body = await response.json() as { payouts?: VendorPayout[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load payouts");
      setPayouts(body.payouts || []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load payouts");
    } finally {
      setPayoutLoading(false);
    }
  };

  const loadReport = async () => {
    setReportLoading(true);
    try {
      const response = await adminApiFetch("/admin/vendor-reports", { cache: "no-store" });
      const body = await response.json() as VendorReport & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load vendor report");
      setReport(body);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load vendor report");
    } finally {
      setReportLoading(false);
    }
  };

  // load() updates state only after the external API response resolves.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Async initial fetch, with no synchronous state update in load().
  useEffect(() => { void load(); }, []);

  const focusVendorField = (field: "businessName" | "ownerName" | "loginEmail" | "initialPassword" | "confirmPassword" | "phone" | "whatsappNumber") => {
    window.requestAnimationFrame(() => {
      const control = vendorFormRef.current?.querySelector<HTMLElement>(`[data-vendor-field="${field}"]`);
      if (!control) return;
      control.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      control.focus({ preventScroll: true });
    });
  };
  const openCreateVendor = () => {
    setEditingVendorId(null);
    setForm(empty);
    setLogoFile(null);
    setCoverFile(null);
    setLogoPreview("");
    setCoverPreview("");
    setError("");
    setFieldErrors({});
    setTab("Create Vendor");
  };
  const cancelVendorForm = () => {
    if (isCreating) return;
    setEditingVendorId(null);
    setForm(empty);
    setLogoFile(null);
    setCoverFile(null);
    setLogoPreview("");
    setCoverPreview("");
    setError("");
    setFieldErrors({});
    setTab("All Vendors");
  };
  const openEditVendor = (vendor: Vendor) => {
    setEditingVendorId(vendor.id);
    setForm({
      ...empty,
      businessName: vendor.business_name || "",
      ownerName: vendor.owner_name || "",
      loginEmail: vendor.login_email || "",
      phone: vendor.phone || "",
      whatsappNumber: vendor.whatsapp || "",
      logoUrl: vendor.logo_url || "",
      coverUrl: vendor.cover_url || "",
      description: vendor.description || "",
      status: vendor.status || "Active",
      storeVisibility: vendor.store_visibility || "Visible",
      commissionPercentage: String(vendor.commission_rate || 0),
      featured: Boolean(vendor.featured),
      automaticApproval: Boolean(vendor.automatic_approval),
    });
    setLogoFile(null);
    setCoverFile(null);
    setLogoPreview(vendor.logo_url || "");
    setCoverPreview(vendor.cover_url || "");
    setError("");
    setFieldErrors({});
    setTab("Create Vendor");
  };

  const loadDetails = async (vendor: Vendor, nextTab: string) => {
    if (nextTab !== "Vendor Products" && nextTab !== "Vendor Orders") return;
    setSelected(vendor);
    setDetailError("");
    setDetailLoading(true);
    try {
      const endpoint = nextTab === "Vendor Products" ? "products" : "orders";
      const response = await adminApiFetch(`/admin/vendors/${encodeURIComponent(vendor.id)}/${endpoint}`, { cache: "no-store" });
      const body = await response.json() as { products?: VendorProduct[]; orders?: VendorOrder[]; error?: string };
      if (!response.ok) throw new Error(body.error || `Could not load vendor ${endpoint}`);
      if (nextTab === "Vendor Products") setVendorProducts(body.products || []);
      else setVendorOrders(body.orders || []);
    } catch (caught) {
      setDetailError(caught instanceof Error ? caught.message : "Could not load vendor data");
    } finally {
      setDetailLoading(false);
    }
  };

  const chooseTab = (nextTab: string) => {
    setTab(nextTab);
    setManageOpen(false);
    setError("");
    if (nextTab === "Vendor Products" || nextTab === "Vendor Orders") {
      const vendor = selected || vendors[0];
      if (vendor) void loadDetails(vendor, nextTab);
    }
    if (nextTab === "Commissions") void loadCommissions();
    if (nextTab === "Payouts") {
      void loadPayouts();
      const vendor = selected || vendors[0];
      if (vendor) {
        setPayoutVendorId(vendor.id);
        void loadDetails(vendor, "Vendor Orders");
      }
    }
    if (nextTab === "Vendor Reports") void loadReport();
    if (nextTab === "Vendor Settings") {
      const vendor = selected || vendors[0];
      if (vendor) {
        setSelected(vendor);
        setSettingsVendorId(vendor.id);
        setSettingsDraft({ status: vendor.status, storeVisibility: vendor.store_visibility, commissionMode: vendor.commission_mode || "percentage", commissionPercentage: String(vendor.commission_rate || 0), commissionFixed: String(vendor.commission_fixed || 0), automaticApproval: Boolean(vendor.automatic_approval), featured: Boolean(vendor.featured) });
      }
    }
  };

  const selectVendor = (vendor: Vendor, nextTab: string) => {
    setTab(nextTab);
    setManageOpen(false);
    void loadDetails(vendor, nextTab);
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isCreating) return;
    setError("");
    setFieldErrors({});
    const wasEditing = Boolean(editingVendorId);
    if (!form.businessName.trim()) { setError("Supplier / business name is required."); setFieldErrors({ businessName: "Supplier / business name is required." }); focusVendorField("businessName"); return; }
    if (!form.ownerName.trim()) { setError("Owner name is required."); setFieldErrors({ ownerName: "Owner name is required." }); focusVendorField("ownerName"); return; }
    if (!form.loginEmail.trim()) { setError("Login email is required."); setFieldErrors({ loginEmail: "Login email is required." }); focusVendorField("loginEmail"); return; }
    if (!/^\S+@\S+\.\S+$/.test(form.loginEmail.trim())) { setError("Enter a valid login email."); setFieldErrors({ loginEmail: "Enter a valid login email." }); focusVendorField("loginEmail"); return; }
    if (!editingVendorId && !form.initialPassword) { setError("Initial password is required."); setFieldErrors({ initialPassword: "Initial password is required." }); focusVendorField("initialPassword"); return; }
    if (!editingVendorId && !form.confirmPassword) { setError("Confirm password is required."); setFieldErrors({ confirmPassword: "Confirm password is required." }); focusVendorField("confirmPassword"); return; }
    if (!editingVendorId && form.initialPassword !== form.confirmPassword) { setError("Passwords do not match."); setFieldErrors({ confirmPassword: "Passwords do not match." }); focusVendorField("confirmPassword"); return; }
    if (form.phone && !isValidPhoneNumber(form.phone)) {
      const message = "Enter a valid supplier phone number with 7 to 15 digits.";
      setError(message);
      setFieldErrors({ phone: message });
      focusVendorField("phone");
      return;
    }
    if (form.whatsappNumber && !isValidPhoneNumber(form.whatsappNumber)) {
      const message = "Enter a valid supplier WhatsApp number with 7 to 15 digits.";
      setError(message);
      setFieldErrors({ whatsappNumber: message });
      focusVendorField("whatsappNumber");
      return;
    }
    setIsCreating(true);
    try {
      let logoUrl = form.logoUrl;
      let coverUrl = form.coverUrl;
      if (logoFile) {
        const upload = await uploadStoreImage(logoFile, "vendors");
        if (upload.error || !upload.url) return setError("Could not upload the vendor logo. Please try again.");
        logoUrl = upload.url;
      }
      if (coverFile) {
        const upload = await uploadStoreImage(coverFile, "vendors");
        if (upload.error || !upload.url) return setError("Could not upload the vendor cover image. Please try again.");
        coverUrl = upload.url;
      }
      const response = await adminApiFetch(editingVendorId ? `/admin/vendors/${encodeURIComponent(editingVendorId)}` : "/admin/vendors", { method: editingVendorId ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...form, logoUrl, coverUrl, commissionPercentage: Number(form.commissionPercentage) }) });
      const body = await response.json().catch(() => ({})) as { vendor?: Vendor; error?: string };
      if (!response.ok) {
        const message = body.error || `Could not ${editingVendorId ? "update" : "create"} supplier (${response.status}).`;
        setError(message);
        if (/business name, owner name, and a valid login email/i.test(message)) {
          const nextErrors: Partial<Record<keyof typeof empty, string>> = {};
          if (!form.businessName.trim()) nextErrors.businessName = "Supplier / business name is required.";
          if (!form.ownerName.trim()) nextErrors.ownerName = "Owner name is required.";
          if (!/^\S+@\S+\.\S+$/.test(form.loginEmail.trim())) nextErrors.loginEmail = "Enter a valid login email.";
          const firstField = Object.keys(nextErrors)[0] as "businessName" | "ownerName" | "loginEmail" | undefined;
          if (firstField) {
            setFieldErrors(nextErrors);
            focusVendorField(firstField);
            return;
          }
        }
        if (/supplier with this business name already exists/i.test(message)) {
          const duplicateMessage = "A supplier with this business name already exists.";
          setFieldErrors({ businessName: duplicateMessage });
          focusVendorField("businessName");
          return;
        }
        if (!editingVendorId && /password/i.test(message)) {
          setFieldErrors({ initialPassword: message });
          focusVendorField("initialPassword");
        }
        return;
      }
      const savedVendors = await load();
      const savedId = body.vendor?.id || editingVendorId;
      const savedEmail = String(body.vendor?.login_email || form.loginEmail).trim().toLowerCase();
      const persisted = savedVendors.some((vendor) => (savedId && vendor.id === savedId) || vendor.login_email.toLowerCase() === savedEmail);
      if (!persisted) {
        return setError(`Supplier was ${editingVendorId ? "updated" : "created"} but could not be reloaded. Keep this page open and retry the list.`);
      }
      setForm(empty);
      setLogoFile(null);
      setCoverFile(null);
      setLogoPreview("");
      setCoverPreview("");
      setEditingVendorId(null);
      setTab("All Vendors");
      onNotify(wasEditing ? "Supplier updated" : "Supplier created");
    } catch {
      setError("Could not reach the vendor service. Make sure the local server is running and try again.");
    } finally {
      setIsCreating(false);
    }
  };

  const chooseImage = async (kind: "logo" | "cover", event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Please choose an image file.");
    const preview = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not preview image"));
      reader.readAsDataURL(file);
    }).catch(() => "");
    if (kind === "logo") {
      setLogoFile(file);
      setLogoPreview(preview);
    } else {
      setCoverFile(file);
      setCoverPreview(preview);
    }
  };

  const update = async (id: string, body: Record<string, unknown>, message: string) => {
    const response = await adminApiFetch(`/admin/vendors/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json() as { error?: string };
    if (!response.ok) return setError(result.error || "Could not update vendor");
    onNotify(message);
    void load();
  };

  const remove = async (vendor: Vendor) => {
    if (!window.confirm(`Delete ${vendor.business_name}? Products will remain in the catalog and order history will be preserved without this vendor link.`)) return;
    setError("");
    try {
      const response = await adminApiFetch(`/admin/vendors/${encodeURIComponent(vendor.id)}`, { method: "DELETE" });
      const body = await response.json() as { deleted?: { businessName?: string }; error?: string };
      if (!response.ok) return setError(body.error || "Could not delete vendor");
      if (selected?.id === vendor.id) setSelected(null);
      setManageOpen(false);
      onNotify(`${body.deleted?.businessName || vendor.business_name} deleted`);
      void load();
    } catch {
      setError("Could not reach the vendor service. Make sure the local server is running and try again.");
    }
  };

  const reviewProduct = async (product: VendorProduct, decision: "Approved" | "Rejected" | "Inactive") => {
    if (!selected) return;
    const reason = decision === "Rejected" ? (window.prompt("Reason for rejection") || "").trim() : undefined;
    if (decision === "Rejected" && !reason) return;
    const response = await adminApiFetch(`/admin/vendors/${encodeURIComponent(selected.id)}/products/${encodeURIComponent(product.sku)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, reason }) });
    const body = await response.json() as { error?: string };
    if (!response.ok) return setDetailError(body.error || "Could not review product");
    onNotify(`Product ${decision.toLowerCase()}`);
    void loadDetails(selected, "Vendor Products");
  };

  const saveCommission = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      const response = await adminApiFetch("/admin/vendor-commissions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(commissionForm) });
      const body = await response.json() as { rule?: CommissionRule; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not save commission rule");
      setCommissionForm({ id: "", scopeType: "global", scopeId: "", mode: "percentage", rate: "0", fixedAmount: "0", active: true });
      onNotify("Commission rule saved");
      void loadCommissions();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save commission rule");
    }
  };

  const deleteCommission = async (id: string) => {
    if (!window.confirm("Delete this commission rule?")) return;
    const response = await adminApiFetch(`/admin/vendor-commissions?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const body = await response.json() as { error?: string };
    if (!response.ok) return setError(body.error || "Could not delete commission rule");
    onNotify("Commission rule deleted");
    void loadCommissions();
  };

  const chooseSettingsVendor = (vendorId: string) => {
    const vendor = vendors.find((item) => item.id === vendorId);
    if (!vendor) return;
    setSelected(vendor);
    setSettingsVendorId(vendor.id);
    setSettingsDraft({ status: vendor.status, storeVisibility: vendor.store_visibility, commissionMode: vendor.commission_mode || "percentage", commissionPercentage: String(vendor.commission_rate || 0), commissionFixed: String(vendor.commission_fixed || 0), automaticApproval: Boolean(vendor.automatic_approval), featured: Boolean(vendor.featured) });
  };

  const saveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!settingsVendorId) return setError("Choose a vendor first.");
    const response = await adminApiFetch(`/admin/vendors/${encodeURIComponent(settingsVendorId)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(settingsDraft) });
    const body = await response.json() as { vendor?: Vendor; error?: string };
    if (!response.ok) return setError(body.error || "Could not save vendor settings");
    setSelected(body.vendor || selected);
    onNotify("Vendor settings saved");
    void load();
  };

  const choosePayoutVendor = (vendorId: string) => {
    const vendor = vendors.find((item) => item.id === vendorId);
    setPayoutVendorId(vendorId);
    setPayoutOrderIds([]);
    if (vendor) {
      setSelected(vendor);
      void loadDetails(vendor, "Vendor Orders");
    }
  };

  const createPayout = async () => {
    if (!payoutVendorId) return setError("Choose a supplier for the payout.");
    if (!payoutOrderIds.length) return setError("Select at least one delivered order.");
    const response = await adminApiFetch("/admin/vendor-payouts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vendorId: payoutVendorId, orderIds: payoutOrderIds, paymentMethod: payoutForm.paymentMethod, transactionReference: payoutForm.transactionReference, status: "Approved" }) });
    const body = await response.json() as { error?: string };
    if (!response.ok) return setError(body.error || "Could not create payout");
    setPayoutOrderIds([]);
    setPayoutForm({ paymentMethod: "Bank transfer", transactionReference: "" });
    onNotify("Supplier payout created");
    void loadPayouts();
    if (selected) void loadDetails(selected, "Vendor Orders");
  };

  const field = (key: keyof typeof form, label: string, type = "text", className = "") => {
    const passwordField = type === "password";
    const visible = key === "initialPassword" ? showInitialPassword : showConfirmPassword;
    const setVisible = key === "initialPassword" ? setShowInitialPassword : setShowConfirmPassword;
    const isPhoneField = key === "phone" || key === "whatsappNumber";
    const phoneValue = String(form[key]);
    const invalidPhone = isPhoneField && phoneValue.length > 0 && !isValidPhoneNumber(phoneValue);
    const fieldError = fieldErrors[key];
    const hasFieldError = Boolean(fieldError || invalidPhone);
    const errorId = `vendor-${String(key)}-error`;
    const readOnlyField = editingVendorId && key === "loginEmail";
    const trackedField = ["businessName", "ownerName", "loginEmail", "initialPassword", "confirmPassword", "phone", "whatsappNumber"].includes(String(key));
    const input = <input data-vendor-field={trackedField ? key : undefined} readOnly={Boolean(readOnlyField)} type={passwordField && visible ? "text" : isPhoneField ? "tel" : type} inputMode={isPhoneField ? "tel" : undefined} autoComplete={isPhoneField ? "tel" : undefined} maxLength={isPhoneField ? 18 : undefined} aria-invalid={hasFieldError} aria-describedby={hasFieldError ? errorId : undefined} value={phoneValue} onChange={(event) => setForm({ ...form, [key]: type === "checkbox" ? event.target.checked : isPhoneField ? sanitizeSupplierPhone(event.target.value) : event.target.value })} />;
    return <label className={`${className}${hasFieldError ? " has-field-error" : ""}`}>{label}{passwordField ? <span className="vendor-password-control">{input}<button className="vendor-password-toggle" type="button" onClick={() => setVisible((current) => !current)} aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} title={visible ? "Hide password" : "Show password"}>{visible ? <EyeOff size={16} strokeWidth={1.8} /> : <Eye size={16} strokeWidth={1.8} />}</button></span> : input}{isPhoneField ? <small className={hasFieldError ? "vendor-field-error" : "field-help"} id={hasFieldError ? errorId : undefined} role={hasFieldError ? "alert" : undefined}>{fieldError || (invalidPhone ? "Enter 7 to 15 digits; country code and separators are allowed." : "Use 7 to 15 digits; country code and separators are allowed.")}</small> : fieldError ? <small className="vendor-field-error" id={errorId} role="alert">{fieldError}</small> : null}</label>;
  };
  const imageField = (kind: "logo" | "cover", label: string, className = "") => { const preview = kind === "logo" ? logoPreview : coverPreview; return <label className={`vendor-image-upload ${className}`}><span>{label}</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => void chooseImage(kind, event)} /><small>PNG, JPG, or WebP</small>{preview && <img src={preview} alt={`${label} preview`} />}</label>; };
  const vendorPicker = (label: string) => <label className="vendor-admin-selector">{label}<select value={selected?.id || ""} onChange={(event) => { const vendor = vendors.find((item) => item.id === event.target.value); if (vendor) void loadDetails(vendor, tab); }}><option value="">Choose a supplier</option>{vendors.map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.business_name}</option>)}</select></label>;

  return <section className="panel module-workspace vendors-workspace">
    <div className="module-workspace-head"><div><p className="eyebrow">MARKETPLACE</p><h2>Suppliers</h2><p>Manage supplier accounts, approvals, orders, commissions, payouts, and reports.</p></div><div className="module-actions"><button className="module-primary" disabled={readOnlyPreview} onClick={openCreateVendor}>+ Create supplier</button></div></div>
    <div className="vendor-admin-tabs">{vendorTabs.map((item) => <button className={tab === item ? "active" : ""} key={item} disabled={readOnlyPreview && item === "Create Vendor"} onClick={() => chooseTab(item)}>{supplierTabLabel(item)}</button>)}</div>
    {error && !Object.keys(fieldErrors).length && <p className="vendor-error" role="alert">{error}</p>}

    {tab === "Create Vendor" && <form ref={vendorFormRef} className="vendor-form-card admin-vendor-form" onSubmit={create}><div className="vendor-form-heading"><div><p className="eyebrow">{editingVendorId ? "EDIT SUPPLIER" : "NEW ACCOUNT"}</p><h3>{editingVendorId ? "Edit supplier" : "Create supplier"}</h3></div><p>Set up the supplier profile, login access, payout details, and storefront controls.</p></div><div className="vendor-form-section"><div className="vendor-form-section-heading"><h4>Account access</h4><p>These details are used by the supplier to sign in.</p></div><div className="vendor-form-grid vendor-form-grid-three">{field("businessName", "Supplier / business name *")} {field("ownerName", "Owner name *")} {field("loginEmail", "Login email *", "email")} {!editingVendorId && field("initialPassword", "Initial password *", "password")} {!editingVendorId && field("confirmPassword", "Confirm password *", "password")}</div></div><div className="vendor-form-section"><div className="vendor-form-section-heading"><h4>Contact & branding</h4><p>Phone and WhatsApp are optional contact details; upload storefront imagery when available.</p></div><div className="vendor-form-grid vendor-form-grid-three">{field("phone", "Phone number (optional)")} {field("whatsappNumber", "WhatsApp number (optional)")} {imageField("logo", "Logo image")} {imageField("cover", "Cover image", "vendor-form-wide")}</div></div><div className="vendor-form-section"><div className="vendor-form-section-heading"><h4>Business details</h4><p>Help customers and operations teams identify the business.</p></div><div className="vendor-form-grid vendor-form-grid-three"><label className="vendor-form-wide">Business address<textarea value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Street address, building, or landmark" /></label>{field("city", "City")} {field("state", "State")} {field("pinCode", "PIN code")}<label className="vendor-form-wide">Business description<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="A short description of this supplier" /></label></div></div><div className="vendor-form-section"><div className="vendor-form-section-heading"><h4>Tax & payouts</h4><p>Keep compliance and settlement information together.</p></div><div className="vendor-form-grid vendor-form-grid-three">{field("gstNumber", "GST number")} {field("panNumber", "PAN number")} {field("accountHolderName", "Bank account holder")} {field("accountNumber", "Bank account number")} {field("bankName", "Bank name")} {field("branchName", "Branch name")} {field("ifscCode", "IFSC code")} {field("upiId", "UPI ID")}</div></div><div className="vendor-form-section"><div className="vendor-form-section-heading"><h4>Store controls</h4><p>Choose how this supplier appears and how products are handled.</p></div><div className="vendor-form-grid vendor-form-grid-three"><label className="vendor-form-explainer"><span>Fanzzy commission percentage</span><input type="number" min="0" step="0.01" value={form.commissionPercentage} onChange={(event) => setForm({ ...form, commissionPercentage: event.target.value })} /><small>Fanzzy keeps this percentage from each supplier sale. The supplier receives the remaining amount after discounts. Example: ₹1,000 at 10% = ₹100 commission and ₹900 supplier earnings.</small></label><label>Account status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option>Active</option><option>Suspended</option><option>Inactive</option></select></label><label>Store visibility<select value={form.storeVisibility} onChange={(event) => setForm({ ...form, storeVisibility: event.target.value })}><option>Visible</option><option>Hidden</option></select></label></div><div className="vendor-form-options"><label><input type="checkbox" checked={form.featured} onChange={(event) => setForm({ ...form, featured: event.target.checked })} /><span><strong>Featured supplier</strong><small>Shows this supplier first in marketplace sections. It does not approve products.</small></span></label><label><input type="checkbox" checked={form.automaticApproval} onChange={(event) => setForm({ ...form, automaticApproval: event.target.checked })} /><span><strong>Automatic product approval</strong><small>New products skip admin review and can publish immediately when their details are complete. Enabling it also approves this vendor’s existing pending products.</small></span></label></div></div><div className="vendor-form-actions"><p>Fields can be updated later from the supplier account manager.</p><button className="module-secondary" type="button" onClick={cancelVendorForm} disabled={isCreating}>Cancel</button><span className="vendor-form-action-stack">{error && !Object.keys(fieldErrors).length && <small className="vendor-form-error" role="alert">{error}</small>}<button className="module-primary" type="submit" disabled={readOnlyPreview || isCreating}>{isCreating ? (editingVendorId ? "Saving supplier…" : "Creating supplier…") : editingVendorId ? "Save supplier changes" : "Create supplier securely"}</button></span></div></form>}

    {tab === "All Vendors" && <div className="vendor-admin-list">{vendors.map((vendor) => <article className="vendor-admin-row" key={vendor.id}><div><strong>{vendor.business_name}</strong><small>{vendor.owner_name} · {vendor.login_email} · /vendors/{vendor.slug}</small></div><span>{vendor.status} · {vendor.store_visibility}</span><div className="module-actions"><button className="module-secondary" disabled={readOnlyPreview} onClick={() => openEditVendor(vendor)}>Edit</button><button className="module-secondary" onClick={() => { setSelected(vendor); setManageOpen(true); }}>Manage</button><button className="module-secondary" onClick={() => selectVendor(vendor, "Vendor Products")}>Products</button><button className="module-secondary" onClick={() => selectVendor(vendor, "Vendor Orders")}>Orders</button><button className="module-secondary" disabled={readOnlyPreview} onClick={() => void update(vendor.id, { action: "force-logout" }, "Vendor sessions invalidated")}>Force logout</button><button className="module-secondary delete-action" disabled={readOnlyPreview} onClick={() => void remove(vendor)}>Delete</button></div></article>)}{!vendors.length && <p className="muted">No suppliers created yet.</p>}</div>}

    {(tab === "Vendor Products" || tab === "Vendor Orders") && <div className="vendor-admin-detail">{vendorPicker(tab === "Vendor Products" ? "View supplier products" : "View supplier orders")}{selected && <div className="vendor-admin-detail-head"><div><p className="eyebrow">{tab === "Vendor Products" ? "PRODUCT CATALOG" : "ORDER QUEUE"}</p><h3>{selected.business_name}</h3></div><span>{selected.login_email}</span></div>}{detailError && <p className="vendor-error" role="alert">{detailError}</p>}{detailLoading && <p className="muted">Loading supplier data…</p>}{!detailLoading && tab === "Vendor Products" && selected && <div className="vendor-admin-data-list">{vendorProducts.map((product) => <article className="vendor-admin-data-row" key={product.sku}><div><strong>{product.name}</strong><small>{product.sku} · {product.category || "Uncategorised"} · {product.stock ?? 0} in stock</small></div><span>{product.vendor_status || product.status || "Draft"}</span><div className="module-actions"><button className="module-secondary" disabled={readOnlyPreview} onClick={() => void reviewProduct(product, "Approved")}>Approve</button><button className="module-secondary" disabled={readOnlyPreview} onClick={() => void reviewProduct(product, "Rejected")}>Reject</button><button className="module-secondary delete-action" disabled={readOnlyPreview} onClick={() => void reviewProduct(product, "Inactive")}>Inactive</button></div></article>)}{!vendorProducts.length && <p className="muted">No products for this supplier yet.</p>}</div>}{!detailLoading && tab === "Vendor Orders" && selected && <div className="vendor-admin-data-list">{vendorOrders.map((order) => <article className="vendor-admin-data-row" key={order.id}><div><strong>{order.sub_order_number}</strong><small>Main order {order.main_order_id} · {order.order_date ? new Date(order.order_date).toLocaleString("en-IN") : "—"}</small></div><span>{order.status} · {order.payment_status}</span><b>{money(order.vendor_net_amount)}</b></article>)}{!vendorOrders.length && <p className="muted">No supplier orders yet.</p>}</div>}{!vendors.length && <p className="muted">Create a supplier first to view products and orders.</p>}</div>}

    {tab === "Commissions" && <div className="vendor-admin-tools"><div className="vendor-admin-detail-head"><div><p className="eyebrow">COMMISSION CONTROL</p><h3>Rules and order commissions</h3></div><button className="module-secondary" onClick={() => void loadCommissions()}>Refresh</button></div><form className="vendor-admin-rule-form" onSubmit={saveCommission}><label>Scope<select value={commissionForm.scopeType} onChange={(event) => setCommissionForm({ ...commissionForm, scopeType: event.target.value, scopeId: "" })}><option value="global">Global</option><option value="vendor">Supplier</option><option value="category">Category</option><option value="product">Product SKU</option></select></label>{commissionForm.scopeType === "vendor" ? <label>Supplier<select value={commissionForm.scopeId} onChange={(event) => setCommissionForm({ ...commissionForm, scopeId: event.target.value })}><option value="">Choose a supplier</option>{vendors.map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.business_name}</option>)}</select></label> : commissionForm.scopeType === "global" ? <span className="vendor-admin-rule-note">Applies when no more specific rule matches.</span> : <label>{commissionForm.scopeType === "category" ? "Category name" : "Product SKU"}<input value={commissionForm.scopeId} onChange={(event) => setCommissionForm({ ...commissionForm, scopeId: event.target.value })} placeholder={commissionForm.scopeType === "category" ? "Earrings" : "SKU-123"} /></label>}<label>Mode<select value={commissionForm.mode} onChange={(event) => setCommissionForm({ ...commissionForm, mode: event.target.value })}><option value="percentage">Percentage</option><option value="fixed">Fixed amount</option></select></label>{commissionForm.mode === "percentage" ? <label>Rate (%)<input type="number" min="0" step="0.01" value={commissionForm.rate} onChange={(event) => setCommissionForm({ ...commissionForm, rate: event.target.value })} /></label> : <label>Fixed amount<input type="number" min="0" step="0.01" value={commissionForm.fixedAmount} onChange={(event) => setCommissionForm({ ...commissionForm, fixedAmount: event.target.value })} /></label>}<label className="vendor-admin-check"><input type="checkbox" checked={commissionForm.active} onChange={(event) => setCommissionForm({ ...commissionForm, active: event.target.checked })} /> Active</label><button className="module-primary" type="submit" disabled={readOnlyPreview}>{commissionForm.id ? "Update rule" : "Save rule"}</button>{commissionForm.id && <button className="module-secondary" type="button" onClick={() => setCommissionForm({ id: "", scopeType: "global", scopeId: "", mode: "percentage", rate: "0", fixedAmount: "0", active: true })}>Cancel</button>}</form>{commissionLoading ? <p className="muted">Loading commission rules…</p> : <div className="vendor-admin-data-list">{commissionRules.map((rule) => <article className="vendor-admin-data-row" key={rule.id}><div><strong>{rule.scope_type === "global" ? "Global rule" : rule.scope_type === "vendor" ? vendors.find((vendor) => vendor.id === rule.scope_id)?.business_name || "Supplier rule" : `${rule.scope_type}: ${rule.scope_id || "—"}`}</strong><small>{rule.mode === "fixed" ? money(rule.fixed_amount) : `${Number(rule.rate || 0)}%`} · {rule.active ? "Active" : "Inactive"}</small></div><div className="module-actions"><button className="module-secondary" onClick={() => setCommissionForm({ id: rule.id, scopeType: rule.scope_type, scopeId: rule.scope_id || "", mode: rule.mode, rate: String(rule.rate || 0), fixedAmount: String(rule.fixed_amount || 0), active: Boolean(rule.active) })}>Edit</button><button className="module-secondary delete-action" disabled={readOnlyPreview} onClick={() => void deleteCommission(rule.id)}>Delete</button></div></article>)}{!commissionRules.length && <p className="muted">No commission rules configured yet.</p>}</div>}</div>}

    {tab === "Payouts" && <div className="vendor-admin-tools"><div className="vendor-admin-detail-head"><div><p className="eyebrow">SETTLEMENTS</p><h3>Supplier payouts</h3></div><button className="module-secondary" onClick={() => void loadPayouts()}>Refresh</button></div><div className="vendor-admin-payout-layout"><div><label className="vendor-admin-selector">Supplier<select value={payoutVendorId} onChange={(event) => choosePayoutVendor(event.target.value)}><option value="">Choose a supplier</option>{vendors.map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.business_name}</option>)}</select></label>{selected && payoutVendorId === selected.id && <div className="vendor-admin-payout-orders"><h4>Delivered orders ready for payout</h4>{vendorOrders.filter((order) => order.status === "Delivered" && !["Paid", "Approved", "Processing", "Pending"].includes(String(order.payout_status || ""))).map((order) => <label className="vendor-admin-payout-order" key={order.id}><input type="checkbox" checked={payoutOrderIds.includes(order.id)} onChange={(event) => setPayoutOrderIds(event.target.checked ? [...payoutOrderIds, order.id] : payoutOrderIds.filter((id) => id !== order.id))} /><span><strong>{order.sub_order_number}</strong><small>{money(order.vendor_net_amount)} · {order.payout_status || "Not paid"}</small></span></label>)}{!vendorOrders.some((order) => order.status === "Delivered" && !["Paid", "Approved", "Processing", "Pending"].includes(String(order.payout_status || ""))) && <p className="muted">No delivered orders are ready for payout.</p>}</div>}<div className="vendor-admin-payout-form"><label>Payment method<select value={payoutForm.paymentMethod} onChange={(event) => setPayoutForm({ ...payoutForm, paymentMethod: event.target.value })}><option>Bank transfer</option><option>UPI</option><option>Cash</option></select></label><label>Transaction reference<input value={payoutForm.transactionReference} onChange={(event) => setPayoutForm({ ...payoutForm, transactionReference: event.target.value })} placeholder="UTR or payment reference" /></label><button className="module-primary" disabled={readOnlyPreview} onClick={() => void createPayout()}>Create payout</button></div></div><div><h4>Recent payouts</h4>{payoutLoading ? <p className="muted">Loading payouts…</p> : <div className="vendor-admin-data-list">{payouts.map((payout) => <article className="vendor-admin-data-row" key={payout.id}><div><strong>{payout.payout_number}</strong><small>{vendors.find((vendor) => vendor.id === payout.vendor_id)?.business_name || "Supplier"} · {payout.payment_method || "—"}</small></div><span>{payout.status}</span><b>{money(payout.amount)}</b></article>)}{!payouts.length && <p className="muted">No payouts created yet.</p>}</div>}</div></div></div>}

    {tab === "Vendor Reports" && <div className="vendor-admin-tools"><div className="vendor-admin-detail-head"><div><p className="eyebrow">PERFORMANCE</p><h3>Supplier reports</h3></div><button className="module-secondary" onClick={() => void loadReport()}>Refresh</button></div>{reportLoading && <p className="muted">Loading vendor report…</p>}{report && <><div className="vendor-admin-report-stats"><article><small>Gross sales</small><strong>{money(report.totals.grossSales)}</strong></article><article><small>Commission</small><strong>{money(report.totals.commission)}</strong></article><article><small>Supplier earnings</small><strong>{money(report.totals.vendorEarnings)}</strong></article><article><small>Paid out</small><strong>{money(report.totals.paidOut)}</strong></article><article><small>Orders</small><strong>{report.totals.orders}</strong></article><article><small>Published products</small><strong>{report.totals.publishedProducts}</strong></article></div><div className="vendor-admin-report-table"><div className="vendor-admin-report-row vendor-admin-report-header"><span>Supplier</span><span>Orders</span><span>Sales</span><span>Commission</span><span>Net earnings</span><span>Products</span></div>{report.rows.map((row) => <div className="vendor-admin-report-row" key={row.vendorId}><strong>{row.vendorName}<small>{row.status}</small></strong><span>{row.orderCount} ({row.deliveredOrders} delivered)</span><span>{money(row.grossSales)}</span><span>{money(row.commission)}</span><span>{money(row.vendorEarnings)}</span><span>{row.publishedProducts}/{row.productCount} live · {row.lowStockProducts} low</span></div>)}</div></>}{!reportLoading && !report && <p className="muted">No report data available.</p>}</div>}

    {tab === "Vendor Settings" && <div className="vendor-admin-tools"><div className="vendor-admin-detail-head"><div><p className="eyebrow">CONTROL CENTER</p><h3>Supplier settings</h3></div></div><form className="vendor-admin-settings-form" onSubmit={saveSettings}><label className="vendor-admin-selector">Supplier<select value={settingsVendorId} onChange={(event) => chooseSettingsVendor(event.target.value)}><option value="">Choose a supplier</option>{vendors.map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.business_name}</option>)}</select></label>{settingsVendorId && <><div className="vendor-admin-settings-grid"><label>Account status<select value={settingsDraft.status} onChange={(event) => setSettingsDraft({ ...settingsDraft, status: event.target.value })}><option>Active</option><option>Suspended</option><option>Inactive</option></select></label><label>Store visibility<select value={settingsDraft.storeVisibility} onChange={(event) => setSettingsDraft({ ...settingsDraft, storeVisibility: event.target.value })}><option>Visible</option><option>Hidden</option></select></label><label>Commission mode<select value={settingsDraft.commissionMode} onChange={(event) => setSettingsDraft({ ...settingsDraft, commissionMode: event.target.value })}><option value="percentage">Percentage</option><option value="fixed">Fixed amount</option></select></label><label>Commission percentage<input type="number" min="0" step="0.01" value={settingsDraft.commissionPercentage} onChange={(event) => setSettingsDraft({ ...settingsDraft, commissionPercentage: event.target.value })} /></label><label>Commission fixed amount<input type="number" min="0" step="0.01" value={settingsDraft.commissionFixed} onChange={(event) => setSettingsDraft({ ...settingsDraft, commissionFixed: event.target.value })} /></label></div><div className="vendor-admin-settings-checks"><label><input type="checkbox" checked={settingsDraft.featured} onChange={(event) => setSettingsDraft({ ...settingsDraft, featured: event.target.checked })} /> Featured supplier</label><label><input type="checkbox" checked={settingsDraft.automaticApproval} onChange={(event) => setSettingsDraft({ ...settingsDraft, automaticApproval: event.target.checked })} /> Automatic product approval</label></div><button className="module-primary" type="submit" disabled={readOnlyPreview}>Save supplier settings</button></>}</form>{!vendors.length && <p className="muted">Create a supplier first to configure settings.</p>}</div>}

    {manageOpen && selected && <div className="product-modal-backdrop" onClick={() => setManageOpen(false)}><div className="product-modal-card vendor-manage-modal" role="dialog" aria-modal="true" aria-labelledby="vendor-manage-title" onClick={(event) => event.stopPropagation()}><button className="product-modal-close" aria-label="Close supplier account" onClick={() => setManageOpen(false)}>×</button><p className="eyebrow">SUPPLIER ACCOUNT</p><h3 id="vendor-manage-title">{selected.business_name}</h3><div className="vendor-manage-fields"><label><span>Status</span><select disabled={readOnlyPreview} value={selected.status} onChange={(event) => void update(selected.id, { status: event.target.value }, "Supplier status updated")}><option>Active</option><option>Suspended</option><option>Inactive</option></select></label><label><span>Store visibility</span><select disabled={readOnlyPreview} value={selected.store_visibility} onChange={(event) => void update(selected.id, { storeVisibility: event.target.value }, "Supplier visibility updated")}><option>Visible</option><option>Hidden</option></select></label></div><div className="vendor-manage-password"><label><span>New password</span><input type="password" disabled={readOnlyPreview} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Set a new password" /></label><button className="module-primary" disabled={readOnlyPreview} onClick={() => { void update(selected.id, { action: "reset-password", password }, "Supplier password changed and sessions invalidated"); setPassword(""); }}>Change password</button></div></div></div>}
  </section>;
}
