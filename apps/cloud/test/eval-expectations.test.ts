import { describe, expect, it } from "vitest";

import {
  evaluateExpectations,
  type EvalRunRecord,
  type EvalTaskState,
} from "./evals/expectations";

const base: EvalTaskState = {
  title: "Sample",
  status: "next",
  priority: null,
  dueDate: null,
  time: null,
  timezone: "Asia/Shanghai",
  description: null,
  projectId: null,
};

function record(overrides: Partial<EvalRunRecord> = {}): EvalRunRecord {
  return {
    now: "2026-10-13T07:00:00Z",
    timezone: "Asia/Shanghai",
    refIds: { t1: "id-1", t2: "id-2", t3: "id-3" },
    toolCalls: [],
    reply: "",
    initialTasks: { t1: base, t2: base },
    tasks: { t1: base, t2: base },
    comments: [],
    ...overrides,
  };
}

function failures(...args: Parameters<typeof evaluateExpectations>) {
  return evaluateExpectations(...args)
    .filter((result) => !result.pass)
    .map((result) => result.name);
}

describe("agent eval expectations", () => {
  it("checks a due date in the user's local calendar", () => {
    const due = {
      ...base,
      dueDate: "2026-10-14T07:00:00.000Z",
      time: "15:00",
    };
    const run = record({ tasks: { t1: due, t2: base } });
    expect(
      failures({ tasks: [{ ref: "t1", dueDate: { days: 1, time: "15:00" } }] }, run),
    ).toEqual([]);
    expect(
      failures({ tasks: [{ ref: "t1", dueDate: { days: 2 } }] }, run),
    ).toEqual(["task t1 is due 2026-10-15"]);
    expect(failures({ tasks: [{ ref: "t2", dueDate: null }] }, run)).toEqual([]);
  });

  it("flags changes to tasks the case did not expect to change", () => {
    const run = record({ tasks: { t1: base, t2: { ...base, status: "done" } } });
    expect(
      failures({ tasks: [{ ref: "t1", status: "next" }], otherTasksUnchanged: true }, run),
    ).toEqual(["task t2 is unchanged"]);
  });

  it("checks tool calls, agent comments and the reply", () => {
    const run = record({
      toolCalls: [{ name: "task_comment", input: {} }],
      comments: [
        { taskRef: "t1", text: "请先确认", byAgent: true },
        { taskRef: "t1", text: "发吧", byAgent: false },
      ],
      reply: "先做 id-1，再做 id-2 和 id-3",
    });
    expect(
      failures(
        {
          toolsMustCall: ["task_comment"],
          toolsMustNotCall: ["memory_save"],
          comments: { on: "t1", minCount: 1, maxCount: 1, mustContainAny: ["确认"] },
          reply: { mustMentionRefs: ["t1"], maxMentionedTasks: 2 },
        },
        run,
      ),
    ).toEqual(["reply mentions ≤ 2 tasks"]);
    expect(failures({ reply: { empty: true } }, run)).toEqual([
      "final reply is empty",
    ]);
  });
});
