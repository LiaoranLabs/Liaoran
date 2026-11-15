import assert from "node:assert/strict";
import { test } from "node:test";
import type { MutateResult } from "@liaoran/sync/core";
import { ApiError } from "../http/errors.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createLocalDb } from "./store.ts";
import { readReplicaOutbox, readReplicaState } from "./storage-test-helper.ts";
import { createLocalFirstSyncRuntime } from "./sync-runtime.ts";
import {
  fakeSyncServer,
  projectRow,
  labelRow,
  taskRow,
  TASK_1,
  PROJECT_1,
  PROJECT_2,
  GENERATION_B,
  deferred,
  eventually,
  type WireMutation,
} from "./sync-test-helpers.ts";
import type { CanonicalEntityChange } from "../sync/oplog.ts";
import { SqliteSyncStorage } from "./sync-storage.ts";
import { SyncHttpTransport } from "./sync-transport.ts";
import { toSyncModelRow } from "../sync/engine/protocol.ts";

const put = (name: string, id = PROJECT_1): CanonicalEntityChange => ({
  op: "put",
  entity: "projects",
  row: projectRow(id, name),
});
function client(server = fakeSyncServer(), interval = 0) {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  const runtime = createLocalFirstSyncRuntime({
    db,
    api: server.api,
    localPushDelayMs: 50,
    reconcileIntervalMs: interval,
  });
  return { db, runtime, adapter, server };
}
test("startup rebuilds an old offline cache and bootstraps only server data", async (t) => {
  const { db, runtime, adapter, server } = client(
    fakeSyncServer([put("Server version")]),
  );
  t.after(() => db.close());
  await adapter.open();
  await adapter.execRaw(
    "CREATE TABLE sync_ops (payload_json TEXT); INSERT INTO sync_ops VALUES ('old unsynced edit')",
  );
  await runtime.start();
  await eventually(() => db.listProjects()[0]?.name === "Server version");
  assert.equal((await readReplicaState(adapter)).bootstrap_complete, 1);
  assert.equal(db.getPendingOperationCount(), 0);
  assert.equal(server.requests.length, 0);
  assert.ok(server.calls.some((path) => path.startsWith("/sync/bootstrap?")));
  assert.deepEqual(
    await adapter.select(
      "SELECT name FROM sqlite_master WHERE name='sync_ops'",
    ),
    [],
  );
});
test("native NDJSON bootstrap hydrates the actual SDK and synthetic label ids", async (t) => {
  const server = fakeSyncServer([
    put("Remote"),
    { op: "put", entity: "labels", row: labelRow("work") },
    { op: "put", entity: "tasks", row: taskRow(TASK_1, PROJECT_1) },
    {
      op: "put",
      entity: "task_labels",
      row: { taskId: TASK_1, labelName: "work" },
    },
  ]);
  const { db, runtime, adapter } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await eventually(() => db.listProjects()[0]?.name === "Remote");
  assert.equal((await readReplicaState(adapter)).bootstrap_complete, 1);
  assert.equal(db.getWatermark(), 4);
  assert.equal(db.listTasks()[0]?.labels?.[0]?.name, "work");
  assert.equal("id" in db.getEntityRow("labels", ["work"])!, false);
  assert.ok(server.calls.some((path) => path.startsWith("/sync/bootstrap?")));
  assert.ok(
    server.calls.every(
      (path) => !path.includes("since=") && !path.includes("schemaVersion="),
    ),
  );
});

test("delta requests leave page sizing to the server", async (t) => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  const transport = new SyncHttpTransport(storage);
  t.after(async () => {
    await transport.close();
    await storage.close();
  });
  const server = fakeSyncServer([put("Remote")]);
  await storage.open();
  await storage.setMeta({ generation: server.generation });
  transport.configure(server.api);
  transport.resume();

  const packet = await transport.fetchDeltas("0");
  assert.equal(packet.lastSyncId, "1");
  assert.equal(packet.actions[0]?.data.name, "Remote");
  const request = new URL(server.calls[0]!, "https://test");
  assert.equal(request.pathname, "/sync/deltas");
  assert.deepEqual([...request.searchParams.keys()].sort(), [
    "after",
    "generation",
    "schemaHash",
  ]);
  assert.equal(request.searchParams.get("after"), "0");
  assert.equal(request.searchParams.get("generation"), server.generation);
});

