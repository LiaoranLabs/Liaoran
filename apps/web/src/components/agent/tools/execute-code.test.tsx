import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import { renderer } from "./execute-code";

function makeCall(overrides: Partial<AgentStepLog> = {}): AgentStepLog {
  return {
    step: 1,
    type: "tool_call",
    timestamp: "2026-04-21T10:00:00.000Z",
    toolName: "execute_code",
    args: {
      language: "python",
      code: "print('hello')",
    },
    ...overrides,
  };
}

function makeResult(result: string): AgentStepLog {
  return {
    step: 1,
    type: "tool_result",
    timestamp: "2026-04-21T10:00:01.000Z",
    toolName: "execute_code",
    result,
  };
}

describe("execute_code renderer", () => {
  it("shows failure exit code and stderr details alongside the code block", () => {
    const node = renderer.renderResult?.(
      makeCall({
        args: {
          language: "python",
          code: "raise RuntimeError('boom')",
        },
      }),
      makeResult([
        "Status: error",
        "Duration: 0.1s",
        "Exit code: 1",
        "",
        "--- stderr ---",
        "Traceback (most recent call last):",
        "RuntimeError: boom",
      ].join("\n")),
    );

    expect(node).not.toBeNull();

    const markup = renderToStaticMarkup(<>{node}</>);

    expect(markup).toContain("python");
    expect(markup).toContain("raise RuntimeError(");
    expect(markup).toContain("&#x27;boom&#x27;");
    expect(markup).toContain("Failed");
    expect(markup).toContain("Exit code: 1");
    expect(markup).toContain("Traceback (most recent call last):");
    expect(markup).toContain("RuntimeError: boom");
  });

  it("does not show a failure panel for successful runs", () => {
    const node = renderer.renderResult?.(
      makeCall(),
      makeResult([
        "Status: success",
        "Duration: 0.1s",
        "Exit code: 0",
        "",
        "--- stdout ---",
        "hello",
      ].join("\n")),
    );

    expect(node).not.toBeNull();

    const markup = renderToStaticMarkup(<>{node}</>);

    expect(markup).toContain("print(&#x27;hello&#x27;)");
    expect(markup).not.toContain("Exit code: 0");
    expect(markup).not.toContain("Failed");
    expect(markup).not.toContain("hello</pre>");
  });
});
