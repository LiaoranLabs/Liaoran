import assert from "node:assert/strict";
import test from "node:test";

import type { AgentStepLog } from "./timeline.ts";
import { formatCommand } from "./tool-format.ts";

function entry(args: Record<string, unknown>): AgentStepLog {
  return {
    type: "tool_call",
    toolName: "delegate",
    args,
  } as unknown as AgentStepLog;
}

test("delegate renderer prefers title over brief", () => {
  assert.equal(
    formatCommand(entry({ title: "Triage #12", brief: "long brief text" })),
    "Delegate: Triage #12",
  );
});

test("delegate renderer falls back to brief when title is whitespace", () => {
  assert.equal(
    formatCommand(entry({ title: "  ", brief: "do the thing" })),
    "Delegate: do the thing",
  );
});

test("delegate renderer truncates only past 60 chars", () => {
  const b60 = "x".repeat(60);
  const b61 = "x".repeat(61);
  assert.equal(formatCommand(entry({ brief: b60 })), `Delegate: ${b60}`);
  assert.equal(
    formatCommand(entry({ brief: b61 })),
    `Delegate: ${"x".repeat(59)}…`,
  );
});

test("delegate renderer handles missing or non-string args", () => {
  assert.equal(formatCommand(entry({})), "Delegate subtask");
  assert.equal(formatCommand(entry({ brief: 42 })), "Delegate subtask");
});
