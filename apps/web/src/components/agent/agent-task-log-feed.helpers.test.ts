import { describe, expect, it } from "vitest";

import type { AgentStepLog } from "@/hooks/use-agents";
import { mergeAgentTaskLogs } from "./agent-task-log-feed.helpers";

const baseLog = (overrides: Partial<AgentStepLog>): AgentStepLog => ({
  step: 1,
  type: "text",
  timestamp: "2026-04-15T07:00:00.000Z",
  text: "hello",
  ...overrides,
});

describe("mergeAgentTaskLogs", () => {
  it("keeps live entries when the polled payload lags behind", () => {
    const stored = [
      baseLog({ step: 1, timestamp: "2026-04-15T07:00:00.000Z", text: "first" }),
    ];
    const live = [
      baseLog({ step: 1, timestamp: "2026-04-15T07:00:00.000Z", text: "first" }),
      baseLog({ step: 2, timestamp: "2026-04-15T07:00:01.000Z", text: "second" }),
    ];

    expect(mergeAgentTaskLogs(stored, live)).toEqual(live);
  });

  it("keeps stored history when the live store is empty", () => {
    const stored = [
      baseLog({ step: 1, timestamp: "2026-04-15T07:00:00.000Z", text: "first" }),
      baseLog({ step: 2, timestamp: "2026-04-15T07:00:01.000Z", text: "second" }),
    ];

    expect(mergeAgentTaskLogs(stored, [])).toEqual(stored);
  });

  it("deduplicates overlapping stored and live entries without dropping order", () => {
    const sharedCall = baseLog({
      step: 1,
      type: "tool_call",
      toolName: "board_view",
      timestamp: "2026-04-15T07:00:00.000Z",
      args: { boardId: "abc" },
      text: undefined,
    });
    const sharedResult = baseLog({
      step: 2,
      type: "tool_result",
      toolName: "board_view",
      timestamp: "2026-04-15T07:00:01.000Z",
      result: "ok",
      text: undefined,
    });

    expect(mergeAgentTaskLogs([sharedCall, sharedResult], [sharedCall, sharedResult])).toEqual([
      sharedCall,
      sharedResult,
    ]);
  });
});
