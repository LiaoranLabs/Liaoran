import { describe, expect, it } from "vitest";
import { formatCommand, getResultFormat, shouldFoldByDefault } from "./index";

describe("tool renderer registry", () => {
  it("folds noisy search tool results by default", () => {
    expect(shouldFoldByDefault("glob")).toBe(true);
    expect(shouldFoldByDefault("grep")).toBe(true);
  });

  it("leaves tools without fold metadata expanded by default", () => {
    expect(shouldFoldByDefault("ls")).toBe(false);
  });

  it("formats current GTD task tool commands", () => {
    expect(
      formatCommand({
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "task_view",
        args: { taskId: "12345678-1234-1234-1234-123456789abc" },
      }),
    ).toBe("view task 12345678");

    expect(
      formatCommand({
        step: 2,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "tasks_list",
        args: { status: "next", limit: 10 },
      }),
    ).toBe("list tasks status=next limit=10");
  });

  it("preserves formatting for current GTD tool output", () => {
    expect(getResultFormat("task_view").preserveFormatting).toBe(true);
    expect(getResultFormat("project_view").colorizeLine).toBeTypeOf("function");
  });
});
