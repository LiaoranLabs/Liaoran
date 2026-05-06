import assert from "node:assert/strict";
import test from "node:test";
import { normalizeTranscriptEntries } from "../src/services/transcript";

test("wraps raw agent messages in the server transcript envelope", () => {
  const entries = normalizeTranscriptEntries([
    { role: "user", content: "ping", timestamp: 1_700_000_000_000 },
    {
      role: "assistant",
      content: [{ type: "text", text: "pong" }],
      usage: {
        input: 1,
        output: 2,
        cacheRead: 3,
        cacheWrite: 4,
        totalTokens: 10,
        cost: { total: 0.01 },
      },
      timestamp: 1_700_000_001_000,
    },
  ]);

  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.seq, 1);
  assert.equal(entries[0]?.role, "user");
  assert.deepEqual(entries[0]?.message, {
    role: "user",
    content: "ping",
    timestamp: 1_700_000_000_000,
  });
  assert.equal(entries[1]?.seq, 2);
  assert.equal(entries[1]?.role, "assistant");
  assert.equal(entries[1]?.usage?.input, 1);
  assert.equal(entries[1]?.usage?.cost, 0.01);
});

test("keeps server-shaped transcript entries intact", () => {
  const serverEntry = {
    seq: 7,
    ts: "2026-05-06T00:00:00.000Z",
    role: "assistant" as const,
    message: {
      role: "assistant",
      content: [{ type: "text", text: "done" }],
      timestamp: 1_700_000_001_000,
    },
  };

  assert.deepEqual(normalizeTranscriptEntries([serverEntry]), [serverEntry]);
});
