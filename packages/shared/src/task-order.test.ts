import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import {
  newTaskFirstOrderNums,
  reorderTaskOrderWrite,
  sortTasksByDueOrCreatedDesc,
  sortTasksByManualOrder,
  supersededOrderScopeKeys,
  taskOrderPatch,
  taskOrderScope,
  taskOrderScopeForFilters,
  todayBucketOrderScope,
} from "./task-order.ts";

function task(
  id: string,
  createdAt: string,
  dueDate?: string | null,
): Pick<Task, "id" | "createdAt" | "dueDate" | "orderNums"> {
  return {
    id,
    createdAt: new Date(createdAt),
    dueDate: dueDate ? new Date(dueDate) : null,
    orderNums: null,
  };
}

describe("sortTasksByDueOrCreatedDesc", () => {
  it("orders task rows by due date descending, then created date descending", () => {
    const rows = [
      task("old-no-due", "2026-05-01T09:00:00Z"),
      task("newer-no-due", "2026-05-02T09:00:00Z"),
      task("soon-due", "2026-05-01T10:00:00Z", "2026-05-03T00:00:00Z"),
      task("later-due", "2026-05-01T08:00:00Z", "2026-05-05T00:00:00Z"),
      task("same-due-newer", "2026-05-02T12:00:00Z", "2026-05-03T00:00:00Z"),
    ];

    assert.deepEqual(
      sortTasksByDueOrCreatedDesc(rows).map((row) => row.id),
      ["later-due", "same-due-newer", "soon-due", "newer-no-due", "old-no-due"],
    );
  });

  it("does not mutate the input array", () => {
    const rows = [
      task("a", "2026-05-01T09:00:00Z"),
      task("b", "2026-05-02T09:00:00Z"),
    ];

    sortTasksByDueOrCreatedDesc(rows);

    assert.deepEqual(
      rows.map((row) => row.id),
      ["a", "b"],
    );
  });
});

