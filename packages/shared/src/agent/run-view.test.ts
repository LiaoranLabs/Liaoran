import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UIMessage } from "ai";
import { buildRunView, type BuildRunViewOpts } from "./run-view.ts";

const timestamp = "2026-09-22T12:00:00.000Z";
const opts: BuildRunViewOpts = {
  agentName: "Test agent",
  taskId: "task-1",
  initialWorkspaceBinding: { projectId: null, projectName: null },
};

describe("buildRunView", () => {
  it("shows the final answer after reasoning without requiring a tool call", () => {
    const messages: UIMessage[] = [
      {
        id: "question",
        role: "user",
        parts: [{ type: "text", text: "1+1=?" }],
      },
      {
        id: "answer",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "Simple addition." },
          { type: "text", text: "2" },
        ],
      },
    ];
    const { parts } = buildRunView(messages, () => timestamp, opts);

    assert.deepEqual(
      parts.map((part) => part.kind),
      ["message", "reasoning", "message"],
    );
    assert.equal(parts[0]?.kind === "message" && parts[0].text, "1+1=?");
    assert.equal(
      parts[1]?.kind === "reasoning" && parts[1].text,
      "Simple addition.",
    );
    assert.ok(parts[2]?.kind === "message");
    assert.equal(parts[2].role, "agent");
    assert.equal(parts[2].author, opts.agentName);
    assert.equal(parts[2].text, "2");
    assert.equal(parts[2].timestamp, timestamp);
  });

  it("updates streamed text in place and preserves formatting when restored", () => {
    const states = ["streaming", "streaming", "done"] as const;
    const texts = ["1", "1 + 1 = 2\n", "1 + 1 = 2\n  done\n"];
    const stampKeys = new Set<string>();
    const stamp = (key: string) => {
      stampKeys.add(key);
      return timestamp;
    };
    const rows = texts.map((text, index) => {
      const message: UIMessage = {
        id: "answer",
        role: "assistant",
        parts: [{ type: "text", text, state: states[index] }],
      };
      const { parts } = buildRunView([message], stamp, opts);
      assert.equal(parts.length, 1);
      assert.ok(parts[0]?.kind === "message");
      assert.equal(parts[0].text, text);
      const restored = buildRunView(
        [{ ...message, metadata: { createdAt: timestamp } }],
        () => {
          throw new Error("Persisted messages must use their saved timestamp");
        },
        opts,
      );
      assert.deepEqual(restored.parts, parts);
      return parts[0];
    });

    assert.equal(new Set(rows.map((row) => row.key)).size, 1);
    assert.equal(stampKeys.size, 1);
  });

  it("keeps assistant text and task comments in chronological order", () => {
    const message: UIMessage = {
      id: "answer",
      role: "assistant",
      parts: [
        { type: "text", text: "Checking the task." },
        {
          type: "tool-task_comment",
          toolCallId: "comment-1",
          state: "output-available",
          input: { taskId: "task-1", text: "Task updated." },
          output: { ok: true },
        },
        { type: "step-start" },
        { type: "text", text: "Finished." },
      ],
    };
    const { parts } = buildRunView([message], () => timestamp, opts);
    assert.deepEqual(
      parts.map((part) => part.kind === "message" && part.text),
      ["Checking the task.", "Task updated.", "Finished."],
    );
  });

  it("skips empty assistant text", () => {
    const message: UIMessage = {
      id: "answer",
      role: "assistant",
      parts: [
        { type: "text", text: "" },
        { type: "text", text: " \n\t" },
      ],
    };
    assert.deepEqual(buildRunView([message], () => timestamp, opts).parts, []);
  });
});