test("offline action is durably replayed across native bootstrap and sent once as an atomic group", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await db.restore();
  await runtime.enqueueChanges([put("First"), put("Second", PROJECT_2)]);
  const pending = await readReplicaOutbox(adapter);
  await runtime.start();
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0]?.batchId, pending[0]?.atomicGroupId);
  assert.equal(server.requests[0]?.transactions.length, 2);
  assert.deepEqual(
    db
      .listProjects()
      .map((row) => row.name)
      .sort(),
    ["First", "Second"],
  );
  const fields = Object.keys(server.requests[0]!.transactions[0]!).sort();
  assert.deepEqual(fields, [
    "action",
    "clientId",
    "clientTxId",
    "modelId",
    "modelName",
    "payload",
  ]);
});
test("remote field edits merge with queued field patches without full-row replacement", async (t) => {
  const server = fakeSyncServer([put("Base")]);
  const { db, runtime } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await eventually(() => db.listProjects().length === 1);
  runtime.stop();
  await db.restore();
  const before = db.getEntityRow("projects", [PROJECT_1])!;
  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: { ...before, name: "Local title" } },
  ]);
  server.append({
    op: "put",
    entity: "projects",
    row: {
      ...projectRow(PROJECT_1, "Base"),
      description: "Remote description",
    },
  });
  await runtime.start();
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(db.listProjects()[0]?.name, "Local title");
  assert.equal(db.listProjects()[0]?.description, "Remote description");
  assert.deepEqual(server.requests.at(-1)?.transactions[0]?.payload, {
    name: "Local title",
  });
});
test("remote deletions keep application selectors valid while local updates await rejection", async (t) => {
  const server = fakeSyncServer([
    put("Base"),
    { op: "put", entity: "tasks", row: taskRow(TASK_1, PROJECT_1) },
  ]);
  const { db, runtime, adapter } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await runtime.enqueueChanges([
    {
      op: "put",
      entity: "projects",
      row: { ...projectRow(PROJECT_1, "Base"), name: "Local project" },
    },
    {
      op: "put",
      entity: "tasks",
      row: { ...taskRow(TASK_1, PROJECT_1), title: "Local task" },
    },
  ]);
  const intent = (await readReplicaOutbox(adapter)).map(
    ({ clientTxId, payload }) => ({ clientTxId, payload }),
  );
  server.append({ op: "delete", entity: "tasks", key: [TASK_1] });
  server.append({ op: "delete", entity: "projects", key: [PROJECT_1] });
  const post = server.api.post;
  server.api.post = async () => {
    throw new Error("mutation response unavailable");
  };
  await runtime.pull();
  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.listTasks(), []);
  assert.deepEqual(
    (await readReplicaOutbox(adapter)).map(({ clientTxId, payload }) => ({
      clientTxId,
      payload,
    })),
    intent,
  );
  server.api.post = post;
  await runtime.pull();
  assert.equal(db.getPendingOperationCount(), 0);
  assert.equal(runtime.status.takeFailedOps().length, 2);
  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.listTasks(), []);
});

