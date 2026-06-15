import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import {
  createOfflineRuntime,
  revivePayloadForWriteThrough,
  type OfflineCollection,
} from "./runtime.ts";
import type { ConnectivitySource, OutboxOp, OutboxStore } from "./types.ts";

function memoryOutboxStore(initial: OutboxOp[] = []): OutboxStore & {
  saved: OutboxOp[][];
} {
  let ops = initial;
  const saved: OutboxOp[][] = [];
  return {
    saved,
    load: async () => ops,
    save: async (next) => {
      ops = next;
      saved.push(structuredClone(next));
    },
  };
}

function manualConnectivity(): ConnectivitySource & { goOnline(): void } {
  const listeners = new Set<() => void>();
  let online = true;
  return {
    isOnline: () => online,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    goOnline() {
      online = true;
      for (const cb of listeners) cb();
    },
  };
}

function fakeCollection(): OfflineCollection & {
  rows: Map<string, Record<string, unknown>>;
  refetches: number;
} {
  const rows = new Map<string, Record<string, unknown>>();
  const self = {
    rows,
    refetches: 0,
    get: (id: string) => rows.get(id),
    utils: {
      writeUpsert: (row: Record<string, unknown>) => {
        const id = String(row.id ?? row.name);
        rows.set(id, { ...rows.get(id), ...row });
      },
      writeDelete: (id: string) => {
        rows.delete(id);
      },
      refetch: () => {
        self.refetches += 1;
      },
    },
  };
  return self as unknown as OfflineCollection & {
    rows: Map<string, Record<string, unknown>>;
    refetches: number;
  };
}

