import { describe, expect, it } from "vitest";
import {
  STALE_INBOX_DAYS,
  STUCK_WAITING_DAYS,
  isStaleCapture,
  isStuckWaiting,
  taskAttentionMarker,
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

  it("accepts string createdAt (local rows may not be coerced yet)", () => {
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

describe("taskAttentionMarker", () => {
  const now = new Date("2026-05-20T00:00:00Z");

  it("marks stale inbox captures so the matching row can be highlighted", () => {
    const task = makeTask({
      status: "inbox",
      createdAt: new Date(now.getTime() - (STALE_INBOX_DAYS + 1) * DAY),
    });

    expect(taskAttentionMarker(task, now)).toBe("staleCapture");
  });

  it("does not mark fresh inbox captures", () => {
    const task = makeTask({
      status: "inbox",
      createdAt: new Date(now.getTime() - 1 * DAY),
    });

    expect(taskAttentionMarker(task, now)).toBeNull();
  });
});
