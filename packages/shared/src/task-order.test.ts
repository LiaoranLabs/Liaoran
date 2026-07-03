import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Task } from "./schemas/index.ts";
import {
  sortTasksByDueOrCreatedDesc,
  sortTasksByManualOrder,
  taskOrderPatch,
  taskOrderScope,
  taskOrderScopeForFilters,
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

    assert.deepEqual(sortTasksByDueOrCreatedDesc(rows).map((row) => row.id), [
      "later-due",
      "same-due-newer",
      "soon-due",
      "newer-no-due",
      "old-no-due",
    ]);
  });

  it("does not mutate the input array", () => {
    const rows = [
      task("a", "2026-05-01T09:00:00Z"),
      task("b", "2026-05-02T09:00:00Z"),
    ];

    sortTasksByDueOrCreatedDesc(rows);

    assert.deepEqual(rows.map((row) => row.id), ["a", "b"]);
  });
});

describe("sortTasksByManualOrder", () => {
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

  it("uses one manual-order scope for ad-hoc filter queries", () => {
    const base = {
      search: "alpha",
      statuses: ["next" as const],
      priorities: ["high" as const],
      projectIds: ["project-a"],
      builtInFilterKey: null,
      labelName: "client",
      contextName: null,
      labels: ["client"],
      contexts: ["office"],
    };

    assert.equal(
      taskOrderScope.filterState(base),
      taskOrderScope.filterState({
        search: "beta",
        statuses: ["blocked"],
        priorities: ["low"],
        projectIds: ["project-b"],
        builtInFilterKey: "high-priority",
        labelName: null,
        contextName: "home",
        labels: ["internal"],
        contexts: ["home"],
      }),
    );
  });
});
