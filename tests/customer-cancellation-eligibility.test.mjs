import assert from "node:assert/strict";
import test from "node:test";
import { getCustomerCancellationEligibility } from "../lib/customer-cancellation.ts";

const now = Date.parse("2026-12-10T12:00:00.000Z");
const eligibleOrder = (overrides = {}) => ({
  status: "Processing",
  createdAt: new Date(now - 10 * 60 * 60 * 1000).toISOString(),
  ...overrides,
});

test("cancellation eligibility preserves status and shipment guards", () => {
  assert.deepEqual(
    getCustomerCancellationEligibility(eligibleOrder({ status: "Cancelled" }), now),
    { eligible: false, message: "This order has been cancelled." },
  );
  assert.deepEqual(
    getCustomerCancellationEligibility(eligibleOrder({ status: "Shipped" }), now),
    { eligible: false, message: "Cancellation is unavailable after order processing starts." },
  );
  for (const shipment of [
    { delhiveryAwb: "AWB-1" },
    { delhiveryShipmentStatus: "pending" },
    { delhiveryShipmentStatus: "created" },
  ]) {
    assert.deepEqual(
      getCustomerCancellationEligibility(eligibleOrder(shipment), now),
      { eligible: false, message: "Cancellation is unavailable after shipment processing starts." },
    );
  }
});

test("invalid and expired cancellation windows preserve their messages", () => {
  assert.deepEqual(
    getCustomerCancellationEligibility(eligibleOrder({ createdAt: "invalid" }), now),
    { eligible: false, message: "Cancellation timing is unavailable for this order." },
  );
  assert.deepEqual(
    getCustomerCancellationEligibility(
      eligibleOrder({ createdAt: new Date(now - 12 * 60 * 60 * 1000).toISOString() }),
      now,
    ),
    { eligible: false, message: "The 12-hour cancellation window has ended." },
  );
});

test("remaining time uses the existing rounded-up minute display", () => {
  const nearlyExpired = eligibleOrder({ createdAt: new Date(now - 12 * 60 * 60 * 1000 + 1).toISOString() });
  assert.deepEqual(getCustomerCancellationEligibility(nearlyExpired, now), {
    eligible: true,
    message: "Cancel available for 1m.",
  });
  const twoHoursRemain = eligibleOrder({ createdAt: new Date(now - 10 * 60 * 60 * 1000).toISOString() });
  assert.deepEqual(getCustomerCancellationEligibility(twoHoursRemain, now), {
    eligible: true,
    message: "Cancel available for 2h 0m.",
  });
});

test("shipment status matching remains case-sensitive", () => {
  assert.equal(
    getCustomerCancellationEligibility(
      eligibleOrder({ delhiveryShipmentStatus: "Pending" }),
      now,
    ).eligible,
    true,
  );
});
