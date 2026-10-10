import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDecisionInput } from "../../src/lib/decision.ts";

test("decision input excludes workspace tasks while preserving the task's context", () => {
  const context = {
    task: { id: "scheduled", title: "Check the release" },
    relatedTasks: [{ id: "dependency", status: "done" }],
    taskComments: [{ text: "Wait for approval" }],
    changes: { tasks: [{ record_id: "changed" }] },
  };
  const state = Object.freeze({
    ...context,
    tasks: [{ id: "unrelated", title: "Another scheduled task" }],
    dueBeforeNextOccurrence: ["unrelated"],
  });
  const input = buildDecisionInput(state);
  assert.deepEqual(input.state, context);
  assert.equal(state.tasks.length, 1);
  assert.deepEqual(
    buildDecisionInput({
      ...state,
      tasks: [{ id: "other", title: "Different workspace task" }],
      dueBeforeNextOccurrence: ["other"],
    }),
    input,
  );
});
