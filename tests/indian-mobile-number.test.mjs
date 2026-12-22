import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../lib/indian-mobile-number.ts", import.meta.url), "utf8");
const exports = {};
new Function("exports", ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText)(exports);

const { isValidIndianMobileNumber, isValidPhoneNumber, normalizeIndianMobileNumber, sanitizePhoneInput } = exports;

test("WhatsApp number inputs remove letters but retain common international formatting", () => {
  assert.equal(sanitizePhoneInput("+91 abc 98765-43210"), "+91 98765-43210");
  assert.equal(sanitizePhoneInput("(020) 7946 0018"), "(020) 7946 0018");
});

test("WhatsApp number validation accepts usable international numbers and rejects malformed values", () => {
  for (const value of ["+91 98765 43210", "+1 (202) 555-0123", "020 7946 0018"]) {
    assert.equal(isValidPhoneNumber(value), true, value);
  }
  for (const value of ["", "123456", "+91 abc 98765 43210", "91 98765 432101234", "91+9876543210"]) {
    assert.equal(isValidPhoneNumber(value), false, value);
  }
});

test("POS mobile numbers accept valid Indian numbers and common pasted formats", () => {
  assert.equal(normalizeIndianMobileNumber("+91 98765 43210"), "9876543210");
  assert.equal(normalizeIndianMobileNumber("09876543210"), "9876543210");
  assert.equal(isValidIndianMobileNumber("9876543210"), true);
  assert.equal(isValidIndianMobileNumber("+91 98765 43210"), true);
});

test("POS mobile numbers reject incomplete and invalid Indian mobile numbers", () => {
  for (const value of ["", "987654321", "5876543210", "0000000000", "98765432101"]) {
    assert.equal(isValidIndianMobileNumber(value), false, value);
  }
});
