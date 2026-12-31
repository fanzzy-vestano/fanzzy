import assert from "node:assert/strict";
import test from "node:test";

import { getOnlineReturnEligibility } from "../lib/return-policy.ts";
import {
  approveReturn, inspectReturn, receiveReturn, recordReturnDispatch,
  returnDispatchDates, returnReadyForResolution, verifyReturnShipment,
} from "../lib/return-journey.ts";

test("return request closes after four calendar days in India", () => {
  const order = { status: "Delivered", deliveredAt: "2026-12-23T18:31:00Z" }; // 24 Dec in India
  assert.equal(getOnlineReturnEligibility(order, new Date("2026-12-28T18:29:59.999Z")).eligible, true);
  assert.equal(getOnlineReturnEligibility(order, new Date("2026-12-28T18:30:00Z")).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Processing", deliveredAt: order.deliveredAt }).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered" }).eligible, false);
});

test("return button eligibility uses India calendar days across time zones and year boundaries", () => {
  const cases = [
    { deliveredAt: "2026-12-31T18:29:59Z", lastAllowed: "2027-01-04T18:29:59.999Z", firstDenied: "2027-01-04T18:30:00Z" },
    { deliveredAt: "2026-12-31T18:30:00Z", lastAllowed: "2027-01-05T18:29:59.999Z", firstDenied: "2027-01-05T18:30:00Z" },
    { deliveredAt: "2028-02-29", lastAllowed: "2028-03-04T18:29:59.999Z", firstDenied: "2028-03-04T18:30:00Z" },
  ];
  for (const { deliveredAt, lastAllowed, firstDenied } of cases) {
    const order = { status: "Delivered", deliveredAt };
    assert.equal(getOnlineReturnEligibility(order, new Date(lastAllowed)).eligible, true, deliveredAt);
    const expired = getOnlineReturnEligibility(order, new Date(firstDenied));
    assert.equal(expired.eligible, false, deliveredAt);
    assert.match(expired.message, /4-day return period has ended/);
  }
  const offsetOrder = { status: "Delivered", deliveredAt: "2026-12-24T00:01:00+05:30" };
  assert.equal(getOnlineReturnEligibility(offsetOrder, new Date("2026-12-28T18:29:59.999Z")).eligible, true);
  assert.equal(getOnlineReturnEligibility(offsetOrder, new Date("2026-12-28T18:30:00Z")).eligible, false);
  assert.equal(getOnlineReturnEligibility(offsetOrder, new Date("2027-01-20T00:00:00Z")).eligible, false);
});

test("return requires an actual delivery and a trustworthy delivery date", () => {
  const at = new Date("2026-12-27T12:00:00Z");
  const fresh = { status: "Delivered", deliveredAt: "2026-12-26T12:00:00Z" };
  for (const status of ["Processing", "Packed", "Shipped", "Cancelled", "Refunded"]) {
    assert.equal(getOnlineReturnEligibility({ ...fresh, status }, at).eligible, false, status);
  }
  assert.equal(getOnlineReturnEligibility({ ...fresh, posSale: true }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", deliveredAt: "invalid" }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", deliveredAt: "2026-02-30" }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", deliveredAt: "2026-02-30T10:00:00Z" }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", deliveredAt: "2026-12-29T12:00:00Z" }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", delhiveryScans: [{ status: "Undelivered", date: "2026-12-26" }] }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", delhiveryLiveStatus: "Not Delivered", delhiveryLiveStatusDate: "2026-12-26" }, at).eligible, false);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", delhiveryScans: [{ status: "Delivered", date: "2026-12-26T12:00:00Z" }] }, at).eligible, true);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", delhiveryScans: [{ status: "Not Delivered", date: "2026-12-01" }, { status: "Delivered", date: "2026-12-26T12:00:00Z" }] }, at).eligible, true);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", delhiveryLiveStatus: "Delivered", delhiveryLiveStatusDate: "2026-12-26T12:00:00Z" }, at).eligible, true);
  assert.equal(getOnlineReturnEligibility({ status: "Delivered", deliveredAt: "invalid", delhiveryScans: [{ status: "Delivered", date: "2026-12-26T12:00:00Z" }] }, at).eligible, true);
});

test("an on-time return request can still be reviewed after its button closes", () => {
  const order = { status: "Delivered", deliveredAt: "2026-12-24T12:00:00Z" };
  const requestedAt = new Date("2026-12-28T18:29:59Z");
  const reviewedAt = new Date("2027-01-02T12:00:00Z");
  assert.equal(getOnlineReturnEligibility(order, requestedAt).eligible, true);
  assert.equal(getOnlineReturnEligibility(order, reviewedAt).eligible, false);
});

test("return resolution requires approval, timely dispatch, verification and inspection", () => {
  const approved = approveReturn("#RF-ABC123", new Date("2026-12-24T06:00:00Z"));
  assert.equal(approved.returnId, "RET-RFABC123");
  assert.equal(approved.dispatchDeadline, "2026-12-31T18:29:59.999Z");
  assert.equal(returnReadyForResolution(approved), false);
  assert.throws(() => receiveReturn(approved), /Verify/);
  assert.throws(() => recordReturnDispatch(approved, "Courier", "AWB1", "2027-01-03", new Date("2027-01-03T12:00:00Z")), /7-day deadline/);
  const submitted = recordReturnDispatch(approved, "Courier", "AWB1", "2026-12-25", new Date("2026-12-25T12:00:00Z"));
  const verified = verifyReturnShipment(submitted, new Date("2026-12-26T12:00:00Z"));
  const received = receiveReturn(verified, new Date("2026-12-27T12:00:00Z"));
  assert.equal(returnReadyForResolution(received), false);
  assert.equal(returnReadyForResolution(inspectReturn(received, "rejected")), false);
  assert.equal(returnReadyForResolution(inspectReturn(received, "accepted")), true);
});

test("dispatch choices follow India dates and never include a future day", () => {
  const approved = approveReturn("RF-DATE", new Date("2026-12-30T06:00:00Z"));
  assert.deepEqual(returnDispatchDates(approved, new Date("2026-12-30T12:00:00Z")), ["2026-12-30"]);
  assert.deepEqual(returnDispatchDates(approved, new Date("2026-12-31T18:30:00Z")), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  const afterDeadline = returnDispatchDates(approved, new Date("2027-01-10T12:00:00Z"));
  assert.equal(afterDeadline[0], "2026-12-30");
  assert.equal(afterDeadline.at(-1), "2027-01-06");
  assert.equal(afterDeadline.length, 8);
});