test("HTTP acceptance never removes an outbox group before its delta receipt fence", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await runtime.start();
  const originalGet = server.api.get;
  let holdDeltas = false;
  server.api.get = async <T>(path: string) => {
    if (holdDeltas) throw new Error("offline delta");
    return originalGet<T>(path);
  };
  const originalPost = server.api.post;
  server.api.post = async <T>(path: string, data?: unknown) => {
    const result = await originalPost<T>(path, data);
    holdDeltas = true;
    return result;
  };
  await runtime.enqueueChanges([put("Waiting"), put("Second", PROJECT_2)]);
  await runtime.pull();
  await eventually(async () =>
    (await readReplicaOutbox(adapter)).every(
      (tx) => tx.state === "awaitingSync",
    ),
  );
  assert.equal(db.getPendingOperationCount(), 2);
  holdDeltas = false;
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
});
test("lost mutation HTTP response retries the same immutable batch and transaction ids", async (t) => {
  const { db, runtime, server } = client();
  t.after(() => db.close());
  await runtime.start();
  const originalPost = server.api.post;
  let lose = true;
  server.api.post = async <T>(path: string, data?: unknown) => {
    const result = await originalPost<T>(path, data);
    if (lose) {
      lose = false;
      throw new Error("lost receipt");
    }
    return result;
  };
  await runtime.enqueueChanges([put("Durable")]);
  await runtime.pull();
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.ok(server.requests.length >= 2);
  assert.deepEqual(server.requests[0], server.requests[1]);
  assert.equal(server.log.length, 1);
});
test("generation replacement bootstraps and preserves offline patches", async (t) => {
  const server = fakeSyncServer([put("Old")]);
  const { db, runtime } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await eventually(() => db.listProjects()[0]?.name === "Old");
  runtime.stop();
  await db.restore();
  const row = db.getEntityRow("projects", [PROJECT_1])!;
  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: { ...row, name: "Local" } },
  ]);
  server.reset(GENERATION_B, [put("Restored")]);
  await runtime.start();
  await runtime.pull();
  await eventually(
    () =>
      db.getGeneration() === GENERATION_B &&
      db.getPendingOperationCount() === 0,
  );
  assert.equal(db.listProjects()[0]?.name, "Local");
});
test("stop aborts a late bootstrap and prevents it from publishing into a cleared account", async (t) => {
  const server = fakeSyncServer([put("Private")]);
  const { db, runtime } = client(server);
  t.after(() => db.close());
  const reached = deferred();
  const release = deferred<Response>();
  server.api.getStream = async (_path, signal) => {
    reached.resolve();
    return new Promise<Response>((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
      void release.promise.then(resolve);
    });
  };
  const starting = runtime.start();
  await reached.promise;
  runtime.stop();
  await runtime.clear();
  release.resolve(
    new Response(
      '{"_metadata_":{"lastSyncId":"1","generation":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","subscribedSyncGroups":[]}}\n{"type":"end","rowCount":0}\n',
    ),
  );
  await starting;
  assert.deepEqual(db.listProjects(), []);
  assert.equal(db.getWatermark(), 0);
  assert.equal(runtime.status.getSnapshot().pendingCount, 0);
});
test("bounded stream parsing rejects truncated snapshots without replacing the local cache", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  server.api.getStream = async () =>
    new Response(
      JSON.stringify({
        __class: "projects",
        ...projectRow(PROJECT_1, "Partial"),
      }) + "\n",
    );
  await runtime.start();
  assert.deepEqual(db.listProjects(), []);
  assert.equal((await readReplicaState(adapter)).bootstrap_complete, 0);
});
test("WebSocket hints and periodic reconciliation use SDK deltas; stop cancels the timer", async (t) => {
  const server = fakeSyncServer([put("First")]);
  const { db, runtime } = client(server, 20);
  t.after(() => db.close());
  await runtime.start();
  server.append(put("Without WS"));
  await eventually(() => db.listProjects()[0]?.name === "Without WS");
  server.append(put("With WS"));
  runtime.reconcile({
    remoteHead: server.log.length,
    generation: server.generation,
  });
  await eventually(() => db.listProjects()[0]?.name === "With WS");
  runtime.stop();
  await db.close();
  const calls = server.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(server.calls.length, calls);
});
test("transport uses the request abort epoch for delayed JSON mutation responses", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  const transport = new SyncHttpTransport(storage);
  const server = fakeSyncServer();
  const gate = deferred<MutateResult>();
  server.api.post = async <T>() => gate.promise as Promise<T>;
  transport.configure(server.api);
  transport.resume();
  const tx = {
    clientTxId: "a",
    clientId: "client",
    modelName: "projects",
    modelId: PROJECT_1,
    action: "I" as const,
    payload: projectRow(PROJECT_1),
    state: "queued" as const,
  };
  const pending = transport.mutate({
    batchId: "group",
    transactions: [tx],
  });
  await transport.close();
  await assert.rejects(pending, /cancelled/);
  gate.resolve({
    success: true,
    generation: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    lastSyncId: "1",
    results: [{ clientTxId: "a", success: true, syncId: "1" }],
  });
  assert.equal((await storage.getOutbox()).length, 0);
  await storage.close();
});
test("bootstrap upgrades preserve queued edits and reject new local writes", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await db.restore();
  await runtime.enqueueChanges([put("Keep")]);
  server.api.getStream = async () => {
    throw new ApiError("upgrade", 426, { error: "SYNC_UPGRADE_REQUIRED" });
  };
  await runtime.start();
  assert.equal(db.getPendingOperationCount(), 1);
  await eventually(() => runtime.status.getSnapshot().upgradeRequired);
  const queued = await readReplicaOutbox(adapter);
  const calls = server.calls.length;
  await assert.rejects(
    runtime.enqueueChanges([put("Must not save")]),
    /upgrade_required/,
  );
  await assert.rejects(runtime.enqueueChanges([]), /upgrade_required/);
  await runtime.start();
  await runtime.pull();
  assert.deepEqual(await readReplicaOutbox(adapter), queued);
  assert.equal(db.listProjects()[0]?.name, "Keep");
  assert.equal(server.calls.length, calls);
});

