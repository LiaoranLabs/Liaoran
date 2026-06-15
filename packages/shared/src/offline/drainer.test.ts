import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../http/errors.ts";
import { createDrainer, type DrainQueue } from "./drainer.ts";
import type { ExecutorMap } from "./executors.ts";
import { createSyncStatusStore } from "./sync-status.ts";
import type { OutboxOp } from "./types.ts";

let counter = 0;
function op(partial: Partial<OutboxOp>): OutboxOp {
  counter += 1;
  return {
    opId: `op-${counter}`,
    entity: "task",
    kind: "update",
    entityId: "t1",
    payload: { title: "x" },
    enqueuedAt: counter,
    attempts: 0,
    ...partial,
  };
}

function arrayQueue(ops: OutboxOp[]): DrainQueue & { ops: OutboxOp[] } {
  return {
    ops,
    size: () => ops.length,
    peek: () => ops[0],
    removeHead: async () => {
      ops.shift();
    },
    persistHead: async () => {},
  };
}

interface Call {
  entity: string;
  kind: string;
  entityId: string;
  payload: unknown;
}

function recordingExecutors(
  behavior: (call: Call) => void = () => {},
): { executors: ExecutorMap; calls: Call[] } {
  const calls: Call[] = [];
  const exec =
    (entity: string, kind: string) => async (o: OutboxOp) => {
      const call = { entity, kind, entityId: o.entityId, payload: o.payload };
      calls.push(call);
      behavior(call);
    };
  const forEntity = (entity: string) => ({
    create: exec(entity, "create"),
    update: exec(entity, "update"),
    delete: exec(entity, "delete"),
  });
  return {
    calls,
    executors: {
      task: forEntity("task"),
      project: forEntity("project"),
      section: forEntity("section"),
      label: forEntity("label"),
      comment: forEntity("comment"),
    },
  };
}

function makeDrainer(input: {
  queue: DrainQueue;
  executors: ExecutorMap;
  readLocalRow?: (entity: string, id: string) => unknown;
  onDrained?: () => void;
  maxAttempts?: number;
}) {
  const status = createSyncStatusStore();
  const drainer = createDrainer({
    queue: input.queue,
    executors: input.executors,
    status,
    readLocalRow: (entity, id) => input.readLocalRow?.(entity, id),
    onDrained: input.onDrained ?? (() => {}),
    maxAttempts: input.maxAttempts ?? 3,
    sleep: async () => {},
    now: () => 1_000,
  });
  return { drainer, status };
}

