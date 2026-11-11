import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AI_CREDITS_EXHAUSTED_MESSAGE,
  isAiCreditBlock,
  isAiCreditBlockedRun,
} from "./billing-block.ts";

describe("AI credit blocks", () => {
  it("recognizes persisted billing errors and scheduled declines in both locales", () => {
    for (const reason of [
      AI_CREDITS_EXHAUSTED_MESSAGE,
      `  ${AI_CREDITS_EXHAUSTED_MESSAGE}\n`,
      "AI credit quota exhausted",
      "Purchased credit debt must be repaid",
      "ai_credits_exhausted",
      "Scheduled run could not start (ai_credits_exhausted): AI credit quota exhausted",
      "定时执行未能启动（ai_credits_exhausted）：AI credit quota exhausted",
    ]) {
      assert.equal(isAiCreditBlock(reason), true, reason);
    }
  });

  it("leaves user blockers, other quotas and unrelated error text alone", () => {
    for (const reason of [
      null,
      undefined,
      "",
      "Waiting for a budget approval",
      "AI credits report is missing",
      "Document the ai_credits_exhausted response",
      "Scheduled run could not start (billing_config_invalid): Billing is unavailable",
      "Scheduled run could not start (auto_run_cap): Daily limit reached",
      "Network request failed",
    ]) {
      assert.equal(isAiCreditBlock(reason), false, String(reason));
    }
  });

  it("shows blocked failed runs and chats without retaining the alert after resuming", () => {
    const error = AI_CREDITS_EXHAUSTED_MESSAGE;
    for (const status of ["failed", "discussion"]) {
      assert.equal(isAiCreditBlockedRun({ error, status }), true);
      assert.equal(isAiCreditBlockedRun({ error, status, isStreaming: true }), false);
      assert.equal(isAiCreditBlockedRun({ status }), false);
    }
    for (const status of ["pending", "running", "completed", "stopped", undefined]) {
      assert.equal(isAiCreditBlockedRun({ error, status }), false);
    }
  });
});