describe("sortTasksByManualOrder", () => {
  it("pins pending reviews while preserving scoped order and restores it after review", () => {
    const scope = "filters";
    const touchedAt = new Date("2026-05-04T10:00:00Z");
    const rows = [
      {
        ...task("regular-1", "2026-05-01T09:00:00Z"),
        orderNums: { [scope]: 100 },
      },
      {
        ...task("pending-2", "2026-05-03T09:00:00Z"),
        orderNums: { [scope]: 400 },
        agentLastRunId: "run-2",
        agentLastTouchedAt: touchedAt,
        agentReviewedAt: null,
      },
      {
        ...task("regular-2", "2026-05-02T09:00:00Z"),
        orderNums: { [scope]: 200 },
        agentLastRunId: "run-reviewed",
        agentLastTouchedAt: touchedAt,
        agentReviewedAt: touchedAt,
      },
      {
        ...task("pending-1", "2026-05-04T09:00:00Z"),
        orderNums: { [scope]: 300 },
        agentLastRunId: "run-1",
        agentLastTouchedAt: touchedAt,
        agentReviewedAt: new Date("2026-05-03T10:00:00Z"),
      },
    ];

    assert.deepEqual(
      sortTasksByManualOrder(rows, scope).map((row) => row.id),
      ["pending-1", "pending-2", "regular-1", "regular-2"],
    );
    assert.deepEqual(
      sortTasksByManualOrder(
        rows.map((row) => ({ ...row, agentReviewedAt: touchedAt })),
        scope,
      ).map((row) => row.id),
      ["regular-1", "regular-2", "pending-1", "pending-2"],
    );
  });

  it("uses the requested dynamic order scope", () => {
    const rows = [
      {
        ...task("created-later", "2026-05-02T09:00:00Z"),
        orderNums: { "filter:blocked": 131072 },
      },
      {
        ...task("scope-first", "2026-05-01T09:00:00Z"),
        orderNums: { "filter:blocked": 65536 },
      },
    ];

    assert.deepEqual(
      sortTasksByManualOrder(rows, "filter:blocked").map((row) => row.id),
      ["scope-first", "created-later"],
    );
  });

  it("patches one scope without dropping other scoped order values", () => {
    assert.deepEqual(
      taskOrderPatch(
        { orderNums: { "today:today": 65536 } },
        "project:p1:list",
        131072,
      ),
      {
        orderNums: {
          "today:today": 65536,
          "project:p1:list": 131072,
        },
      },
    );
  });

  it("drops legacy query-specific filter order values when patching filters", () => {
    assert.deepEqual(
      taskOrderPatch(
        {
          orderNums: {
            "filter:blocked": 32768,
            'filters:{"search":"alpha"}': 65536,
            'filters:{"search":"beta"}': 98304,
            "project:p1:list": 131072,
          },
        },
        "filters",
        196608,
      ),
      {
        orderNums: {
          "filter:blocked": 32768,
          "project:p1:list": 131072,
          filters: 196608,
        },
      },
    );
  });

  it("prunes stale calendar days and the legacy today:today on a day write", () => {
    // The bloat case: reordering on the current day drops orders for days the
    // task no longer sits on, and the legacy today:today alias.
    assert.deepEqual(
      taskOrderPatch(
        {
          orderNums: {
            "project:p1:kanban:s1": 8192,
            filters: 401792,
            "status:inbox": 992,
            "project:p1:list": 98304,
            "calendar:day:2026-07-06": 32768,
            "calendar:day:2026-07-05": 40960,
            "calendar:day:2026-07-04": 21504,
            "today:overdue": 15744,
            "today:today": 98304,
          },
        },
        "calendar:day:2026-07-06",
        70000,
      ),
      {
        orderNums: {
          // stable scopes kept
          "project:p1:kanban:s1": 8192,
          filters: 401792,
          "status:inbox": 992,
          "project:p1:list": 98304,
          "today:overdue": 15744,
          // only the written calendar day survives; today:today (legacy alias)
          // and the other calendar days are pruned
          "calendar:day:2026-07-06": 70000,
        },
      },
    );
  });

  it("prunes old status and other kanban sections", () => {
    assert.deepEqual(
      taskOrderPatch(
        { orderNums: { "status:inbox": 1, "status:next": 2 } },
        "status:next",
        9,
      ).orderNums,
      { "status:next": 9 },
    );
    assert.deepEqual(
      taskOrderPatch(
        {
          orderNums: {
            "project:p1:kanban:s1": 1,
            "project:p2:kanban:s9": 2,
            "project:p1:list": 3,
          },
        },
        "project:p1:kanban:s2",
        9,
      ).orderNums,
      // one kanban section survives (all projects share the family); list kept
      { "project:p1:list": 3, "project:p1:kanban:s2": 9 },
    );
  });
});

describe("todayBucketOrderScope", () => {
  it("reuses the calendar today-column scope for the today bucket", () => {
    const now = new Date(2026, 6, 6, 9, 0); // 2026-07-06 local
    assert.equal(
      todayBucketOrderScope("today", now),
      "calendar:day:2026-07-06",
    );
    assert.equal(
      todayBucketOrderScope("today", now),
      taskOrderScope.calendarDay("2026-07-06"),
    );
    // Overdue spans many past days, so it keeps its own combined scope.
    assert.equal(todayBucketOrderScope("overdue", now), "today:overdue");
  });
});

describe("supersededOrderScopeKeys", () => {
  it("returns present keys in a written key's single-membership family", () => {
    assert.deepEqual(
      supersededOrderScopeKeys(
        ["calendar:day:2026-07-04", "calendar:day:2026-07-06", "status:inbox"],
        ["calendar:day:2026-07-06"],
      ),
      ["calendar:day:2026-07-04"],
    );
  });

  it("ignores multi-membership scopes and empty writes", () => {
    assert.deepEqual(
      supersededOrderScopeKeys(
        ["filters", "project:p1:list", "today"],
        ["filters"],
      ),
      [],
    );
    assert.deepEqual(supersededOrderScopeKeys(["status:inbox"], []), []);
  });

  it("classifies keys minted by taskOrderScope (guards grammar drift)", () => {
    // If taskOrderScope changes how it builds a scope string but orderScopeFamily's
    // matchers don't follow, this fails instead of silently un-pruning.
    const present = [
      taskOrderScope.calendarDay("2026-07-04"),
      taskOrderScope.status("inbox"),
      taskOrderScope.projectKanban("p", "s1"),
      taskOrderScope.projectList("p"),
    ];
    const written = [
      taskOrderScope.calendarDay("2026-07-06"),
      taskOrderScope.status("next"),
      taskOrderScope.projectKanban("p", "s2"),
      taskOrderScope.projectList("p2"),
    ];
    assert.deepEqual(
      supersededOrderScopeKeys(present, written).sort(),
      [...present].sort(),
    );
  });
});

