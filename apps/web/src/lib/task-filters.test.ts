import { readFileSync } from "node:fs";
import type { Task, TaskStatus } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { applyFilters, groupOverdueVsToday, EMPTY_USER_FILTER_STATE, parseFilters, serializeFilters } from "./task-filters";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    title: "Task",
    status: "next",
    priority: null,
    projectId: null,
    labels: [],
    dueDate: null,
    assigneeId: null,
    blockerReason: null,
    blocks: null,
    blockedBy: null,
    energy: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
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

  it("applies lockedScope.dueDateBefore='endOfToday' to someday dates", () => {
    const localNow = new Date(2026, 4, 3, 12); // May 3, noon, local
    const tasks = [
      makeTask({
        id: "somedayYesterday",
        status: "someday",
        dueDate: new Date(2026, 4, 2, 8),
        reviewAt: null,
      }),
      makeTask({
        id: "somedayToday",
        status: "someday",
        dueDate: new Date(2026, 4, 3, 20),
        reviewAt: null,
      }),
      makeTask({
        id: "somedayTomorrow",
        status: "someday",
        dueDate: new Date(2026, 4, 4, 8),
        reviewAt: null,
      }),
      makeTask({
        id: "undatedSomeday",
        status: "someday",
        dueDate: null,
        reviewAt: null,
      }),
    ];
    const out = applyFilters(
      tasks,
      { dueDateBefore: "endOfToday" },
      {},
      localNow,
    );
    expect(out.map((t) => t.id).sort()).toEqual([
      "somedayToday",
      "somedayYesterday",
    ]);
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
    const labelEpoch = new Date("2026-01-01T00:00:00Z");
    const tasks = [
      makeTask({
        id: "a",
        labels: [
          { name: "work", kind: "label", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
      makeTask({
        id: "b",
        labels: [
          { name: "home", kind: "label", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
    ];
    const out = applyFilters(tasks, { labelName: "work" }, {}, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("applies lockedScope.contextName by matching context labels", () => {
    const labelEpoch = new Date("2026-01-01T00:00:00Z");
    const tasks = [
      makeTask({
        id: "a",
        labels: [
          { name: "@home", kind: "context", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
      makeTask({
        id: "b",
        labels: [
          { name: "@office", kind: "context", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
    ];
    const out = applyFilters(tasks, { contextName: "@home" }, {}, now);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("user search matches title, project name, section title, label, or context", () => {
    const labelEpoch = new Date("2026-01-01T00:00:00Z");
    const tasks = [
      makeTask({ id: "title", title: "Foo bar" }),
      makeTask({
        id: "label",
        labels: [
          { name: "foobar", kind: "label", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
      makeTask({
        id: "ctx",
        labels: [
          { name: "@foobar", kind: "context", color: null, createdAt: labelEpoch, updatedAt: labelEpoch },
        ],
      }),
      makeTask({ id: "proj", projectId: "p1", title: "unrelated" }),
      makeTask({ id: "section", sectionId: "s1", title: "unrelated" }),
      makeTask({ id: "none", title: "unrelated" }),
    ];
    const projectsById = new Map([["p1", { id: "p1", name: "FooBar Project" }]]);
    const sectionsById = new Map([["s1", { id: "s1", title: "FooBar Section" }]]);
    const out = applyFilters(
      tasks,
      {},
      { search: "foo" },
      now,
      { projectsById, sectionsById },
    );
    expect(out.map((t) => t.id).sort()).toEqual([
      "ctx",
      "label",
      "proj",
      "section",
      "title",
    ]);
  });
});

describe("groupOverdueVsToday", () => {
  // Use local-time Date constructors so the test is timezone-independent.
  // (UTC ISO strings would shift across midnight in non-UTC timezones —
  // see Task 1's endOfToday test for the same pattern.)
  const now = new Date(2026, 4, 3, 12); // May 3, noon, local

  it("buckets tasks into overdue (before start-of-day) and today (before tomorrow start)", () => {
    const tasks = [
      makeTask({ id: "yesterday", dueDate: new Date(2026, 4, 2, 22) }),
      makeTask({ id: "earlyToday", dueDate: new Date(2026, 4, 3, 5) }),
      makeTask({ id: "lateToday", dueDate: new Date(2026, 4, 3, 20) }),
      makeTask({ id: "tomorrow", dueDate: new Date(2026, 4, 4, 5) }),
    ];
    const { overdue, today } = groupOverdueVsToday(tasks, now);
    expect(overdue.map((t) => t.id)).toEqual(["yesterday"]);
    expect(today.map((t) => t.id).sort()).toEqual(["earlyToday", "lateToday"]);
  });

  it("buckets someday tasks by dueDate", () => {
    const tasks = [
      makeTask({
        id: "somedayYesterday",
        status: "someday",
        dueDate: new Date(2026, 4, 2, 22),
        reviewAt: null,
      }),
      makeTask({
        id: "somedayToday",
        status: "someday",
        dueDate: new Date(2026, 4, 3, 5),
        reviewAt: null,
      }),
      makeTask({
        id: "somedayTomorrow",
        status: "someday",
        dueDate: new Date(2026, 4, 4, 5),
        reviewAt: null,
      }),
      makeTask({
        id: "undatedSomeday",
        status: "someday",
        dueDate: null,
        reviewAt: null,
      }),
    ];
    const { overdue, today } = groupOverdueVsToday(tasks, now);
    expect(overdue.map((t) => t.id)).toEqual(["somedayYesterday"]);
    expect(today.map((t) => t.id)).toEqual(["somedayToday"]);
  });

  it("excludes tasks with no due date", () => {
    const tasks = [makeTask({ id: "noDate", dueDate: null })];
    const { overdue, today } = groupOverdueVsToday(tasks, now);
    expect(overdue).toHaveLength(0);
    expect(today).toHaveLength(0);
  });

  it("buckets terminal tasks due today but keeps terminal overdue tasks out of overdue", () => {
    const tasks = [
      makeTask({ id: "doneOverdue", status: "done", dueDate: new Date(2026, 4, 2, 10) }),
      makeTask({ id: "doneToday", status: "done", dueDate: new Date(2026, 4, 3, 10) }),
      makeTask({ id: "archived", status: "archived", dueDate: new Date(2026, 4, 3, 10) }),
    ];
    const { overdue, today } = groupOverdueVsToday(tasks, now);
    expect(overdue).toHaveLength(0);
    expect(today.map((t) => t.id).sort()).toEqual(["archived", "doneToday"]);
  });
});

describe("serializeFilters / parseFilters", () => {
  const knownProjectIds = new Set(["p1", "p2"]);
  const defaults = { ...EMPTY_USER_FILTER_STATE, statuses: ["next", "in_progress"] as TaskStatus[] };

  it("serialize: omits values equal to defaults", () => {
    const params = serializeFilters(defaults, defaults, { knownProjectIds });
    expect(params.toString()).toBe("");
  });

  it("serialize: writes non-default values", () => {
    const state = {
      ...defaults,
      search: "foo",
      priorities: ["high" as const, "urgent" as const],
      projectIds: ["p1"],
    };
    const params = serializeFilters(state, defaults, { knownProjectIds });
    expect(params.get("q")).toBe("foo");
    expect(params.get("priority")).toBe("urgent,high");
    expect(params.get("project")).toBe("p1");
  });

  it("serialize: writes status only when it differs from defaults (order-independent)", () => {
    const reordered = { ...defaults, statuses: ["in_progress", "next"] as TaskStatus[] };
    expect(serializeFilters(reordered, defaults, { knownProjectIds }).toString()).toBe("");
    const different = { ...defaults, statuses: ["done"] as TaskStatus[] };
    expect(serializeFilters(different, defaults, { knownProjectIds }).get("status")).toBe("done");
  });

  it("serialize: skips axes in hiddenAxes", () => {
    const state = { ...defaults, projectIds: ["p1"] };
    const params = serializeFilters(state, defaults, {
      knownProjectIds,
      hiddenAxes: ["project"],
    });
    expect(params.has("project")).toBe(false);
  });

  it("parse: reads q, status, priority, project, filter", () => {
    const params = new URLSearchParams("q=foo&status=next,done&priority=urgent&project=p1,none&filter=high-priority");
    const state = parseFilters(params, defaults, { knownProjectIds });
    expect(state.search).toBe("foo");
    expect(state.statuses.sort()).toEqual(["done", "next"]);
    expect(state.priorities).toEqual(["urgent"]);
    expect(state.projectIds.sort()).toEqual(["none", "p1"]);
    expect(state.builtInFilterKey).toBe("high-priority");
  });

  it("parse: drops unknown status / priority / project tokens", () => {
    const params = new URLSearchParams("status=banana,next&priority=cosmic&project=p1,p9");
    const state = parseFilters(params, defaults, { knownProjectIds });
    expect(state.statuses).toEqual(["next"]);
    expect(state.priorities).toEqual([]);
    expect(state.projectIds).toEqual(["p1"]);
  });

  it("parse: missing params fall back to defaults", () => {
    const state = parseFilters(new URLSearchParams(""), defaults, { knownProjectIds });
    expect(state.statuses).toEqual(defaults.statuses);
    expect(state.priorities).toEqual([]);
    expect(state.search).toBe("");
  });

  it("parse: respects hiddenAxes", () => {
    const params = new URLSearchParams("project=p1");
    const state = parseFilters(params, defaults, {
      knownProjectIds,
      hiddenAxes: ["project"],
    });
    expect(state.projectIds).toEqual([]);
  });
});

describe("task-filters import boundary", () => {
  it("does not import from component modules", () => {
    const source = readFileSync(
      `${process.cwd()}/src/lib/task-filters.ts`,
      "utf8",
    );
    expect(source).not.toContain("@/components/");
  });
});
