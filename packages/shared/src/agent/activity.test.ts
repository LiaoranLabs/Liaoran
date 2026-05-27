import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildActivityTimeline,
  type AgentActivityItem,
  type AgentActivitySourceEntry,
} from "./activity.ts";

function tool(
  key: string,
  toolName: string,
  args: Record<string, unknown>,
  result = "ok",
): AgentActivitySourceEntry {
  return {
    type: "tool",
    key,
    workspaceBinding: { projectId: null, projectName: null },
    call: {
      step: 1,
      type: "tool_call",
      toolName,
      args,
      timestamp: "2026-05-27T00:00:00.000Z",
    },
    result: {
      step: 1,
      type: "tool_result",
      toolName,
      result,
      timestamp: "2026-05-27T00:00:01.000Z",
    },
  };
}

function titles(items: AgentActivityItem[]) {
  return items.map((item) => item.title);
}

describe("buildActivityTimeline", () => {
  it("keeps user and Liaoran messages visible as conversation activity", () => {
    const items = buildActivityTimeline([
      {
        type: "user-bubble",
        key: "user:1",
        text: "Can you organize this?",
        timestamp: "2026-05-27T00:00:00.000Z",
      },
      {
        type: "agent-bubble",
        key: "agent:1",
        text: "I will sort it into the right project.",
        authorName: "Liaoran",
        timestamp: "2026-05-27T00:00:01.000Z",
      },
    ]);

    assert.deepEqual(
      items.map((item) => [item.kind, item.title, item.description]),
      [
        ["user-message", "You", "Can you organize this?"],
        ["agent-message", "Liaoran", "I will sort it into the right project."],
      ],
    );
    assert.equal(items[0].isExpandable, false);
    assert.equal(items[1].isExpandable, false);
  });

  it("groups consecutive low-level context tools into one expandable activity", () => {
    const items = buildActivityTimeline([
      tool("tool:read", "read", { path: "/tmp/task.md" }, "task notes"),
      tool("tool:grep", "grep", { query: "deadline" }, "deadline found"),
      tool("tool:tasks", "tasks_list", { status: "next" }, "2 tasks"),
    ]);

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, "context");
    assert.equal(items[0].title, "Reviewed related context");
    assert.equal(items[0].description, "Checked 3 sources.");
    assert.equal(items[0].isExpandable, true);
    assert.equal(items[0].entries.length, 3);
  });

  it("flushes context groups before important task and file actions", () => {
    const items = buildActivityTimeline([
      tool("tool:read", "read", { path: "/tmp/task.md" }),
      tool(
        "tool:update",
        "task_update",
        { status: "next", projectId: "project-1" },
        "# Task updated\nchanged: status, project",
      ),
      tool("tool:write", "write", { path: "/tmp/report.md" }, "wrote file"),
    ]);

    assert.deepEqual(titles(items), [
      "Reviewed related context",
      "Updated task details",
      "Generated a file",
    ]);
    assert.deepEqual(
      items.map((item) => item.kind),
      ["context", "task-action", "file-action"],
    );
    assert.equal(items[1].isExpandable, true);
    assert.equal(items[2].isExpandable, true);
  });

  it("summarizes task creation, comments, assignment, and delete as visible actions", () => {
    const items = buildActivityTimeline([
      tool("tool:create", "task_create", { title: "Send invoice" }),
      tool("tool:comment", "task_comment", { text: "Please confirm." }),
      tool("tool:assign", "task_assign", { agentId: "agent-1" }),
      tool("tool:delete", "delete", { path: "/tmp/old.md" }),
    ]);

    assert.deepEqual(titles(items), [
      "Created a task",
      "Added a comment",
      "Assigned a task",
      "Deleted a file",
    ]);
  });

  it("keeps tool errors visible instead of hiding them in context groups", () => {
    const items = buildActivityTimeline([
      tool("tool:read", "read", { path: "/tmp/task.md" }),
      tool("tool:grep", "grep", { query: "deadline" }, "ERROR: search failed"),
    ]);

    assert.deepEqual(titles(items), [
      "Reviewed related context",
      "Background step failed",
    ]);
    assert.equal(items[1].kind, "error");
    assert.equal(items[1].description, "Open details for the error output.");
    assert.equal(items[1].entries.length, 1);
  });

  it("uses an expandable fallback for unknown tools", () => {
    const items = buildActivityTimeline([
      tool("tool:unknown", "calendar_lookup", { date: "2026-05-27" }),
    ]);

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, "background");
    assert.equal(items[0].title, "Ran a background step");
    assert.equal(items[0].description, undefined);
    assert.equal(items[0].isExpandable, true);
    assert.equal(items[0].entries[0].key, "tool:unknown");
  });

  it("merges consecutive identical background steps into one expandable activity", () => {
    const items = buildActivityTimeline([
      tool("tool:unknown-1", "calendar_lookup", { date: "2026-05-27" }),
      tool("tool:unknown-2", "weather_lookup", { city: "Seattle" }),
      tool("tool:unknown-3", "clock_lookup", { zone: "UTC" }),
    ]);

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, "background");
    assert.equal(items[0].title, "Ran 3 background steps");
    assert.equal(items[0].isExpandable, true);
    assert.deepEqual(
      items[0].entries.map((entry) => entry.key),
      ["tool:unknown-1", "tool:unknown-2", "tool:unknown-3"],
    );
  });

  it("does not merge background steps across visible activity boundaries", () => {
    const items = buildActivityTimeline([
      tool("tool:unknown-1", "calendar_lookup", { date: "2026-05-27" }),
      tool("tool:read", "read", { path: "/tmp/task.md" }),
      tool("tool:unknown-2", "weather_lookup", { city: "Seattle" }),
    ]);

    assert.deepEqual(titles(items), [
      "Ran a background step",
      "Reviewed related context",
      "Ran a background step",
    ]);
  });

  it("merges consecutive identical task updates into one expandable activity", () => {
    const items = buildActivityTimeline([
      tool("tool:update-1", "task_update", { status: "next" }),
      tool("tool:update-2", "task_update", { priority: "high" }),
      tool("tool:update-3", "task_update", { assignee: "agent-1" }),
    ]);

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, "task-action");
    assert.equal(items[0].title, "Updated task details");
    assert.equal(items[0].description, "3 updates.");
    assert.equal(items[0].isExpandable, true);
    assert.deepEqual(
      items[0].entries.map((entry) => entry.key),
      ["tool:update-1", "tool:update-2", "tool:update-3"],
    );
  });

  it("turns assistant log text into visible activity and hides thinking text", () => {
    const entries: AgentActivitySourceEntry[] = [
      {
        type: "log",
        key: "log:text",
        entry: {
          step: 1,
          type: "text",
          text: "I found the next action.",
          timestamp: "2026-05-27T00:00:00.000Z",
        },
      },
      {
        type: "log",
        key: "log:thinking",
        entry: {
          step: 2,
          type: "thinking",
          text: "private reasoning",
          timestamp: "2026-05-27T00:00:01.000Z",
        },
      },
    ];

    const defaultItems = buildActivityTimeline(entries);
    const namedItems = buildActivityTimeline(entries, { agentName: "Liaoran" });

    assert.deepEqual(titles(defaultItems), ["Assistant"]);
    assert.deepEqual(titles(namedItems), ["Liaoran"]);
    assert.equal(defaultItems[0].description, "I found the next action.");
  });

  it("can preserve full agent message text for terminal feeds", () => {
    const longText = [
      "I checked the relevant notes and found three concrete follow-up items.",
      "1. Confirm the design owner.",
      "2. Update the implementation checklist.",
      "3. Keep the task open until the user explicitly signs off.",
      "This final sentence must remain visible instead of being truncated.",
    ].join("\n");

    const [defaultItem] = buildActivityTimeline([
      {
        type: "log",
        key: "log:long-text",
        entry: {
          step: 1,
          type: "text",
          text: longText,
          timestamp: "2026-05-27T00:00:00.000Z",
        },
      },
    ]);
    const [fullItem] = buildActivityTimeline(
      [
        {
          type: "log",
          key: "log:long-text",
          entry: {
            step: 1,
            type: "text",
            text: longText,
            timestamp: "2026-05-27T00:00:00.000Z",
          },
        },
      ],
      { fullAgentMessages: true },
    );
    const [bubbleItem] = buildActivityTimeline(
      [
        {
          type: "agent-bubble",
          key: "bubble:long-text",
          text: longText,
          authorName: "Liaoran",
          timestamp: "2026-05-27T00:00:00.000Z",
        },
      ],
      { fullAgentMessages: true },
    );

    assert.notEqual(defaultItem.description, longText);
    assert.equal(fullItem.description, longText);
    assert.equal(bubbleItem.description, longText);
  });

  it("turns direct log errors into expandable run error activity", () => {
    const items = buildActivityTimeline([
      {
        type: "log",
        key: "log:error",
        entry: {
          step: 1,
          type: "error",
          text: "Failed\n\n  to run the step.",
          timestamp: "2026-05-27T00:00:00.000Z",
        },
      },
    ]);

    assert.equal(items.length, 1);
    assert.equal(items[0].kind, "error");
    assert.equal(items[0].tone, "danger");
    assert.equal(items[0].title, "Run error");
    assert.equal(items[0].description, "Failed to run the step.");
    assert.equal(items[0].isExpandable, true);
    assert.equal(items[0].entries[0].key, "log:error");
  });
});
