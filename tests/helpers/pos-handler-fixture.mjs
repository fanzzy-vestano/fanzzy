import { sourceHandler } from "./source-handler.mjs";
import { loadBrowserStorage } from "./browser-storage-fixture.mjs";

export function posHandlerFixture({ method = "Cash", fullStorage = false, gate = Promise.resolve(), fail = false, overrides = {} } = {}) {
  const state = { calls: [], saved: [], events: [], sale: null, error: "", busy: false, panel: true, cart: null, saleCompleteOpen: false, pendingPosSale: null };
  const noop = () => {};
  const product = { sku: "TEST-RING", name: "Test ring", price: "₹55", stock: 10, status: "Published" };
  const window = {
    localStorage: { getItem: () => null, setItem: () => { if (fullStorage) throw new DOMException("Full", "QuotaExceededError"); } },
    dispatchEvent: event => state.events.push(event.type), requestAnimationFrame: callback => callback(),
  };
  const scope = {
    ...loadBrowserStorage(window), window, readOnlyPos: false, products: [product],
    cartLines: [{ product, selection: { price: "₹55", stock: 10, image: "/ring.png" }, quantity: 1 }],
    paymentTotal: 55, total: 55, discount: 0, checkoutBusy: false, checkoutBusyRef: { current: false },
    paymentPanelOpen: true, paymentMethodChosen: true, paymentMethod: method,
    customerName: "Synthetic customer", customerPhone: "9000000000", requireCustomerName: () => true, requireValidCustomerPhone: () => true,
    splitPaymentIsComplete: true, splitCashPaise: null, splitUpiPaise: null, posExchangeReceipt: null,
    appliedPosCoupon: null, appliedPosPromotion: null, roundOffAmount: 0,
    parseMoney: value => Number(String(value).replace(/[^\d.]/g, "")), formatPosPaymentCurrency: value => `₹${value}`,
    dataCacheKey: value => value, inputRef: { current: { focus: noop } },
    commitAtomicPosSale: async order => {
      state.calls.push(order);
      await gate;
      if (fail) throw Error("Sale could not be saved. Retry the saved sale.");
      state.saved.push(order);
      return { order, orders: [order], products: [{ sku: product.sku, stock: 9, status: "Published" }] };
    },
    setError: value => { state.error = value; }, setCheckoutBusy: value => { state.busy = value; },
    setLastSale: value => { state.sale = value; }, setPendingPosSale: value => { state.pendingPosSale = value; }, setPaymentPanelOpen: value => { state.panel = value; },
    setSaleCompleteOpen: value => { state.saleCompleteOpen = value; },
    setCart: value => { state.cart = value; }, setProducts: noop, persistCatalog: noop,
    readPosSales: () => [], persistPosSales: async () => {}, setPosSales: noop,
    readPendingPosSale: () => state.pendingPosSale,
    setDiscountValue: noop, setPosCouponCode: noop, setSplitCashAmount: noop, setSplitUpiAmount: noop,
    setCustomerName: noop, setCustomerPhone: noop, setCustomerPhoneInvalid: noop, setLastProduct: noop, setPosExchangeReceipt: noop,
    setPaymentMethodChosen: noop, setRoundOffOverride: noop, onNotify: noop, ...overrides,
  };
  const bind = name => sourceHandler("app/admin/page.tsx", name, "PosWorkspace")(scope);
  scope.finishCommittedSale = bind("finishCommittedSale");
  return { state, scope, complete: bind("completeSale"), open: bind("openPaymentPanel") };
}
