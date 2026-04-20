import { describe, expect, it } from "vitest";

import type { AgentStepLog } from "@/hooks/use-agents";
import { buildFeedEntries } from "./agent-task-log-feed.helpers";

function makeLog(overrides: Partial<AgentStepLog>): AgentStepLog {
  return {
    step: overrides.step ?? 1,
    type: overrides.type ?? "text",
    timestamp: overrides.timestamp ?? "2026-04-20T10:00:00.000Z",
    toolName: overrides.toolName,
    args: overrides.args,
    result: overrides.result,
    text: overrides.text,
  };
}

describe("agent task log feed helpers", () => {
  it("merges stored and live logs so late websocket tool results stay with their tool call", () => {
    const storedLogs: AgentStepLog[] = [
      makeLog({
        step: 1,
        type: "tool_call",
        toolName: "board_view",
        timestamp: "2026-04-20T10:00:00.000Z",
      }),
      makeLog({
        step: 2,
        type: "text",
        text: "Done reading the board.",
        timestamp: "2026-04-20T10:00:02.000Z",
      }),
    ];
    const liveLogs: AgentStepLog[] = [
      makeLog({
        step: 1,
        type: "tool_result",
        toolName: "board_view",
        result: "Board: 4 lists",
        timestamp: "2026-04-20T10:00:01.000Z",
      }),
    ];

    const entries = buildFeedEntries(storedLogs, liveLogs);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      type: "tool",
      call: { step: 1, toolName: "board_view" },
      result: { step: 1, result: "Board: 4 lists" },
    });
    expect(entries[1]).toMatchObject({
      type: "log",
      entry: { step: 2, text: "Done reading the board." },
    });
  });

  it("sorts merged logs chronologically before grouping so earlier tool calls do not render at the end", () => {
    const storedLogs: AgentStepLog[] = [
      makeLog({
        step: 2,
        type: "text",
        text: "Follow-up text",
        timestamp: "2026-04-20T10:00:02.000Z",
      }),
      makeLog({
        step: 1,
        type: "tool_call",
        toolName: "file_read",
        timestamp: "2026-04-20T10:00:00.000Z",
      }),
    ];
    const liveLogs: AgentStepLog[] = [
      makeLog({
        step: 1,
        type: "tool_result",
        toolName: "file_read",
        result: "import x from 'y'",
        timestamp: "2026-04-20T10:00:01.000Z",
      }),
    ];

    const entries = buildFeedEntries(storedLogs, liveLogs);

    expect(entries.map((entry) => entry.type === "tool" ? `tool:${entry.call.step}` : `log:${entry.entry.step}`)).toEqual([
      "tool:1",
      "log:2",
    ]);
  });
});
