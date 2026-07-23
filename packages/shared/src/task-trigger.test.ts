import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TaskTriggerSchema } from "./schemas/index.ts";
import {
  matchesTriggerCondition,
  taskCanTriggerAutomations,
} from "./task-trigger.ts";

function candidate(
  overrides: Partial<Parameters<typeof matchesTriggerCondition>[0]> = {},
): Parameters<typeof matchesTriggerCondition>[0] {
  return {
    kind: "user",
    status: "inbox",
    projectId: null,
    priority: null,
    dueDate: null,
    description: null,
    labels: [],
    trigger: null,
    ...overrides,
  };
}

describe("matchesTriggerCondition", () => {
  it("matches everything when the condition is absent", () => {
    assert.equal(matchesTriggerCondition(candidate(), undefined), true);
    assert.equal(matchesTriggerCondition(candidate(), null), true);
    assert.equal(matchesTriggerCondition(candidate(), {}), true);
  });

  it("ANDs present fields; omitted fields are don't-care", () => {
    const task = candidate({ status: "inbox", projectId: "p1" });
    assert.equal(
      matchesTriggerCondition(task, { status: "inbox", projectId: "p1" }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(task, { status: "inbox", projectId: "p2" }),
      false,
    );
    assert.equal(matchesTriggerCondition(task, { status: "next" }), false);
  });

  it("treats null as must-be-empty on nullable fields", () => {
    assert.equal(
      matchesTriggerCondition(candidate({ projectId: null }), {
        projectId: null,
      }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(candidate({ projectId: "p1" }), {
        projectId: null,
      }),
      false,
    );
    assert.equal(
      matchesTriggerCondition(candidate({ priority: "high" }), {
        priority: null,
      }),
      false,
    );
  });

  it("checks emptiness for due date and description", () => {
    const bare = candidate();
    assert.equal(matchesTriggerCondition(bare, { hasDueDate: false }), true);
    assert.equal(matchesTriggerCondition(bare, { hasDueDate: true }), false);
    assert.equal(
      matchesTriggerCondition(candidate({ dueDate: new Date() }), {
        hasDueDate: true,
      }),
      true,
    );
    // Whitespace-only descriptions count as empty.
    assert.equal(
      matchesTriggerCondition(candidate({ description: "  " }), {
        hasDescription: false,
      }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(candidate({ description: "notes" }), {
        hasDescription: true,
      }),
      true,
    );
  });

  it("matches labels with list-filter semantics", () => {
    const labeled = candidate({
      labels: [
        { name: "errand", kind: "label", createdAt: new Date(), updatedAt: new Date() },
        { name: "home", kind: "context", createdAt: new Date(), updatedAt: new Date() },
      ],
    });
    // Case-insensitive, like matchesTaskLabels.
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "errand" }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "Errand" }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "work" }),
      false,
    );
    // "@name" targets context labels; a plain name never matches a
    // context, like the separate label/context filters.
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "@home" }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "@Home" }),
      true,
    );
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "home" }),
      false,
    );
    assert.equal(
      matchesTriggerCondition(labeled, { labelIncludes: "@errand" }),
      false,
    );
  });
});

describe("taskCanTriggerAutomations", () => {
  it("only user-created tasks without their own trigger qualify", () => {
    assert.equal(
      taskCanTriggerAutomations({ kind: "user", trigger: null }),
      true,
    );
    assert.equal(
      taskCanTriggerAutomations({ kind: "agent", trigger: null }),
      false,
    );
    assert.equal(
      taskCanTriggerAutomations({
        kind: "user",
        trigger: { event: "task.created" },
      }),
      false,
    );
  });
});

describe("TaskTriggerSchema", () => {
  it("accepts the documented shape and rejects unknown keys", () => {
    assert.equal(
      TaskTriggerSchema.safeParse({
        event: "task.created",
        condition: { status: "inbox", hasDueDate: false },
      }).success,
      true,
    );
    assert.equal(
      TaskTriggerSchema.safeParse({ event: "task.updated" }).success,
      false,
    );
    assert.equal(
      TaskTriggerSchema.safeParse({
        event: "task.created",
        condition: { script: "rm -rf" },
      }).success,
      false,
    );
  });
});