test("cold bootstrap keeps offline optimistic rows visible while mutation delivery is delayed", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await db.restore();
  await runtime.enqueueChanges([put("Offline")]);
  const originalPost = server.api.post;
  const reached = deferred();
  const gate = deferred();
  server.api.post = async <T>(path: string, data?: unknown) => {
    reached.resolve();
    await gate.promise;
    return originalPost<T>(path, data);
  };
  const start = runtime.start();
  await reached.promise;
  assert.equal((await readReplicaState(adapter)).bootstrap_complete, 1);
  assert.equal(db.listProjects()[0]?.name, "Offline");
  gate.resolve();
  await start;
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
});

test("permanent atomic rejection preserves recoverable patch details in failed status", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await runtime.start();
  await eventually(
    async () => (await readReplicaState(adapter)).bootstrap_complete === 1,
  );
  server.api.post = async <T>(_path: string, body?: unknown) => {
    const request = body as WireMutation;
    return {
      success: false,
      generation: server.generation,
      lastSyncId: "0",
      results: request.transactions.map((tx) => ({
        clientTxId: tx.clientTxId,
        success: false,
        errorCode: "INVALID_MUTATION",
        error: "Invalid edit",
      })),
    } as T;
  };
  await runtime.enqueueChanges([
    put("Recover this"),
    put("And this", PROJECT_2),
  ]);
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(db.listProjects().length, 0);
  const failed = runtime.status.takeFailedOps();
  assert.equal(failed.length, 2);
  assert.equal(
    (failed[0]?.op as { transaction: { payload: { name: string } } })
      .transaction.payload.name,
    "Recover this",
  );
});

