import assert from "node:assert/strict";
import test from "node:test";
import {
  customerOrderTrackingStageIndex,
  customerShipmentStatusLabel,
  formatOrderTrackingDate,
  orderTrackingStages,
  publicTrackOrderStageIndex,
  publicTrackOrderStatusLabel,
} from "../lib/order-tracking-stages.ts";

test("order tracking stages keep their shared keys, labels, and order", () => {
  assert.deepEqual(
    orderTrackingStages.map(({ key, label }) => [key, label]),
    [
      ["ready", "Ready to ship"],
      ["pickup", "Scheduled for pickup"],
      ["transit", "In-transit"],
      ["out-for-delivery", "Out for delivery"],
      ["delivered", "Delivered"],
    ],
  );
});

test("tracking stage matchers remain case-insensitive and non-stateful", () => {
  const samples = [
    ["ready", "Shipment Created"],
    ["pickup", "Pickup booked"],
    ["transit", "Reached destination"],
    ["out-for-delivery", "Out For Delivery"],
    ["delivered", "Successfully Delivered"],
  ];

  for (const [key, sample] of samples) {
    const stage = orderTrackingStages.find((candidate) => candidate.key === key);
    assert.ok(stage, `missing tracking stage ${key}`);
    assert.ok(stage.match.test(sample), `${key} did not match ${sample}`);
    assert.equal(stage.match.global, false);
    assert.equal(stage.match.sticky, false);
  }
});

test("storefront and public tracking stage rules preserve their intentional differences", () => {
  assert.equal(customerOrderTrackingStageIndex("DELIVERED"), 4);
  assert.equal(customerOrderTrackingStageIndex("Out for delivery"), 3);
  assert.equal(customerOrderTrackingStageIndex("In transit"), 2);
  assert.equal(customerOrderTrackingStageIndex("Pickup booked"), 1);
  assert.equal(customerOrderTrackingStageIndex("On the way"), 0);

  assert.equal(publicTrackOrderStageIndex("On the way"), 2);
  assert.equal(publicTrackOrderStageIndex("Preparing"), 1);
  assert.equal(publicTrackOrderStageIndex("Unknown status"), 0);
});

test("tracking status labels keep their existing wording and fallbacks", () => {
  assert.equal(customerShipmentStatusLabel(" manifested "), "Confirmed");
  assert.equal(customerShipmentStatusLabel(undefined), "Shipment created");
  assert.equal(publicTrackOrderStatusLabel(" manifested "), "Confirmed");
  assert.equal(publicTrackOrderStatusLabel(""), "Order received");
  assert.equal(publicTrackOrderStatusLabel("In transit"), "In transit");
});

test("tracking date formatting keeps empty and invalid inputs unchanged", () => {
  assert.equal(formatOrderTrackingDate(undefined), "");
  assert.equal(formatOrderTrackingDate(""), "");
  assert.equal(formatOrderTrackingDate("not a date"), "not a date");

  const value = "2026-12-10T12:30:00.000Z";
  assert.equal(
    formatOrderTrackingDate(value),
    new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }),
  );
});
