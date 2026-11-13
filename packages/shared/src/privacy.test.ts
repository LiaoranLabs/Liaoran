import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountDeletionInputSchema,
  agreementTextParts,
  ContentReportInputSchema,
  DEFAULT_LEGAL_CONFIG,
  LegalConfigSchema,
} from "./privacy.ts";

test("deletion requires explicit confirmation", () => {
  for (const confirmation of [undefined, "", "delete", true])
    assert.equal(
      AccountDeletionInputSchema.safeParse({ confirmation }).success,
      false,
    );
  assert.equal(
    AccountDeletionInputSchema.safeParse({ confirmation: "DELETE" }).success,
    true,
  );
});

test("reports require exactly one valid target and bound free-form input", () => {
  const id = "570ce623-63da-4144-938f-4cce04cc27aa";
  assert.equal(
    ContentReportInputSchema.safeParse({ reason: "harmful" }).success,
    false,
  );
  assert.equal(
    ContentReportInputSchema.safeParse({
      commentId: id,
      agentTaskId: id,
      reason: "harmful",
    }).success,
    false,
  );
  assert.equal(
    ContentReportInputSchema.safeParse({
      commentId: "foreign",
      reason: "harmful",
    }).success,
    false,
  );
  assert.equal(
    ContentReportInputSchema.safeParse({
      commentId: id,
      reason: "other",
      details: "x".repeat(2001),
    }).success,
    false,
  );
  assert.equal(
    ContentReportInputSchema.safeParse({
      agentTaskId: id,
      reason: "hate",
      content: "x".repeat(20_001),
    }).success,
    false,
  );
  assert.deepEqual(
    ContentReportInputSchema.parse({ commentId: id, reason: "misleading" }),
    { commentId: id, reason: "misleading", details: "" },
  );
});

test("published contact and provider disclosures must be valid", () => {
  assert.equal(LegalConfigSchema.safeParse(DEFAULT_LEGAL_CONFIG).success, true);
  for (const overrides of [
    { operator: " " },
    { supportEmail: "missing" },
    { aiProviders: [] },
  ])
    assert.equal(
      LegalConfigSchema.safeParse({ ...DEFAULT_LEGAL_CONFIG, ...overrides })
        .success,
      false,
    );
});

test("agreement text splits document links and fills providers", () => {
  assert.deepEqual(
    agreementTextParts(
      "I agree to the {terms} and {privacy} for {providers}.",
      ["Cloudflare", "OpenAI"],
    ),
    [
      { text: "I agree to the " },
      { document: "terms" },
      { text: " and " },
      { document: "privacy" },
      { text: " for Cloudflare, OpenAI." },
    ],
  );
});
