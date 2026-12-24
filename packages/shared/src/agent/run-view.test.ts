import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UIMessage } from "ai";
import {
  buildRunView,
  groupCodeSteps,
  runHeaderSegments,
  type BuildRunViewOpts,
} from "./run-view.ts";
import { formatStepRange, formatStepTimestamp } from "./timeline.ts";

const timestamp = "2026-09-22T12:00:00.000Z";
const opts: BuildRunViewOpts = {
  agentName: "Test agent",
  taskId: "task-1",
};

describe("terminal timestamps", () => {
  it("keeps the local calendar date when a run crosses midnight", () => {
    const start = new Date(2026, 11, 31, 23, 59, 58).toISOString();
    const end = new Date(2027, 0, 1, 0, 0, 3).toISOString();
    assert.equal(formatStepTimestamp(start), "2026-12-31 23:59:58");
    assert.equal(formatStepTimestamp(end), "2027-01-01 00:00:03");
    assert.equal(
      formatStepRange([{ timestamp: start }, { timestamp: end }]),
      "2026-12-31 23:59:58 – 2027-01-01 00:00:03",
    );
    assert.equal(
      formatStepTimestamp(end, { seconds: false }),
      "2027-01-01 00:00",
    );
    assert.deepEqual(
      runHeaderSegments({ startedAt: start, completedAt: end }),
      ["started 2026-12-31 23:59:58", "5s"],
    );
  });

  it("omits repeated dates and identical times in a range", () => {
    const start = { timestamp: new Date(2026, 8, 2, 8, 7, 6).toISOString() };
    const end = { timestamp: new Date(2026, 8, 2, 8, 8, 5).toISOString() };
    assert.equal(
      formatStepRange([start, end]),
      "2026-09-02 08:07:06 – 08:08:05",
    );
    assert.equal(formatStepRange([start, start]), "2026-09-02 08:07:06");
    assert.equal(formatStepRange([]), "");
  });

  it("falls back to the creation date when the start time is invalid", () => {
    const createdAt = new Date(2026, 8, 2, 8, 7, 6).toISOString();
    assert.deepEqual(runHeaderSegments({ startedAt: "invalid", createdAt }), [
      "started 2026-09-02 08:07:06",
    ]);
    assert.equal(formatStepTimestamp("invalid"), "");
    assert.deepEqual(runHeaderSegments({}), []);
  });
});

