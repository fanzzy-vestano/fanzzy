import assert from "node:assert/strict";
import test from "node:test";
import { approvedBase, verifyReleaseBase } from "./check-release-base.mjs";

test("the approved current release is allowed", () => {
  assert.doesNotThrow(() => verifyReleaseBase(approvedBase, approvedBase));
});
test("old master and the previous regression release are blocked", () => {
  for (const candidate of ["ef1a1c649682fcabda827aca4e71ec19af3ffeba", "cad94d5121ddd8952db5d6bad18859497f6e8fb9"]) {
    assert.throws(() => verifyReleaseBase(candidate, approvedBase), /Deployment blocked/);
  }
});
test("a candidate cannot roll back a newer live source", () => {
  assert.throws(() => verifyReleaseBase(approvedBase, "6ec14c3f87ba2aa95b6e0dfe19f1a5b6096788b7"), /currently live release/);
});
test("missing or malformed live metadata blocks deployment", () => {
  for (const live of [undefined, "", "master", "bad"])
    assert.throws(() => verifyReleaseBase(approvedBase, live), /Invalid live source/);
});
