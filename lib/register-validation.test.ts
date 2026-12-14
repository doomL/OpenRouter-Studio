import assert from "node:assert/strict";
import test from "node:test";
import {
  honeypotTripped,
  normalizeRegisterEmail,
  validateRegisterPassword,
} from "./register-validation";

test("normalizes email to lowercase and enforces format and length", () => {
  assert.equal(normalizeRegisterEmail("  User@Example.COM "), "user@example.com");
  assert.equal(normalizeRegisterEmail("not-an-email"), null);
  assert.equal(normalizeRegisterEmail("a@b"), null);
  assert.equal(normalizeRegisterEmail("a@b.c"), "a@b.c");
  assert.equal(normalizeRegisterEmail(`${"a".repeat(64)}@example.com`), `${"a".repeat(64)}@example.com`);
  assert.equal(normalizeRegisterEmail(`${"a".repeat(65)}@example.com`), null);
  assert.equal(normalizeRegisterEmail(`${"a".repeat(250)}@example.com`), null);
  assert.equal(normalizeRegisterEmail(12), null);
});

test("requires a password of at least 8 characters", () => {
  assert.equal(validateRegisterPassword("short"), null);
  assert.equal(validateRegisterPassword("1234567"), null);
  assert.equal(validateRegisterPassword("12345678"), "12345678");
  assert.equal(validateRegisterPassword("x".repeat(201)), null);
});

test("honeypot trips only when the hidden field is filled", () => {
  assert.equal(honeypotTripped({}), false);
  assert.equal(honeypotTripped({ company_website: "" }), false);
  assert.equal(honeypotTripped({ company_website: "   " }), false);
  assert.equal(honeypotTripped({ company_website: "http://spam.test" }), true);
});