describe("drainer", () => {
  it("replays ops FIFO and reports drained", async () => {
    const queue = arrayQueue([
      op({ entityId: "a", kind: "create", payload: { id: "a" } }),
      op({ entityId: "a", kind: "update" }),
      op({ entityId: "b", kind: "delete" }),
    ]);
    const { executors, calls } = recordingExecutors();
    let drained = 0;
    const { drainer, status } = makeDrainer({
      queue,
      executors,
      onDrained: () => {
        drained += 1;
      },
    });

    await drainer.drain();

    assert.deepEqual(
      calls.map((c) => `${c.kind}:${c.entityId}`),
      ["create:a", "update:a", "delete:b"],
    );
    assert.equal(queue.size(), 0);
    assert.equal(drained, 1);
    const snapshot = status.getSnapshot();
    assert.equal(snapshot.pendingCount, 0);
    assert.equal(snapshot.isSyncing, false);
    assert.equal(snapshot.lastSyncedAt, 1_000);
  });

  it("stops without consuming the op on network errors", async () => {
    const queue = arrayQueue([op({}), op({ entityId: "t2" })]);
    const { executors } = recordingExecutors(() => {
      throw new TypeError("fetch failed");
    });
    const { drainer, status } = makeDrainer({ queue, executors });

    await drainer.drain();

    assert.equal(queue.size(), 2, "nothing consumed");
    assert.equal(status.getSnapshot().isOnline, false);
    assert.equal(status.getSnapshot().isSyncing, false);
  });

  it("holds the queue on 401 instead of dropping work", async () => {
    const queue = arrayQueue([op({})]);
    const { executors } = recordingExecutors(() => {
      throw new ApiError("unauthorized", 401, {});
    });
    const { drainer, status } = makeDrainer({ queue, executors });

    await drainer.drain();

    assert.equal(queue.size(), 1);
    assert.equal(status.getSnapshot().failedOps.length, 0);
  });

  it("resurrects on update-404 under a fresh id with the local row's fields", async () => {
    const queue = arrayQueue([op({ kind: "update", entityId: "t1" })]);
    const localRow = { id: "t1", title: "edited offline", projectId: "p1" };
    const { executors, calls } = recordingExecutors((call) => {
      if (call.kind === "update") throw new ApiError("not found", 404, {});
    });
    const { drainer, status } = makeDrainer({
      queue,
      executors,
      readLocalRow: () => localRow,
    });

    await drainer.drain();

    assert.equal(queue.size(), 0);
    assert.deepEqual(
      calls.map((c) => c.kind),
      ["update", "create"],
    );
    const created = calls[1].payload as { id: string; title: string; projectId: string };
    // The server tombstones deleted rows under their original id, so a
    // same-id re-create would hit the UNIQUE constraint with no live
    // row to return — the resurrected copy must carry a fresh id.
    assert.notEqual(created.id, "t1");
    assert.equal(created.title, "edited offline");
    assert.equal(created.projectId, "p1");
    assert.equal(status.getSnapshot().failedOps.length, 0);
  });

  it("retries a task resurrect detached when the parent is gone", async () => {
    const queue = arrayQueue([op({ kind: "update", entityId: "t1" })]);
    const localRow = { id: "t1", title: "x", projectId: "p-deleted", sectionId: "s1" };
    const { executors, calls } = recordingExecutors((call) => {
      if (call.kind === "update") throw new ApiError("not found", 404, {});
      if (
        call.kind === "create" &&
        (call.payload as { projectId: string | null }).projectId !== null
      ) {
        throw new ApiError("project not found", 422, {});
      }
    });
    const { drainer, status } = makeDrainer({
      queue,
      executors,
      readLocalRow: () => localRow,
    });

    await drainer.drain();

    assert.equal(queue.size(), 0);
    assert.equal(calls.length, 3);
    const detached = calls[2].payload as {
      id: string;
      title: string;
      projectId: string | null;
      sectionId: string | null;
    };
    assert.notEqual(detached.id, "t1");
    assert.equal(detached.title, "x");
    assert.equal(detached.projectId, null);
    assert.equal(detached.sectionId, null);
    assert.equal(status.getSnapshot().failedOps.length, 0);
  });

  it("holds resurrected detached retries on transient failures", async () => {
    const queue = arrayQueue([op({ kind: "update", entityId: "t1" })]);
    const localRow = { id: "t1", title: "x", projectId: "p-deleted", sectionId: "s1" };
    const { executors, calls } = recordingExecutors((call) => {
      if (call.kind === "update") throw new ApiError("not found", 404, {});
      if (
        call.kind === "create" &&
        (call.payload as { projectId: string | null }).projectId !== null
      ) {
        throw new ApiError("project not found", 422, {});
      }
      if (call.kind === "create") throw new ApiError("temporarily unavailable", 500, {});
    });
    const { drainer, status } = makeDrainer({
      queue,
      executors,
      readLocalRow: () => localRow,
    });

    await drainer.drain();

    assert.equal(calls.length, 3);
    assert.equal(queue.size(), 1, "queued edit must be retried later");
    assert.equal(status.getSnapshot().failedOps.length, 0);
    assert.equal(status.getSnapshot().isOnline, false);
  });

  it("treats delete-404 as already done", async () => {
    const queue = arrayQueue([op({ kind: "delete" })]);
    const { executors } = recordingExecutors(() => {
      throw new ApiError("not found", 404, {});
    });
    const { drainer, status } = makeDrainer({ queue, executors });

    await drainer.drain();

    assert.equal(queue.size(), 0);
    assert.equal(status.getSnapshot().failedOps.length, 0);
  });

  it("drops terminal 4xx ops and records them", async () => {
    const queue = arrayQueue([op({ kind: "update" }), op({ entityId: "t2", kind: "delete" })]);
    const { executors, calls } = recordingExecutors((call) => {
      if (call.kind === "update") throw new ApiError("validation", 400, {});
    });
    const { drainer, status } = makeDrainer({ queue, executors });

    await drainer.drain();

    assert.equal(queue.size(), 0, "queue continued past the dropped op");
    assert.equal(calls.length, 2);
    const failed = status.getSnapshot().failedOps;
    assert.equal(failed.length, 1);
    assert.equal(failed[0].op.kind, "update");
  });

  it("retries 5xx with backoff up to maxAttempts then drops", async () => {
    const queue = arrayQueue([op({})]);
    const { executors, calls } = recordingExecutors(() => {
      throw new ApiError("boom", 500, {});
    });
    const { drainer, status } = makeDrainer({ queue, executors, maxAttempts: 3 });

    await drainer.drain();

    assert.equal(calls.length, 3);
    assert.equal(queue.size(), 0);
    assert.equal(status.getSnapshot().failedOps.length, 1);
  });

  it("is single-flight: concurrent drains share one pass", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = arrayQueue([op({})]);
    const calls: string[] = [];
    const { executors } = recordingExecutors(() => {
      calls.push("exec");
    });
    const slowExecutors: ExecutorMap = {
      ...executors,
      task: {
        ...executors.task,
        update: async (o) => {
          await gate;
          await executors.task.update!(o);
        },
      },
    };
    const { drainer } = makeDrainer({ queue, executors: slowExecutors });

    const first = drainer.drain();
    const second = drainer.drain();
    release();
    await Promise.all([first, second]);

    assert.equal(calls.length, 1);
  });
});
