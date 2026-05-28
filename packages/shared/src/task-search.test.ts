import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import { taskMatchesSearch } from "./task-search.ts";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task",
    title: "Task",
    status: "next",
    contexts: null,
    labels: [],
    projectId: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("taskMatchesSearch", () => {
  it("matches the web task search fields", () => {
    const projectMap = new Map([["p1", { name: "Launch Project" }]]);
    const labelEpoch = new Date("2026-05-01T00:00:00Z");
    const cases = [
      makeTask({ title: "Buy milk" }),
      makeTask({ projectId: "p1" }),
      makeTask({
        contexts: JSON.stringify(["home"]) as unknown as Task["contexts"],
      }),
      makeTask({
        labels: [
          {
            name: "errand",
            kind: "label",
            color: null,
            createdAt: labelEpoch,
            updatedAt: labelEpoch,
          },
        ],
      }),
    ];

    assert.equal(taskMatchesSearch(cases[0], " MILK "), true);
    assert.equal(
      taskMatchesSearch(cases[1], "launch", { projectsById: projectMap }),
      true,
    );
    assert.equal(taskMatchesSearch(cases[2], "@home"), true);
    assert.equal(taskMatchesSearch(cases[3], "errand"), true);
  });

  it("does not search task descriptions", () => {
    const task = makeTask({ description: "Needle appears only here" });

    assert.equal(taskMatchesSearch(task, "needle"), false);
  });
});
