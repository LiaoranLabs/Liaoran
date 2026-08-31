import assert from "node:assert/strict";
import test from "node:test";
import {
  isInternalAuthEmail,
  normalizeAuthFailure,
  readAuthErrorCode,
} from "./auth.ts";

test("normalizes web and native Apple email errors", () => {
  assert.equal(
    normalizeAuthFailure("email_not_found", "apple"),
    "apple_email_unavailable",
  );
  assert.equal(
    normalizeAuthFailure("USER_EMAIL_NOT_FOUND", "APPLE"),
    "apple_email_unavailable",
  );
  assert.equal(
    normalizeAuthFailure("email_not_found", "google"),
    "oauth_failed",
  );
});

test("treats cancelled auth as a non-error and unknown codes as generic", () => {
  assert.equal(normalizeAuthFailure("user_cancelled_authorize", "apple"), null);
  assert.equal(normalizeAuthFailure("ERR_REQUEST_CANCELED", "apple"), null);
  assert.equal(normalizeAuthFailure("invalid_code", "apple"), "oauth_failed");
  assert.equal(normalizeAuthFailure(null, "apple"), null);
});

test("reads Better Auth error codes without exposing raw messages", () => {
  assert.equal(
    readAuthErrorCode({ body: { code: "USER_EMAIL_NOT_FOUND" } }),
    "user_email_not_found",
  );
  assert.equal(
    readAuthErrorCode({ body: { error: { code: "INVALID_TOKEN" } } }),
    "invalid_token",
  );
  assert.equal(readAuthErrorCode({ message: "raw provider failure" }), null);
});

test("recognizes only the reserved internal identity domain", () => {
  assert.equal(isInternalAuthEmail("apple-abc@identity.invalid"), true);
  assert.equal(isInternalAuthEmail("APPLE-ABC@IDENTITY.INVALID"), true);
  assert.equal(isInternalAuthEmail("person@example.com"), false);
  assert.equal(isInternalAuthEmail("identity.invalid"), false);
});