describe("buildRunView", () => {
  it("groups only adjacent successful code calls and keeps other steps in order", () => {
    function step(
      id: string,
      output?: unknown,
      toolName = "execute_code",
    ): UIMessage {
      const tool = {
        type: "dynamic-tool" as const,
        toolName,
        toolCallId: id,
        input: { title: id, code: "return 42" },
      };
      return {
        id,
        role: "assistant",
        parts: [
          output === undefined
            ? { ...tool, state: "input-available" }
            : { ...tool, state: "output-available", output },
        ],
      };
    }
    const success = { ok: true, data: { exitCode: 0 } };
    const messages: UIMessage[] = [
      step("first", success),
      {
        id: "thinking",
        role: "assistant",
        parts: [{ type: "reasoning", text: "Checking" }],
      },
      step("second", success),
      step("third", success),
      step("fourth", success),
      step("failed", { ok: true, data: { exitCode: 1 } }),
      step("retry", success),
      step("read", success, "read"),
      step("fifth", success),
      {
        id: "update",
        role: "assistant",
        parts: [{ type: "text", text: "Progress" }],
      },
      step("sixth", success),
      step("gate", "[plan-upgrade-required] feature=codeExecution"),
      step("running"),
    ];
    const turn = buildRunView(messages, () => timestamp, opts).turns[0];
    const rows = groupCodeSteps(turn.parts);
    const group = rows[2];
    assert.ok(group.kind === "code-group");
    assert.equal(group.parts.length, 3);
    assert.equal(group.key, turn.parts[2].key);
    assert.deepEqual(
      rows.flatMap((part) =>
        part.kind === "code-group" ? part.parts : [part],
      ),
      turn.parts,
    );
    assert.deepEqual(
      rows.map((part) => (part.kind === "tool" ? part.status : part.kind)),
      [
        "done",
        "reasoning",
        "code-group",
        "error",
        "done",
        "done",
        "done",
        "message",
        "done",
        "error",
        "running",
      ],
    );
  });

  it("retains failed tool payloads as separate steps", () => {
    for (const output of [
      "[plan-upgrade-required] feature=codeExecution\nUpgrade required",
      {
        ok: false,
        data: null,
        error: { code: "not_found", message: "Missing file" },
      },
      { ok: true, data: { error: "Missing file" } },
      { ok: true, data: { stdout: "", stderr: "Failed", exitCode: 1 } },
    ]) {
      const message: UIMessage = {
        id: "failed-tool",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "bash",
            toolCallId: "call",
            state: "output-available",
            input: {},
            output,
          },
        ],
      };
      const turn = buildRunView([message], () => timestamp, opts).turns[0];
      const part = turn.parts[0];
      assert.ok(part.kind === "tool");
      assert.equal(part.status, "error");
      if (typeof output === "string") assert.equal(part.result, output);
      else assert.deepEqual(JSON.parse(part.result!), output);
      assert.deepEqual(groupCodeSteps(turn.parts), [part]);
    }
  });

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
    const parts = buildRunView(messages, () => timestamp, opts).turns[0].parts;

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
      const parts = buildRunView([message], stamp, opts).turns[0].parts;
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
      assert.deepEqual(restored.turns[0].parts, parts);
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
    const parts = buildRunView([message], () => timestamp, opts).turns[0].parts;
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
    assert.deepEqual(
      buildRunView([message], () => timestamp, opts).turns[0].parts,
      [],
    );
  });

  it("groups multiple assistant messages under the input that started them", () => {
    const messages: UIMessage[] = [
      {
        id: "question",
        role: "user",
        parts: [{ type: "text", text: "Research this" }],
      },
      {
        id: "first",
        role: "assistant",
        parts: [{ type: "reasoning", text: "Checking" }],
      },
      {
        id: "second",
        role: "assistant",
        parts: [{ type: "text", text: "Result" }],
      },
      {
        id: "follow-up",
        role: "user",
        parts: [{ type: "text", text: "Continue" }],
      },
      {
        id: "third",
        role: "assistant",
        parts: [{ type: "text", text: "More" }],
      },
    ];
    const view = buildRunView(messages, () => timestamp, opts);

    assert.deepEqual(
      view.turns.map((turn) => turn.key),
      ["turn:question", "turn:follow-up"],
    );
    assert.deepEqual(
      view.turns.map((turn) => turn.parts.length),
      [3, 2],
    );
  });

  it("retains hidden scheduled inputs as distinct execution boundaries", () => {
    const messages: UIMessage[] = [
      {
        id: "schedule-1",
        role: "user",
        metadata: { brief: true },
        parts: [{ type: "text", text: "Internal brief" }],
      },
      {
        id: "answer-1",
        role: "assistant",
        parts: [{ type: "text", text: "First result" }],
      },
      {
        id: "schedule-2",
        role: "user",
        metadata: { brief: true },
        parts: [{ type: "text", text: "Next brief" }],
      },
    ];
    const view = buildRunView(messages, () => timestamp, opts);

    assert.deepEqual(
      view.turns.map((turn) => turn.key),
      ["turn:schedule-1", "turn:schedule-2"],
    );
    assert.equal(view.turns[0].parts.length, 1);
    assert.equal(view.turns[1].parts.length, 0);
  });

  it("keeps a partial historical turn separate from later inputs", () => {
    const messages: UIMessage[] = [
      {
        id: "historical",
        role: "assistant",
        parts: [{ type: "text", text: "Earlier result" }],
      },
      {
        id: "question",
        role: "user",
        parts: [{ type: "text", text: "Next question" }],
      },
    ];
    const view = buildRunView(messages, () => timestamp, opts);

    assert.deepEqual(
      view.turns.map((turn) => turn.key),
      ["turn:historical", "turn:question"],
    );
    assert.equal(view.turns[0].parts.length, 1);
    assert.equal(view.turns[1].parts.length, 1);
  });
});
