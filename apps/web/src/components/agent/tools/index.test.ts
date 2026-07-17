import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";

import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import { ExecResultView } from "./exec-result-view";
import { getResultFormat, renderCustomResult } from "./index";

// Old transcripts pair toolName "exec" with kind "exec"; new ones use
// "sandbox" for both.
const resultWithKind = (kind: string): AgentStepLog => ({
  step: 1,
  type: "tool_result",
  result: JSON.stringify({
    kind,
    command: "pwd",
    exitCode: 0,
    stdout: "/workspace/project\n",
    stderr: "",
    truncated: false,
    durationMs: 5,
  }),
  timestamp: "2026-07-10T00:00:00.000Z",
});

describe("sandbox result renderer aliases", () => {
  it.each(["sandbox", "exec"])(
    "renders %s results with the terminal-style view",
    (toolName) => {
      const call: AgentStepLog = {
        step: 1,
        type: "tool_call",
        toolName,
        args: { command: "pwd" },
        timestamp: "2026-07-10T00:00:00.000Z",
      };

      const rendered = renderCustomResult(call, resultWithKind(toolName));

      expect(isValidElement(rendered)).toBe(true);
      expect((rendered as ReactElement).type).toBe(ExecResultView);
      expect(getResultFormat(toolName).preserveFormatting).toBe(true);
    },
  );
});
