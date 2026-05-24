import { describe, expect, it } from "vitest";
import type { Task } from "@liaoran/shared";
import {
  sortTasksByDueOrCreatedDesc,
  sortTasksByManualOrder,
  taskOrderPatch,
} from "./task-order";

function task(
  id: string,
  createdAt: string,
  dueDate?: string | null,
): Pick<Task, "id" | "createdAt" | "dueDate" | "orderNum" | "orderNums"> {
  return {
    id,
    createdAt: new Date(createdAt),
    dueDate: dueDate ? new Date(dueDate) : null,
    orderNum: null,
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

    expect(sortTasksByDueOrCreatedDesc(rows).map((row) => row.id)).toEqual([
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

    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
  });
});

describe("sortTasksByManualOrder", () => {
  it("uses the requested dynamic order scope independently from legacy orderNum", () => {
    const rows = [
      {
        ...task("legacy-first", "2026-05-02T09:00:00Z"),
        orderNum: 1,
        orderNums: { "filter:blocked": 131072 },
      },
      {
        ...task("scope-first", "2026-05-01T09:00:00Z"),
        orderNum: 2,
        orderNums: { "filter:blocked": 65536 },
      },
    ];

    expect(
      sortTasksByManualOrder(rows, "filter:blocked").map((row) => row.id),
    ).toEqual(["scope-first", "legacy-first"]);
  });

  it("patches one scope without dropping other scoped order values", () => {
    expect(
      taskOrderPatch(
        { orderNums: { "today:today": 65536 } },
        "project:p1:list",
        131072,
      ),
    ).toEqual({
      orderNums: {
        "today:today": 65536,
        "project:p1:list": 131072,
      },
    });
  });
});