describe("taskOrderScope", () => {
  it("matches web order scope strings", () => {
    assert.equal(taskOrderScope.status("next"), "status:next");
    assert.equal(taskOrderScope.today(), "today");
    assert.equal(
      taskOrderScope.calendarDay("2026-06-30"),
      "calendar:day:2026-06-30",
    );
    assert.equal(taskOrderScope.projectList("p1"), "project:p1:list");
  });

  it("orders a filter list by the project when narrowed to one project", () => {
    assert.equal(taskOrderScopeForFilters(["p1"]), "project:p1:list");
  });

  it("orders a filter list by the shared filters scope otherwise", () => {
    assert.equal(taskOrderScopeForFilters([]), "filters");
    assert.equal(taskOrderScopeForFilters(["p1", "p2"]), "filters");
    assert.equal(taskOrderScopeForFilters(["none"]), "filters");
  });

  it("orders by the kanban column when narrowed to one project and section", () => {
    assert.equal(
      taskOrderScopeForFilters(["p1"], ["s1"]),
      "project:p1:kanban:s1",
    );
    assert.equal(
      taskOrderScopeForFilters(["p1"], ["none"]),
      "project:p1:kanban:unsorted",
    );
  });

  it("ignores the section axis without a single project", () => {
    assert.equal(taskOrderScopeForFilters([], ["s1"]), "filters");
    assert.equal(
      taskOrderScopeForFilters(["p1"], ["s1", "s2"]),
      "project:p1:list",
    );
  });
});

describe("reorderTaskOrderWrite", () => {
  const scope = "filters";
  function ordered(entries: Array<[string, number]>) {
    // `ordered` is the post-move order; each entry carries its scoped value so
    // neighbor keys are deterministic.
    return entries.map(([id, value]) => ({
      ...task(id, "2026-05-01T09:00:00Z"),
      orderNums: { [scope]: value },
    }));
  }

  it("drops a task to the top one step below its new neighbor", () => {
    // c moved above a (post-move order [c, a, b]). Top placement steps
    // down by POSITION_TOP_STEP instead of halving, so repeated drops at
    // the top never underflow toward zero ties.
    const rows = ordered([
      ["c", 196608],
      ["a", 65536],
      ["b", 131072],
    ]);
    const write = reorderTaskOrderWrite(rows, "c", scope);
    assert.deepEqual(write, {
      taskId: "c",
      orderNum: 65436,
      patch: { orderNums: { filters: 65436 } },
    });
  });

  it("drops a task between two neighbors using their midpoint", () => {
    // a moved between b and c (post-move order [b, a, c]).
    const rows = ordered([
      ["b", 131072],
      ["a", 65536],
      ["c", 196608],
    ]);
    const write = reorderTaskOrderWrite(rows, "a", scope);
    assert.equal(write?.taskId, "a");
    assert.equal(write?.orderNum, 163840);
  });

  it("preserves other scopes when patching", () => {
    const withOrders = (id: string, orderNums: Record<string, number>) => ({
      ...task(id, "2026-05-01T09:00:00Z"),
      orderNums,
    });
    // b moved above a (post-move order [b, a]).
    const rows = [
      withOrders("b", { [scope]: 131072, "project:p1:list": 500 }),
      withOrders("a", { [scope]: 65536 }),
    ];
    const write = reorderTaskOrderWrite(rows, "b", scope);
    assert.deepEqual(write?.patch.orderNums, {
      filters: 65436,
      "project:p1:list": 500,
    });
  });

  it("returns null for a no-op move (order value unchanged)", () => {
    // a stays at the top of [a, b]; its value already sits before b's.
    const rows = ordered([
      ["a", 65536],
      ["b", 131072],
    ]);
    assert.equal(reorderTaskOrderWrite(rows, "a", scope), null);
    // Same when dropped back between existing neighbors.
    const middle = ordered([
      ["a", 65536],
      ["b", 100000],
      ["c", 131072],
    ]);
    assert.equal(reorderTaskOrderWrite(middle, "b", scope), null);
  });

  it("returns null when the task is not in the list", () => {
    const rows = ordered([["a", 65536]]);
    assert.equal(reorderTaskOrderWrite(rows, "missing", scope), null);
  });

  it("orders never-dragged tasks by their date-derived synthetic keys", () => {
    // No scoped orders; a (oldest) dragged to the top (post-move [a, c, b]).
    const rows = [
      task("a", "2026-05-01T09:00:00Z"),
      task("c", "2026-05-03T09:00:00Z"),
      task("b", "2026-05-02T09:00:00Z"),
    ];
    const write = reorderTaskOrderWrite(rows, "a", scope);
    assert.equal(write?.taskId, "a");
    // Synthetic keys are date-ranked (1..3)*65536; top slot lands one
    // step below c's 65536.
    assert.equal(write?.orderNum, 65436);
  });
});

