import { describe, expect, it } from "vitest";
import {
  AskAiInput,
  taskLiaoranStatusGate,
} from "../src/routes/auto-liaoran";
import tasksRouteSource from "../src/routes/tasks.ts?raw";

describe("Auto Liaoran ask-ai source gate", () => {
  it("keeps legacy source-less ask-ai inbox-only", () => {
    expect(taskLiaoranStatusGate("inbox", undefined)).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("next", undefined)).toEqual({
      ok: false,
      code: "not_inbox",
      message:
        "Liaoran can only help from task detail while the task is still in Inbox.",
    });
  });

  it("allows explicit task-detail Liaoran processing on any existing task", () => {
    expect(taskLiaoranStatusGate("inbox", "task-detail")).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("next", "task-detail")).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("in_progress", "task-detail")).toEqual({
      ok: true,
    });
    expect(taskLiaoranStatusGate("done", "task-detail")).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("archived", "task-detail")).toEqual({
      ok: true,
    });
  });

  it("allows create-time Auto Liaoran on open tasks", () => {
    expect(taskLiaoranStatusGate("inbox", "auto-create")).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("next", "auto-create")).toEqual({ ok: true });
    expect(taskLiaoranStatusGate("in_progress", "auto-create")).toEqual({
      ok: true,
    });
  });

  it("rejects create-time Auto Liaoran on terminal tasks", () => {
    expect(taskLiaoranStatusGate("done", "auto-create")).toEqual({
      ok: false,
      code: "closed_task",
      message: "Liaoran can only start on open tasks.",
    });
    expect(taskLiaoranStatusGate("archived", "auto-create")).toEqual({
      ok: false,
      code: "closed_task",
      message: "Liaoran can only start on open tasks.",
    });
  });

  it("parses only the supported source value", () => {
    expect(AskAiInput.parse({})).toEqual({});
    expect(AskAiInput.parse({ source: "auto-create" })).toEqual({
      source: "auto-create",
    });
    expect(AskAiInput.parse({ source: "task-detail" })).toEqual({
      source: "task-detail",
    });
    expect(
      AskAiInput.parse({
        source: "task-detail",
        triggerCommentId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toEqual({
      source: "task-detail",
      triggerCommentId: "11111111-1111-4111-8111-111111111111",
    });
    expect(() => AskAiInput.parse({ source: "system" })).toThrow();
  });

  it("wires /ask-ai through the source gate", () => {
    expect(tasksRouteSource).toContain('tasksRouter.post("/:taskId/ask-ai"');
    expect(tasksRouteSource).toContain('zValidator("json", AskAiInput)');
    expect(tasksRouteSource).toContain(
      "taskLiaoranStatusGate(task.status, input.source)",
    );
  });
});
