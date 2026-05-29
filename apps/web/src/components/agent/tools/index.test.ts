import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatCommand,
  getResultFormat,
  renderCustomResult,
  shouldFoldByDefault,
} from "./index";

describe("tool renderer registry", () => {
  it("folds noisy search tool results by default", () => {
    expect(shouldFoldByDefault("find")).toBe(true);
    expect(shouldFoldByDefault("grep")).toBe(true);
  });

  it("leaves tools without fold metadata expanded by default", () => {
    expect(shouldFoldByDefault("list")).toBe(false);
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
    ).toBe("View task 12345678");

    expect(
      formatCommand({
        step: 2,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "tasks_list",
        args: { status: "next", limit: 10 },
      }),
    ).toBe("List tasks · Status: next · Limit: 10");

    expect(
      formatCommand({
        step: 3,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "tasks_list",
        args: { view: "available" },
      }),
    ).toBe("List tasks · View: available");
  });

  it("preserves formatting for current GTD tool output", () => {
    expect(getResultFormat("task_view").preserveFormatting).toBe(true);
  });

  it("renders task_view results as human-readable task details", () => {
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "task_view",
        args: {},
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "task_view",
        result: [
          "# Improve GTD workflow",
          "id: 12345678-1234-1234-1234-123456789abc",
          "status: in_progress",
          "priority: high",
          "",
          "## Description",
          "Make the agent terminal easier to read.",
          "",
          "## Comments (1 total, showing latest 1)",
          "- [2026-05-01 18:00] zweb: Looks confusing today.",
        ].join("\n"),
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Task details");
    expect(markup).toContain("Improve GTD workflow");
    expect(markup).toContain("in progress");
    expect(markup).toContain("Make the agent terminal easier to read.");
    expect(markup).toContain("zweb");
    expect(markup).toContain("2026-05-01 18:00");
  });

  it("renders tasks_list results as readable task rows", () => {
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "tasks_list",
        args: { status: "next" },
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "tasks_list",
        result: [
          "# Tasks (status=next) — 1 of 1 total",
          "- [next] abcdef12-1111-2222-3333-abcdefabcdef — Tune GTD renderer proj:12345678 due:2026-05-02 p:high",
        ].join("\n"),
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Tasks (status=next)");
    expect(markup).toContain("Tune GTD renderer");
    expect(markup).toContain("Priority: high");
    expect(markup).toContain("Due: 2026-05-02");
  });

  it("renders projects_list rows that include workspace dirs", () => {
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "projects_list",
        args: {},
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "projects_list",
        result: [
          "# Projects (2)",
          "- 12345678-1111-2222-3333-123456789abc (/work/alpha) — Alpha project — First description",
          "- 87654321-1111-2222-3333-123456789abc (/work/beta) — Beta project [archived]",
        ].join("\n"),
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Projects (2)");
    expect(markup).toContain("Alpha project");
    expect(markup).toContain("/work/alpha");
    expect(markup).toContain("First description");
    expect(markup).toContain("Beta project");
    expect(markup).toContain("archived");
    expect(markup).not.toContain("No projects to show.");
  });

  it("renders task_update results with actual changed values", () => {
    const fullDescription = `${"Preserve the complete update handoff. ".repeat(5)}final description detail`;
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "task_update",
        args: {
          status: "next",
          priority: "high",
          contexts: ["@computer"],
          description: `first line\n${fullDescription}`,
        },
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "task_update",
        result: [
          "# Task updated",
          "id: abcdef12-1111-2222-3333-abcdefabcdef",
          "title: Tune GTD renderer",
          "status: next",
          "changed: status, priority, contexts, description",
          "",
          "## Changes",
          "- Status: inbox → next",
          "- Priority: (none) → high",
          "- Contexts: (none) → @computer",
          `- Description: (none) → first line\\n${fullDescription}`,
        ].join("\n"),
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Tune GTD renderer");
    expect(markup).toContain("inbox");
    expect(markup).toContain("next");
    expect(markup).toContain("Priority");
    expect(markup).toContain("high");
    expect(markup).toContain("@computer");
    expect(markup).toContain("final description detail");
    expect(markup).not.toContain("…");
  });

  it("uses task_update call args to enrich legacy update results", () => {
    const blockerReason = `${"Waiting on API key and preserving the whole handoff. ".repeat(5)}final unblock detail`;
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "task_update",
        args: { status: "blocked", blockerReason },
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "task_update",
        result:
          "Updated task abcdef12-1111-2222-3333-abcdefabcdef. Fields changed: status, blockerReason. New status: blocked.",
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Task updated");
    expect(markup).toContain("Status");
    expect(markup).toContain("blocked");
    expect(markup).toContain("Blocker");
    expect(markup).toContain("final unblock detail");
    expect(markup).not.toContain("…");
  });

  it("renders task_comment results with target, author, and full comment text", () => {
    const fullComment = `Could you confirm the intended project?\n${"Keep the complete clarification note. ".repeat(5)}final comment detail`;
    const node = renderCustomResult(
      {
        step: 1,
        type: "tool_call",
        timestamp: "2026-05-01T00:00:00.000Z",
        toolName: "task_comment",
        args: {
          taskId: "abcdef12-1111-2222-3333-abcdefabcdef",
          text: fullComment,
        },
      },
      {
        step: 1,
        type: "tool_result",
        timestamp: "2026-05-01T00:00:01.000Z",
        toolName: "task_comment",
        result: [
          "# Comment posted",
          "taskId: abcdef12-1111-2222-3333-abcdefabcdef",
          "title: Clarify inbox capture",
          "commentId: comment-123",
          "author: Liaoran",
          "authorId: agent-456",
          "createdAt: 2026-05-02T01:00:00.000Z",
          "",
          "## Comment",
          fullComment,
        ].join("\n"),
      },
    );

    const markup = renderToStaticMarkup(node as any);

    expect(markup).toContain("Comment posted");
    expect(markup).toContain("Clarify inbox capture");
    expect(markup).toContain("Liaoran");
    expect(markup).toContain("comment-123");
    expect(markup).toContain("2026-05-02T01:00:00.000Z");
    expect(markup).toContain("Could you confirm the intended project?");
    expect(markup).toContain("final comment detail");
    expect(markup).not.toContain("…");
  });
});
