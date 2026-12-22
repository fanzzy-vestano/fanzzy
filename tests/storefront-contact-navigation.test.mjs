import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const pageSource = fs.readFileSync(
  new URL("../app/page.tsx", import.meta.url),
  "utf8",
);

test("storefront anchor clicks stay in the mounted page", () => {
  assert.match(pageSource, /const scrollToPageAnchor\s*=/);
  assert.match(pageSource, /event\.preventDefault\(\)/);
  assert.match(pageSource, /window\.scrollTo\(/);

  for (const anchor of ["top", "shop", "categories", "story", "footer"]) {
    assert.match(
      pageSource,
      new RegExp(`scrollToPageAnchor\\(event, "${anchor}"\\)`),
    );
  }
});

test("storefront support links expose the official call, email, and WhatsApp actions", () => {
  assert.match(pageSource, /href="tel:\+919249536162"/);
  assert.match(pageSource, /href="mailto:fanzzy@vestanoretail\.com"/);
  assert.match(pageSource, /href="https:\/\/wa\.me\/919249536162"/);
  assert.doesNotMatch(pageSource, /<a href="#footer">WhatsApp ↗<\/a>/);
});
