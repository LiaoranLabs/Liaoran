import { describe, expect, it } from "vitest";
import {
  STALE_INBOX_DAYS,
  STUCK_WAITING_DAYS,
  isStaleCapture,
  isStalledProject,
  isStuckWaiting,
} from "./diagnostics";

const DAY = 24 * 60 * 60 * 1000;

function makeTask(overrides: Record<string, unknown> = {}): any {
  return {
    id: "t1",
    title: "t",
    status: "inbox",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("isStaleCapture", () => {
  const now = new Date("2026-05-20T00:00:00Z");

  it("returns true for inbox tasks created more than STALE_INBOX_DAYS days ago", () => {
    const task = makeTask({
      status: "inbox",
      createdAt: new Date(now.getTime() - (STALE_INBOX_DAYS + 1) * DAY),
    });
    expect(isStaleCapture(task, now)).toBe(true);
  });

  it("returns false for inbox tasks created within the window", () => {
    const task = makeTask({
      status: "inbox",
      createdAt: new Date(now.getTime() - 1 * DAY),
    });
    expect(isStaleCapture(task, now)).toBe(false);
  });

  it("returns false for non-inbox tasks even when old", () => {
    const task = makeTask({
      status: "next",
      createdAt: new Date(now.getTime() - 30 * DAY),
    });
    expect(isStaleCapture(task, now)).toBe(false);
  });

  it("accepts string createdAt (collection rows may not be coerced yet)", () => {
    const task = makeTask({
      status: "inbox",
      createdAt: new Date(now.getTime() - (STALE_INBOX_DAYS + 1) * DAY).toISOString(),
    });
    expect(isStaleCapture(task, now)).toBe(true);
  });
});

describe("isStuckWaiting", () => {
  const now = new Date("2026-05-20T00:00:00Z");

  it("returns true for waiting tasks updated more than STUCK_WAITING_DAYS days ago", () => {
    const task = makeTask({
      status: "waiting",
      updatedAt: new Date(now.getTime() - (STUCK_WAITING_DAYS + 1) * DAY),
    });
    expect(isStuckWaiting(task, now)).toBe(true);
  });

  it("returns false for waiting tasks updated within the window", () => {
    const task = makeTask({
      status: "waiting",
      updatedAt: new Date(now.getTime() - 3 * DAY),
    });
    expect(isStuckWaiting(task, now)).toBe(false);
  });

  it("returns false for non-waiting statuses", () => {
    const task = makeTask({
      status: "next",
      updatedAt: new Date(now.getTime() - 30 * DAY),
    });
    expect(isStuckWaiting(task, now)).toBe(false);
  });
});

describe("isStalledProject", () => {
  it("returns true when project has open tasks but none have status='next'", () => {
    const tasks = [
      makeTask({ projectId: "p1", status: "waiting" }),
      makeTask({ projectId: "p1", status: "blocked" }),
    ];
    expect(isStalledProject("p1", tasks)).toBe(true);
  });

  it("returns false when project has at least one 'next' task", () => {
    const tasks = [
      makeTask({ projectId: "p1", status: "next" }),
      makeTask({ projectId: "p1", status: "waiting" }),
    ];
    expect(isStalledProject("p1", tasks)).toBe(false);
  });

  it("returns false for a project with zero open tasks (empty != stalled)", () => {
    const tasks = [
      makeTask({ projectId: "p1", status: "done" }),
      makeTask({ projectId: "p1", status: "archived" }),
    ];
    expect(isStalledProject("p1", tasks)).toBe(false);
  });

  it("ignores tasks belonging to other projects", () => {
    const tasks = [
      makeTask({ projectId: "p2", status: "next" }),
      makeTask({ projectId: "p1", status: "waiting" }),
    ];
    expect(isStalledProject("p1", tasks)).toBe(true);
  });

  it("treats tasks with null projectId as not part of any project", () => {
    const tasks = [
      makeTask({ projectId: null, status: "next" }),
      makeTask({ projectId: "p1", status: "waiting" }),
    ];
    expect(isStalledProject("p1", tasks)).toBe(true);
  });
});