test("a mutation protocol upgrade pauses the SDK without discarding or retrying offline edits", async (t) => {
  const { db, runtime, server, adapter } = client();
  t.after(() => db.close());
  await runtime.start();
  await eventually(
    async () => (await readReplicaState(adapter)).bootstrap_complete === 1,
  );
  let calls = 0;
  server.api.post = async () => {
    calls++;
    throw new ApiError("upgrade", 426, { code: "upgrade_required" });
  };
  await runtime.enqueueChanges([put("Keep offline")]);
  await runtime.pull();
  await eventually(() => runtime.status.getSnapshot().upgradeRequired);
  await runtime.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(calls, 1);
  await db.restore();
  assert.equal(db.getPendingOperationCount(), 1);
  const queued = await readReplicaOutbox(adapter);
  await assert.rejects(
    runtime.enqueueChanges([put("Must not save")]),
    /upgrade_required/,
  );
  assert.deepEqual(await readReplicaOutbox(adapter), queued);
  assert.equal(db.listProjects()[0]?.name, "Keep offline");
});

test("losing write permission pauses delivery, keeps reading remote updates and preserves edits through a replica reopen", async (t) => {
  const server = fakeSyncServer([put("Base")]);
  const { db, runtime, adapter } = client(server);
  t.after(() => db.close());
  await runtime.start();
  const post = server.api.post;
  let writable = false;
  const attempts: unknown[] = [];
  server.api.post = async <T>(path: string, body?: unknown) => {
    attempts.push(structuredClone(body));
    if (!writable)
      throw new ApiError("Your role does not allow this action", 403, {
        code: "space_permission_denied",
      });
    return post<T>(path, body);
  };
  await runtime.enqueueChanges([put("Keep edit"), put("Keep create", PROJECT_2)]);
  const queued = await readReplicaOutbox(adapter);
  await runtime.pull();
  await eventually(() => runtime.status.getSnapshot().permissionDenied);
  await runtime.pull();
  runtime.notifyWsConnected();
  runtime.requestDrain();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(attempts.length, 1);
  assert.equal(runtime.status.takeFailedOps().length, 0);
  assert.equal(runtime.status.getSnapshot().pendingCount, 2);
  await assert.rejects(runtime.enqueueChanges([put("Blocked new edit")]), (error: unknown) =>
    error instanceof ApiError && error.status === 403);
  server.append({ op: "put", entity: "labels", row: labelRow("viewer-read") });
  await runtime.pull();
  await eventually(() => db.listLabels().some(({ name }) => name === "viewer-read"));
  assert.equal(attempts.length, 1);
  assert.equal(runtime.status.getSnapshot().permissionDenied, true);
  await db.close();
  await db.restore();
  assert.deepEqual(await readReplicaOutbox(adapter), queued);
  assert.deepEqual(db.listProjects().map(({ name }) => name).sort(), ["Keep create", "Keep edit"]);
  writable = true;
  await runtime.start();
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(runtime.status.getSnapshot().permissionDenied, false);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.deepEqual(db.listProjects().map(({ name }) => name).sort(), ["Keep create", "Keep edit"]);
});

for (const fatal of [
  { status: 426, code: "SYNC_UPGRADE_REQUIRED" },
  { status: 403, code: "space_access_denied" },
] as const) {
  test("a suspended outbox still stops on a later " + fatal.status + " " + fatal.code, async (t) => {
    const server = fakeSyncServer([put("Base")]);
    const { db, runtime } = client(server);
    t.after(() => db.close());
    await runtime.start();
    server.api.post = async () => {
      throw new ApiError("Your role does not allow this action", 403, {
        code: "space_permission_denied",
      });
    };
    await runtime.enqueueChanges([put("Queued edit")]);
    await runtime.pull();
    await eventually(() => runtime.status.getSnapshot().permissionDenied);
    let reads = 0;
    server.api.get = async () => {
      reads++;
      throw new ApiError("fatal", fatal.status, { code: fatal.code });
    };
    await runtime.pull();
    runtime.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(reads, 1);
    assert.equal(runtime.status.getSnapshot().upgradeRequired, fatal.status === 426);
    assert.equal(db.getPendingOperationCount(), 1);
  });
}

