import { describe, expect, it } from "vitest";

import {
  deleteTaskReminder,
  reconcileTaskReminder,
} from "../src/lib/task-reminder-sync";

function fakeNamespace(fetchImpl?: (request: Request) => Promise<Response>) {
  const requests: Request[] = [];
  const ns = {
    idFromName(name: string) {
      return `id:${name}`;
    },
    get(id: string) {
      expect(id).toBe("id:user-1");
      return {
        async fetch(request: Request) {
          requests.push(request);
          return fetchImpl
            ? fetchImpl(request)
            : Promise.resolve(Response.json({ ok: true }));
        },
      };
    },
  } as unknown as DurableObjectNamespace;
  return { ns, requests };
}

describe("task reminder sync", () => {
  it("posts task reminder reconciliation to the user's room", async () => {
    const { ns, requests } = fakeNamespace();

    await reconcileTaskReminder(ns, "user-1", {
      id: "task-1",
      title: "Review launch plan",
      status: "next",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
      reviewAt: "2035-06-02T08:30:00.000Z",
    });

    expect(requests).toHaveLength(1);
    expect(new URL(requests[0]!.url).pathname).toBe(
      "/reminders/reconcile-task",
    );
    expect(requests[0]!.method).toBe("POST");
    await expect(requests[0]!.json()).resolves.toEqual({
      userId: "user-1",
      task: {
        id: "task-1",
        title: "Review launch plan",
        status: "next",
        dueDate: "2035-06-02T09:00:00.000Z",
        reviewAt: "2035-06-02T08:30:00.000Z",
      },
    });
  });

  it("posts task reminder deletion to the user's room", async () => {
    const { ns, requests } = fakeNamespace();

    await deleteTaskReminder(ns, "user-1", "task-1");

    expect(requests).toHaveLength(1);
    expect(new URL(requests[0]!.url).pathname).toBe("/reminders/delete-task");
    expect(requests[0]!.method).toBe("POST");
    await expect(requests[0]!.json()).resolves.toEqual({
      userId: "user-1",
      taskId: "task-1",
    });
  });

  it("does not throw when task reminder reconciliation fails", async () => {
    const { ns } = fakeNamespace(() =>
      Promise.reject(new Error("room unavailable")),
    );

    await expect(
      reconcileTaskReminder(ns, "user-1", {
        id: "task-1",
        title: "Review launch plan",
        status: "next",
        dueDate: "2035-06-02T09:00:00.000Z",
        reviewAt: null,
      }),
    ).resolves.toBeUndefined();
  });

  it("does not throw when task reminder deletion fails", async () => {
    const { ns } = fakeNamespace(() =>
      Promise.reject(new Error("room unavailable")),
    );

    await expect(
      deleteTaskReminder(ns, "user-1", "task-1"),
    ).resolves.toBeUndefined();
  });
});
