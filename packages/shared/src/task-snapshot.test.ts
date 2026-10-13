import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTaskSnapshot } from "./task-snapshot.ts";

const now = new Date("2026-10-13T17:00:00Z");
const timezone = "Asia/Shanghai";

describe("buildTaskSnapshot", () => {
  it("buckets due days in the user's zone, not UTC", () => {
    const snapshot = buildTaskSnapshot(
      [
        {
          id: "a",
          title: "Late",
          status: "next",
          dueDate: "2026-10-13T08:00:00Z",
          time: "16:00",
          timezone,
        },
        {
          id: "b",
          title: "Tonight",
          status: "next",
          dueDate: "2026-10-14T15:00:00Z",
          time: "23:00",
          timezone,
        },
        {
          id: "c",
          title: "Date only",
          status: "waiting",
          dueDate: "2026-10-14T15:59:59.999Z",
          time: null,
          timezone,
        },
        {
          id: "d",
          title: "Tomorrow",
          status: "next",
          dueDate: "2026-10-15T02:00:00Z",
          time: "10:00",
          timezone,
        },
      ],
      { now, timezone },
    );
    assert.deepEqual(snapshot.overdue, {
      count: 1,
      items: [{ id: "a", title: "Late" }],
    });
    assert.deepEqual(snapshot.dueToday, {
      count: 2,
      items: [
        { id: "b", title: "Tonight" },
        { id: "c", title: "Date only" },
      ],
    });
  });

  it("uses a date-only task's own calendar day", () => {
    const snapshot = buildTaskSnapshot(
      [
        {
          id: "ny",
          title: "NY date",
          status: "next",
          dueDate: "2026-10-14T03:59:59.999Z",
          time: null,
          timezone: "America/New_York",
        },
      ],
      { now, timezone },
    );
    assert.equal(snapshot.overdue.count, 1);
    assert.equal(snapshot.dueToday.count, 0);
  });

  it("excludes terminal, someday and reference tasks from due buckets", () => {
    const due = "2026-10-12T01:00:00Z";
    const snapshot = buildTaskSnapshot(
      [
        {
          id: "done",
          title: "x",
          status: "done",
          dueDate: due,
          isFocusedToday: 1,
        },
        { id: "someday", title: "x", status: "someday", dueDate: due },
        { id: "ref", title: "x", status: "reference", dueDate: due },
        { id: "in1", title: "x", status: "inbox" },
        { id: "in2", title: "x", status: "inbox", isFocusedToday: true },
      ],
      { now, timezone },
    );
    assert.equal(snapshot.overdue.count, 0);
    assert.equal(snapshot.inbox, 2);
    assert.equal(snapshot.focused, 1);
  });

  it("caps listed items while keeping the full count", () => {
    const tasks = Array.from({ length: 5 }, (_, index) => ({
      id: `t${index}`,
      title: `Task ${index}`,
      status: "next",
      dueDate: new Date(Date.UTC(2026, 9, 10, index)).toISOString(),
    }));
    const snapshot = buildTaskSnapshot(tasks, { now, timezone });
    assert.equal(snapshot.overdue.count, 5);
    assert.deepEqual(
      snapshot.overdue.items.map((item) => item.id),
      ["t0", "t1", "t2"],
    );
  });
});