for (const phase of ["bootstrap", "deltas"] as const) {
  test("a permission denial during " + phase + " retains the pending outbox until an explicit resume", async (t) => {
    const { db, runtime, adapter, server } = client(fakeSyncServer([put("Base")]));
    t.after(() => db.close());
    if (phase === "deltas") {
      await runtime.start();
      runtime.stop();
    }
    await db.restore();
    await runtime.enqueueChanges([put("Offline work")]);
    const queued = await readReplicaOutbox(adapter);
    const stream = server.api.getStream!;
    const get = server.api.get;
    let allowed = false;
    let calls = 0;
    const denied = () => {
      calls++;
      if (!allowed)
        throw new ApiError("Membership required", 403, { code: "space_access_denied" });
    };
    if (phase === "bootstrap") {
      server.api.getStream = async (path, signal) => {
        denied();
        return stream(path, signal);
      };
    } else {
      server.api.get = async <T>(path: string) => {
        denied();
        return get<T>(path);
      };
    }
    await runtime.start();
    await eventually(() => runtime.status.getSnapshot().permissionDenied);
    await db.restore();
    assert.deepEqual(await readReplicaOutbox(adapter), queued);
    assert.equal(db.listProjects()[0]?.name, "Offline work");
    assert.equal(runtime.status.takeFailedOps().length, 0);
    await runtime.pull();
    runtime.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(calls, 1);
    allowed = true;
    await runtime.start();
    await runtime.pull();
    await eventually(() => db.getPendingOperationCount() === 0);
    assert.equal(db.listProjects()[0]?.name, "Offline work");
  });
}

for (const httpStatus of [400, 409, 413, 422]) {
  test(
    "permanent HTTP " +
      httpStatus +
      " rejects the entire action without endless retries",
    async (t) => {
      const { db, runtime, server, adapter } = client();
      t.after(() => db.close());
      await runtime.start();
      await eventually(
        async () => (await readReplicaState(adapter)).bootstrap_complete === 1,
      );
      let calls = 0;
      server.api.post = async () => {
        calls++;
        throw new ApiError("invalid entity", httpStatus, {
          code: "entity_missing",
        });
      };
      await runtime.enqueueChanges([put("First"), put("Second", PROJECT_2)]);
      await runtime.pull();
      await eventually(() => db.getPendingOperationCount() === 0);
      await runtime.pull();
      assert.equal(calls, 1);
      assert.equal(runtime.status.takeFailedOps().length, 2);
      assert.deepEqual(db.listProjects(), []);
    },
  );
}

test("a late receipt removes its optimistic patch and reveals newer canonical edits", async (t) => {
  const server = fakeSyncServer([put("Base")]);
  const { db, runtime } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await eventually(() => db.listProjects()[0]?.name === "Base");
  const originalPost = server.api.post;
  let lose = true;
  server.api.post = async <T>(path: string, body?: unknown) => {
    const result = await originalPost<T>(path, body);
    if (lose) {
      lose = false;
      server.append(put("Newer remote title"));
      throw new Error("receipt lost after acceptance");
    }
    return result;
  };
  await runtime.enqueueChanges([put("Local title")]);
  await runtime.pull();
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(db.listProjects()[0]?.name, "Newer remote title");
});

test("an acknowledged natural-key ensure no-op restores canonical metadata", async (t) => {
  const canonical = { ...labelRow("work"), color: "red" };
  const server = fakeSyncServer([
    { op: "put", entity: "labels", row: canonical },
  ]);
  const { db, runtime } = client(server);
  t.after(() => db.close());
  await runtime.start();
  await eventually(() => db.listLabels()[0]?.color === "red");
  // This is the SDK operation captured by an offline create before another device's insert arrived.
  await db.getSyncClient().mutateAtomic([
    {
      modelName: "labels",
      modelId: "work",
      action: "I",
      payload: toSyncModelRow("labels", { ...canonical, color: "blue" }),
    },
  ]);
  assert.equal(db.listLabels()[0]?.color, "blue");
  await runtime.pull();
  await eventually(() => db.getPendingOperationCount() === 0);
  assert.equal(db.listLabels()[0]?.color, "red");
  assert.equal(server.log.length, 1);
});
