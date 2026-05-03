import type { Task } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { applyFilters } from "./task-filters";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: null,
    contexts: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energy: null,
    coachLastRunId: null,
    coachLastTouchedAt: null,
    coachReviewedAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  } as Task;
}

describe("applyFilters", () => {
  const now = new Date("2026-05-03T12:00:00Z");

  it("returns all tasks when no scope or user filters are set", () => {
    const tasks = [makeTask({ id: "a" }), makeTask({ id: "b" })];
    expect(applyFilters(tasks, {}, {}, now)).toHaveLength(2);
  });

  it("applies user search across title", () => {
    const tasks = [
      makeTask({ id: "a", title: "Buy milk" }),
      makeTask({ id: "b", title: "Read book" }),
    ];
    const out = applyFilters(tasks, {}, { search: "milk" }, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies user status filter", () => {
    const tasks = [
      makeTask({ id: "a", status: "next" }),
      makeTask({ id: "b", status: "done" }),
    ];
    const out = applyFilters(tasks, {}, { statuses: ["next"] }, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies user priority filter (drops tasks without priority)", () => {
    const tasks = [
      makeTask({ id: "a", priority: "high" }),
      makeTask({ id: "b", priority: null }),
    ];
    const out = applyFilters(tasks, {}, { priorities: ["high"] }, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies user project filter with 'none' for nullable", () => {
    const tasks = [
      makeTask({ id: "a", projectId: "p1" }),
      makeTask({ id: "b", projectId: null }),
    ];
    expect(
      applyFilters(tasks, {}, { projectIds: ["p1"] }, now).map((t) => t.id),
    ).toEqual(["a"]);
    expect(
      applyFilters(tasks, {}, { projectIds: ["none"] }, now).map((t) => t.id),
    ).toEqual(["b"]);
  });

  it("applies lockedScope.projectId before user filters", () => {
    const tasks = [
      makeTask({ id: "a", projectId: "p1", title: "Buy milk" }),
      makeTask({ id: "b", projectId: "p2", title: "Buy milk" }),
    ];
    const out = applyFilters(
      tasks,
      { projectId: "p1" },
      { search: "milk" },
      now,
    );
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies lockedScope.dueDateBefore='endOfToday'", () => {
    // Use local-time constructors so the test is timezone-independent.
    // `now` is local noon; cutoff (endOfDay) lands on local 23:59:59.
    const localNow = new Date(2026, 4, 3, 12); // May 3, noon, local
    const tasks = [
      makeTask({ id: "yesterday", dueDate: new Date(2026, 4, 2, 8) }),
      makeTask({ id: "today", dueDate: new Date(2026, 4, 3, 20) }),
      makeTask({ id: "tomorrow", dueDate: new Date(2026, 4, 4, 8) }),
      makeTask({ id: "noDate", dueDate: null }),
    ];
    const out = applyFilters(
      tasks,
      { dueDateBefore: "endOfToday" },
      {},
      localNow,
    );
    expect(out.map((t) => t.id).sort()).toEqual(["today", "yesterday"]);
  });

  it("locked scope does NOT constrain archived/done — user Status filter does", () => {
    const tasks = [
      makeTask({ id: "a", projectId: "p1", status: "done" }),
      makeTask({ id: "b", projectId: "p1", status: "next" }),
    ];
    // No user status filter → both included.
    expect(
      applyFilters(tasks, { projectId: "p1" }, {}, now).map((t) => t.id).sort(),
    ).toEqual(["a", "b"]);
    // User excludes done.
    expect(
      applyFilters(
        tasks,
        { projectId: "p1" },
        { statuses: ["next"] },
        now,
      ).map((t) => t.id),
    ).toEqual(["b"]);
  });

  it("applies lockedScope.builtInFilterKey via FILTERS_BY_KEY", () => {
    const tasks = [
      makeTask({ id: "a", priority: "urgent", status: "next" }),
      makeTask({ id: "b", priority: "low", status: "next" }),
    ];
    const out = applyFilters(
      tasks,
      { builtInFilterKey: "high-priority" },
      {},
      now,
    );
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies lockedScope.labelName by matching task.labels[].name", () => {
    const tasks = [
      makeTask({ id: "a", labels: [{ id: "1", name: "work", color: null }] }),
      makeTask({ id: "b", labels: [{ id: "2", name: "home", color: null }] }),
    ];
    const out = applyFilters(tasks, { labelName: "work" }, {}, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies lockedScope.contextName by matching parsed contexts", () => {
    // contexts is JSON-stringified array per existing convention.
    const tasks = [
      makeTask({ id: "a", contexts: JSON.stringify(["@home"]) }),
      makeTask({ id: "b", contexts: JSON.stringify(["@office"]) }),
    ];
    const out = applyFilters(tasks, { contextName: "@home" }, {}, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("user search matches title, project name (via supplied projectsById), label, or context", () => {
    const tasks = [
      makeTask({ id: "title", title: "Foo bar" }),
      makeTask({ id: "label", labels: [{ id: "1", name: "foobar", color: null }] }),
      makeTask({ id: "ctx", contexts: JSON.stringify(["@foobar"]) }),
      makeTask({ id: "proj", projectId: "p1", title: "unrelated" }),
      makeTask({ id: "none", title: "unrelated" }),
    ];
    const projectsById = new Map([["p1", { id: "p1", name: "FooBar Project" }]]);
    const out = applyFilters(
      tasks,
      {},
      { search: "foo" },
      now,
      { projectsById },
    );
    expect(out.map((t) => t.id).sort()).toEqual(["ctx", "label", "proj", "title"]);
  });
});