describe("newTaskFirstOrderNums", () => {
  const fields = (
    overrides: Partial<
      Pick<Task, "status" | "dueDate" | "projectId" | "sectionId">
    > = {},
  ): Pick<Task, "status" | "dueDate" | "projectId" | "sectionId"> => ({
    status: "inbox",
    dueDate: null,
    projectId: null,
    sectionId: null,
    ...overrides,
  });

  it("writes the status and filters scopes for a bare inbox task", () => {
    const orderNums = newTaskFirstOrderNums([], fields());
    assert.deepEqual(Object.keys(orderNums).sort(), [
      "filters",
      "status:inbox",
    ]);
  });

  it("adds calendar-day, project-list and kanban scopes from the fields", () => {
    const orderNums = newTaskFirstOrderNums(
      [],
      fields({
        dueDate: new Date(2026, 6, 22, 23, 59),
        projectId: "p1",
        sectionId: "s1",
      }),
    );
    assert.deepEqual(Object.keys(orderNums).sort(), [
      "calendar:day:2026-07-22",
      "filters",
      "project:p1:kanban:s1",
      "project:p1:list",
      "status:inbox",
    ]);
  });

  it("beats every existing explicit order and all synthetic keys", () => {
    const dragged = {
      ...task("dragged", "2026-05-01T09:00:00Z"),
      orderNums: { "status:inbox": 12 },
    };
    const orderNums = newTaskFirstOrderNums([dragged], fields());
    assert.ok(orderNums["status:inbox"] < 12);
    assert.ok(orderNums["filters"] < 65536);
  });

  it("sorts the new task first even against dragged and due-dated rows", () => {
    const scope = taskOrderScope.status("inbox");
    const draggedToTop = {
      ...task("dragged-top", "2026-05-01T09:00:00Z"),
      orderNums: { [scope]: 100 },
    };
    const dueTask = task(
      "due-soon",
      "2026-05-02T09:00:00Z",
      "2026-05-03T00:00:00Z",
    );
    const fresh = {
      ...task("fresh", "2026-05-04T09:00:00Z"),
      orderNums: newTaskFirstOrderNums([draggedToTop, dueTask], fields()),
    };
    assert.deepEqual(
      sortTasksByManualOrder([draggedToTop, dueTask, fresh], scope).map(
        (row) => row.id,
      ),
      ["fresh", "dragged-top", "due-soon"],
    );
  });

  it("descends linearly across repeated creations instead of underflowing", () => {
    let tasks: Array<Pick<Task, "orderNums">> = [];
    let previous = Infinity;
    for (let i = 0; i < 1000; i += 1) {
      const orderNums = newTaskFirstOrderNums(tasks, fields());
      const value = orderNums["status:inbox"];
      assert.ok(value < previous);
      previous = value;
      tasks = [{ orderNums }];
    }
    // First creation lands at 65436 (one step below the synthetic floor),
    // then one step per creation — no geometric decay toward zero ties.
    assert.equal(previous, 65536 - 1000 * 100);
  });
});