function fakeApi(
  impl: (method: string, path: string, body?: unknown) => unknown = () => ({}),
): HttpClient & { requests: Array<{ method: string; path: string; body?: unknown }> } {
  const requests: Array<{ method: string; path: string; body?: unknown }> = [];
  const call = (method: string) => async (path: string, body?: unknown) => {
    requests.push({ method, path, body });
    return impl(method, path, body) as never;
  };
  return {
    requests,
    get: call("GET"),
    post: call("POST"),
    patch: call("PATCH"),
    put: call("PUT"),
    delete: call("DELETE"),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

function serialExclusive() {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };
}

describe("offline runtime", () => {
  it("keeps online inserts server-backed before resolving persistence", async () => {
    const store = memoryOutboxStore();
    let releaseCreate = () => {};
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let createStarted = false;
    const api = fakeApi();
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      executors: {
        task: {
          create: async () => {
            createStarted = true;
            await createGate;
          },
        },
        project: {},
        section: {},
        label: {},
        comment: {},
      },
      refetchDebounceMs: 1,
    });

    let resolved = false;
    const persisted = runtime
      .enqueue(
        {
          entity: "task",
          kind: "create",
          entityId: "t-online",
          payload: { id: "t-online", title: "server first" },
        },
        { preferServer: true },
      )
      .then(() => {
        resolved = true;
      });

    await flush();
    assert.equal(createStarted, true, "server create started immediately");
    assert.equal(
      resolved,
      false,
      "insert persistence must wait for the server create",
    );

    releaseCreate();
    await persisted;

    assert.equal(resolved, true);
    assert.deepEqual(
      await store.load(),
      [],
      "successful online insert skipped the outbox",
    );
  });

  it("serializes shared-store enqueues so concurrent tabs do not overwrite each other", async () => {
    const store = memoryOutboxStore();
    const api = fakeApi(() => {
      throw new TypeError("offline");
    });
    const exclusiveOutboxMutation = serialExclusive();
    const deps = {
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      exclusiveOutboxMutation,
      refetchDebounceMs: 1,
    };
    const firstRuntime = createOfflineRuntime(deps);
    const secondRuntime = createOfflineRuntime(deps);

    await Promise.all([
      firstRuntime.enqueue({
        entity: "task",
        kind: "update",
        entityId: "t-first",
        payload: { title: "first" },
      }),
      secondRuntime.enqueue({
        entity: "task",
        kind: "update",
        entityId: "t-second",
        payload: { title: "second" },
      }),
    ]);
    await flush();

    assert.deepEqual(
      (await store.load()).map((queued) => queued.entityId).sort(),
      ["t-first", "t-second"],
    );
  });

  it("enqueues durably, drains when online, and reconciles once", async () => {
    const store = memoryOutboxStore();
    const api = fakeApi();
    const collection = fakeCollection();
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      refetchDebounceMs: 1,
    });
    runtime.registerCollection("task", collection);
    await runtime.start();

    await runtime.enqueue({
      entity: "task",
      kind: "update",
      entityId: "t1",
      payload: { title: "renamed" },
    });
    await flush();

    assert.deepEqual(
      api.requests.map((r) => `${r.method} ${r.path}`),
      ["PATCH /tasks/t1"],
    );
    assert.equal(runtime.status.getSnapshot().pendingCount, 0);
    assert.equal(collection.refetches, 1, "post-drain reconcile fired once");
  });

  it("does not globally refetch lazy comment collections during reconcile", async () => {
    const store = memoryOutboxStore();
    const api = fakeApi();
    const taskCollection = fakeCollection();
    const commentCollection = fakeCollection();
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      refetchDebounceMs: 1,
    });
    runtime.registerCollection("task", taskCollection);
    runtime.registerCollection("comment", commentCollection);
    await runtime.start();

    await runtime.enqueue({
      entity: "task",
      kind: "update",
      entityId: "t1",
      payload: { title: "renamed" },
    });
    await flush();

    assert.equal(taskCollection.refetches, 1);
    assert.equal(
      commentCollection.refetches,
      0,
      "comment queryFn is intentionally empty and must not wipe loaded threads",
    );
  });

  it("keeps ops queued while offline and drains on connectivity", async () => {
    const store = memoryOutboxStore();
    let offline = true;
    const api = fakeApi(() => {
      if (offline) throw new TypeError("fetch failed");
      return {};
    });
    const connectivity = manualConnectivity();
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity,
      refetchDebounceMs: 1,
    });
    await runtime.start();

    await runtime.enqueue({
      entity: "task",
      kind: "update",
      entityId: "t1",
      payload: { title: "a" },
    });
    await flush();
    assert.equal(runtime.status.getSnapshot().pendingCount, 1);
    assert.equal(runtime.status.getSnapshot().isOnline, false);

    offline = false;
    connectivity.goOnline();
    await flush();
    assert.equal(runtime.status.getSnapshot().pendingCount, 0);
    assert.equal(runtime.status.getSnapshot().isOnline, true);
  });

  it("replays queued write-throughs over the hydrated snapshot on start", async () => {
    const queuedCreate: OutboxOp = {
      opId: "op-1",
      entity: "task",
      kind: "create",
      entityId: "t-new",
      // JSON round-trip shape: ISO strings where runtime wants Dates.
      payload: {
        id: "t-new",
        title: "made offline",
        status: "inbox",
        kind: "user",
        createdAt: "2026-06-10T00:00:00.000Z",
        updatedAt: "2026-06-10T00:00:00.000Z",
      },
      enqueuedAt: 1,
      attempts: 0,
    };
    const queuedUpdate: OutboxOp = {
      opId: "op-2",
      entity: "task",
      kind: "update",
      entityId: "t-new",
      payload: { title: "edited offline" },
      enqueuedAt: 2,
      attempts: 0,
    };
    const store = memoryOutboxStore([queuedCreate, queuedUpdate]);
    const api = fakeApi(() => {
      throw new TypeError("offline");
    });
    const collection = fakeCollection();
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      refetchDebounceMs: 1,
    });
    runtime.registerCollection("task", collection);
    await runtime.start();
    await flush();

    const row = collection.rows.get("t-new");
    assert.ok(row, "queued create replayed into the collection");
    assert.equal(row.title, "edited offline");
    assert.ok(row.createdAt instanceof Date, "task dates revived");
    assert.equal(
      runtime.status.getSnapshot().pendingCount,
      2,
      "persisted ops stay queued while offline",
    );
  });

  it("resurrects through the registered collection on update-404", async () => {
    const store = memoryOutboxStore([
      {
        opId: "op-1",
        entity: "task",
        kind: "update",
        entityId: "t1",
        payload: { title: "edited" },
        enqueuedAt: 1,
        attempts: 0,
      },
    ]);
    const api = fakeApi((method) => {
      if (method === "PATCH") throw new ApiError("gone", 404, {});
      return {};
    });
    const collection = fakeCollection();
    collection.rows.set("t1", { id: "t1", title: "edited", status: "next" });
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
      refetchDebounceMs: 1,
    });
    runtime.registerCollection("task", collection);
    await runtime.start();
    await flush();

    const post = api.requests.find((r) => r.method === "POST");
    assert.ok(post, "task re-created");
    assert.equal(post.path, "/tasks");
    const body = post.body as { id: string; title: string };
    assert.notEqual(body.id, "t1", "resurrected under a fresh id");
    assert.equal(body.title, "edited");
    assert.equal(runtime.status.getSnapshot().pendingCount, 0);
  });

  it("clear() drops all queued ops", async () => {
    const store = memoryOutboxStore();
    const api = fakeApi(() => {
      throw new TypeError("offline");
    });
    const runtime = createOfflineRuntime({
      api,
      queryClient: new QueryClient(),
      outboxStore: store,
      connectivity: manualConnectivity(),
    });
    await runtime.start();
    await runtime.enqueue({ entity: "task", kind: "delete", entityId: "t1" });
    await runtime.clear();
    assert.equal(runtime.status.getSnapshot().pendingCount, 0);
    assert.deepEqual(await store.load(), []);
  });
});

describe("revivePayloadForWriteThrough", () => {
  it("revives task create payloads to Date-bearing rows", () => {
    const revived = revivePayloadForWriteThrough("task", "create", {
      id: "t1",
      title: "x",
      status: "inbox",
      kind: "user",
      createdAt: "2026-06-10T00:00:00.000Z",
      updatedAt: "2026-06-10T00:00:00.000Z",
    }) as { createdAt: Date };
    assert.ok(revived.createdAt instanceof Date);
  });

  it("revives date fields inside task update deltas", () => {
    const revived = revivePayloadForWriteThrough("task", "update", {
      dueDate: "2026-06-15T00:00:00.000Z",
    }) as { dueDate: Date };
    assert.ok(revived.dueDate instanceof Date);
  });

  it("passes non-task payloads through untouched", () => {
    const payload = { name: "P", createdAt: "2026-06-10T00:00:00.000Z" };
    assert.equal(
      revivePayloadForWriteThrough("project", "update", payload),
      payload,
    );
  });
});
