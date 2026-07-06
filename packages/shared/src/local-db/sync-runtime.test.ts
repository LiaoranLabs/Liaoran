import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  GENESIS_SYNC_HASH,
  type SyncHash,
  type SyncPullResponse,
  type SyncPushResponse,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";
import { createLocalFirstSyncRuntime } from "./sync-runtime.ts";

function createTestLocalDb() {
  return createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
}

function okPull(
  ops: SyncPullResponse["ops"],
  head: number,
  headHash: SyncHash = ops.at(-1)?.hash ?? GENESIS_SYNC_HASH,
): SyncPullResponse {
  return { ok: true, ops, head, headHash };
}

async function sqlOp(
  seq: number,
  statement: { sql: string; params: Array<string | number | boolean | null> },
  parentHash: SyncHash = GENESIS_SYNC_HASH,
): Promise<SyncPullResponse["ops"][number]> {
  return buildSequencedSyncOp({
    op: await buildClientSyncOp({
      opId: `remote-${seq}`,
      clientId: "remote",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: { statements: [statement] },
      hlc: `2026-06-28T00:00:00.000Z:${seq}:remote`,
      createdAt: "2026-06-28T00:00:00.000Z",
    }),
    seq,
    parentHash,
    applied: true,
  });
}

test("local db executes constrained SQL and exposes typed section rows", async () => {
  const db = createTestLocalDb();

  await db.execute([
    {
      sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
      params: ["section-1", "project-1", "Inbox", 1],
    },
  ]);

  assert.deepEqual(
    db.listSections().map((section) => ({
      id: section.id,
      projectId: section.projectId,
      title: section.title,
      orderNum: section.orderNum,
    })),
    [
      {
        id: "section-1",
        projectId: "project-1",
        title: "Inbox",
        orderNum: 1,
      },
    ],
  );
});

test("pull replays remote SQL ops and advances the local watermark", async () => {
  const db = createTestLocalDb();
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      return okPull(
        [
          await sqlOp(1, {
            sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
            params: ["project-1", "Remote Project", "active"],
          }),
        ],
        1,
      ) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "test" });

  await runtime.pull();

  assert.equal(db.getWatermark(), 1);
  assert.equal(db.listProjects()[0]?.name, "Remote Project");
});

test("reconcile coalesces concurrent remote sync pulls", async () => {
  const db = createTestLocalDb();
  let releasePull!: () => void;
  let markPullStarted!: () => void;
  const pullStarted = new Promise<void>((resolve) => {
    markPullStarted = resolve;
  });
  const pullGate = new Promise<void>((resolve) => {
    releasePull = resolve;
  });
  let pullCount = 0;
  const api: HttpClient = {
    get: async (path) => {
      pullCount += 1;
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      markPullStarted();
      await pullGate;
      return okPull([], 0) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });
  const refetchDone = new Promise<void>((resolve) => {
    const unsubscribe = runtime.subscribeRefetch(() => {
      unsubscribe();
      resolve();
    });
  });

  runtime.reconcile();
  await pullStarted;
  runtime.reconcile();
  await Promise.resolve();

  assert.equal(pullCount, 1);

  releasePull();
  await refetchDone;
  assert.equal(db.getWatermark(), 0);
});

test("reconcile lets pending drain own the catch-up pull", async () => {
  const db = createTestLocalDb();
  const pendingOp = await buildClientSyncOp({
    opId: "local-op-1",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE tasks SET title = ? WHERE id = ?",
          params: ["edited", "task-1"],
        },
      ],
    },
    createdAt: "2026-06-28T00:00:00.000Z",
  });
  await db.addPendingOp(pendingOp);

  let ack: SyncPushResponse["results"][number]["op"] | null = null;
  const pullPaths: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      pullPaths.push(path);
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      return ack ? (okPull([ack], 1) as never) : (okPull([], 0) as never);
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      ack = await buildSequencedSyncOp({
        op,
        seq: 1,
        parentHash: GENESIS_SYNC_HASH,
        applied: true,
      });
      return {
        ok: true,
        head: 1,
        results: [{ op: ack }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  runtime.reconcile();
  await runtime.drain();

  assert.deepEqual(pullPaths, ["/sync/pull?since=0&schemaVersion=6"]);
  assert.equal(db.getWatermark(), 1);
});

test("reconcile skips sync.changed pulls when the local cursor is current", async () => {
  const db = createTestLocalDb();
  const currentHash =
    "sha256:7777777777777777777777777777777777777777777777777777777777777777";
  await db.setSyncCursor(7, currentHash);
  let pullCount = 0;
  const api: HttpClient = {
    get: async () => {
      pullCount += 1;
      return okPull([], 7, currentHash) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  runtime.reconcile({ remoteHead: 7 });
  await Promise.resolve();

  assert.equal(pullCount, 0);
});

test("stale pull failure does not overwrite a later successful drain", async () => {
  const db = createTestLocalDb();
  const pendingOp = await buildClientSyncOp({
    opId: "local-op-1",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE tasks SET title = ? WHERE id = ?",
          params: ["edited", "task-1"],
        },
      ],
    },
    createdAt: "2026-06-28T00:00:00.000Z",
  });

  let releaseStalePull!: () => void;
  let markStalePullStarted!: () => void;
  const stalePullStarted = new Promise<void>((resolve) => {
    markStalePullStarted = resolve;
  });
  const stalePullGate = new Promise<void>((resolve) => {
    releaseStalePull = resolve;
  });
  let getCalls = 0;
  let ack: SyncPushResponse["results"][number]["op"] | null = null;
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      getCalls += 1;
      if (getCalls === 1) {
        markStalePullStarted();
        await stalePullGate;
        throw new Error("stale pull failed");
      }
      assert.ok(ack);
      return okPull([ack], 1) as never;
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      ack = await buildSequencedSyncOp({
        op,
        seq: 1,
        parentHash: GENESIS_SYNC_HASH,
        applied: true,
      });
      return {
        ok: true,
        head: 1,
        results: [{ op: ack }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  const stalePull = runtime.pull().catch(() => undefined);
  await stalePullStarted;
  await db.addPendingOp(pendingOp);
  await runtime.drain();
  assert.equal(runtime.status.getSnapshot().isOnline, true);
  assert.equal(db.getWatermark(), 1);

  releaseStalePull();
  await stalePull;

  assert.equal(runtime.status.getSnapshot().isOnline, true);
  assert.equal(db.getWatermark(), 1);
});

test("drain retries remote sync when offline even without pending ops", async () => {
  const db = createTestLocalDb();
  let getCalls = 0;
  const api: HttpClient = {
    get: async (path) => {
      getCalls += 1;
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      if (getCalls === 1) {
        throw new Error("temporary pull failure");
      }
      return okPull([], 0) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "mobile" });

  await assert.rejects(() => runtime.pull(), /temporary pull failure/);
  assert.equal(runtime.status.getSnapshot().isOnline, false);

  await runtime.drain();

  assert.equal(getCalls, 2);
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("stale pull success does not rewind a cursor advanced by drain", async () => {
  const db = createTestLocalDb();
  const pendingOp = await buildClientSyncOp({
    opId: "local-op-1",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE tasks SET title = ? WHERE id = ?",
          params: ["edited", "task-1"],
        },
      ],
    },
    createdAt: "2026-06-28T00:00:00.000Z",
  });

  let releaseStalePull!: () => void;
  let markStalePullStarted!: () => void;
  const stalePullStarted = new Promise<void>((resolve) => {
    markStalePullStarted = resolve;
  });
  const stalePullGate = new Promise<void>((resolve) => {
    releaseStalePull = resolve;
  });
  let getCalls = 0;
  let ack: SyncPushResponse["results"][number]["op"] | null = null;
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      getCalls += 1;
      if (getCalls === 1) {
        markStalePullStarted();
        await stalePullGate;
        return okPull([], 0) as never;
      }
      assert.ok(ack);
      return okPull([ack], 1) as never;
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      ack = await buildSequencedSyncOp({
        op,
        seq: 1,
        parentHash: GENESIS_SYNC_HASH,
        applied: true,
      });
      return {
        ok: true,
        head: 1,
        results: [{ op: ack }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  const stalePull = runtime.pull();
  await stalePullStarted;
  await db.addPendingOp(pendingOp);
  await runtime.drain();
  assert.equal(db.getWatermark(), 1);

  releaseStalePull();
  await stalePull;

  assert.equal(db.getWatermark(), 1);
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("enqueue applies local SQL immediately and pushes one SQL exec op", async () => {
  const db = createTestLocalDb();
  let pushed: unknown = null;
  let localAck: SyncPushResponse["results"][number]["op"] | null = null;
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      assert.ok(localAck);
      return okPull([localAck], 1) as never;
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      pushed = body;
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      localAck = await buildSequencedSyncOp({
        op,
        seq: 1,
        parentHash: GENESIS_SYNC_HASH,
        applied: true,
      });
      return {
        ok: true,
        head: 1,
        results: [{ op: localAck }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    clientId: "test-client",
    generateOpId: () => "local-op-1",
    now: () => Date.UTC(2026, 2, 1),
  });

  await runtime.enqueueStatements([
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["project-1", "Local Project", "active"],
    },
  ]);

  assert.equal(db.listProjects()[0]?.name, "Local Project");
  assert.deepEqual(pushed, {
    ops: [
      await buildClientSyncOp({
        opId: "local-op-1",
        clientId: "test-client",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
              params: ["project-1", "Local Project", "active"],
            },
          ],
        },
        hlc: "2026-03-01T00:00:00.000Z:0000:test-client",
        createdAt: "2026-03-01T00:00:00.000Z",
      }),
    ],
    schemaVersion: "6",
  });
  assert.equal(db.getWatermark(), 1);
  assert.equal(db.getPendingOps().length, 0);
});

test("enqueue records local SQL write failures before rethrowing", async () => {
  const db = createTestLocalDb();
  db.execute = async () => {
    throw new Error("SQLITE_CONSTRAINT: broken local write");
  };
  const api: HttpClient = {
    get: async () => {
      throw new Error("get should not be called");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    clientId: "mobile",
    generateOpId: () => "local-op-failed",
    now: () => Date.UTC(2026, 2, 1),
  });

  await assert.rejects(
    () =>
      runtime.enqueueStatements([
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["task-1", "Broken Task", "inbox", "user"],
        },
      ]),
    /broken local write/,
  );

  const failed = runtime.status.getSnapshot().failedOps;
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.message, "SQLITE_CONSTRAINT: broken local write");
  assert.equal(
    (failed[0]?.op as { opId?: string } | undefined)?.opId,
    "local-op-failed",
  );
  assert.equal(db.getPendingOps().length, 0);
});

test("drain normalizes legacy pending ops before pushing", async () => {
  const db = createTestLocalDb();
  await db.addPendingOp({
    opId: "legacy-op-1",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["legacy-task", "Legacy Task", "inbox", "user"],
        },
      ],
    },
    hlc: "2026-06-28T09:06:42.358Z:0000:web",
    createdAt: "2026-06-28T09:06:42.358Z",
  } as never);

  let pushed: unknown = null;
  let localAck: SyncPushResponse["results"][number]["op"] | null = null;
  const api: HttpClient = {
    get: async () => {
      assert.ok(localAck);
      return okPull([localAck], 1) as never;
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      pushed = body;
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      assert.match(op.payloadHash, /^sha256:[0-9a-f]{64}$/);
      assert.equal("hlc" in op, false);
      localAck = await buildSequencedSyncOp({
        op,
        seq: 1,
        parentHash: GENESIS_SYNC_HASH,
        applied: true,
      });
      return {
        ok: true,
        head: 1,
        results: [{ op: localAck }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.drain();

  assert.deepEqual(pushed, {
    ops: [
      await buildClientSyncOp({
        opId: "legacy-op-1",
        clientId: "web",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
              params: ["legacy-task", "Legacy Task", "inbox", "user"],
            },
          ],
        },
        createdAt: "2026-06-28T09:06:42.358Z",
      }),
    ],
    schemaVersion: "6",
  });
  assert.equal(db.getPendingOps().length, 0);
});

test("push catches up missing remote ops before advancing to the returned head", async () => {
  const db = createTestLocalDb();
  const existingHash =
    "sha256:8888888888888888888888888888888888888888888888888888888888888888";
  await db.setSyncCursor(8, existingHash);

  let localAck: SyncPushResponse["results"][number]["op"] | null = null;
  let remoteOp: SyncPullResponse["ops"][number] | null = null;
  const pullPaths: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      pullPaths.push(path);
      assert.equal(path, "/sync/pull?since=8&schemaVersion=6");
      assert.ok(localAck);
      remoteOp ??= await sqlOp(
        9,
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["mobile-task", "Mobile Task", "inbox", "user"],
        },
        existingHash,
      );
      return okPull(
        [
          remoteOp,
          localAck,
        ],
        10,
      ) as never;
    },
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      const op = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops[0];
      remoteOp ??= await sqlOp(
        9,
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["mobile-task", "Mobile Task", "inbox", "user"],
        },
        existingHash,
      );
      localAck = await buildSequencedSyncOp({
        op,
        seq: 10,
        parentHash: remoteOp.hash,
        applied: true,
      });
      return {
        ok: true,
        head: 10,
        results: [{ op: localAck }],
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    clientId: "web",
    generateOpId: () => "web-op-10",
  });

  await runtime.enqueueStatements([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["web-task", "Web Task", "inbox", "user"],
    },
  ]);

  assert.deepEqual(pullPaths, ["/sync/pull?since=8&schemaVersion=6"]);
  assert.deepEqual(
    db.listTasks().map((task) => task.id).sort(),
    ["mobile-task", "web-task"],
  );
  assert.equal(db.getWatermark(), 10);
  assert.equal(db.getPendingOps().length, 0);
});

test("pull refuses to advance past a sequence gap", async () => {
  const db = createTestLocalDb();
  await db.setSyncCursor(
    8,
    "sha256:8888888888888888888888888888888888888888888888888888888888888888",
  );
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=8&schemaVersion=6");
      return okPull(
        [
          await sqlOp(10, {
            sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
            params: ["gap-task", "Gap Task", "inbox", "user"],
          }),
        ],
        10,
      ) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await assert.rejects(() => runtime.pull(), /missing sync op 9/);

  assert.equal(db.getWatermark(), 8);
  assert.equal(
    db.listTasks().some((task) => task.id === "gap-task"),
    false,
  );
});

test("full pull rewinds a stale watermark to the contiguous applied prefix", async () => {
  const db = createTestLocalDb();
  await db.setWatermark(16);
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=0&schemaVersion=6");
      return okPull(
        [
          await sqlOp(1, {
            sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
            params: ["project-prefix", "Archived Prefix", "active"],
          }),
        ],
        16,
      ) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await assert.rejects(() => runtime.pull({ since: 0 }), /missing sync op 2/);

  assert.equal(db.getWatermark(), 1);
  assert.notEqual(db.getHeadHash(), GENESIS_SYNC_HASH);
  assert.equal(db.listProjects()[0]?.name, "Archived Prefix");
});

test("pull refuses a contiguous op with the wrong parent hash", async () => {
  const db = createTestLocalDb();
  await db.setSyncCursor(
    1,
    "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  );
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/pull?since=1&schemaVersion=6");
      return okPull(
        [
          await sqlOp(
            2,
            {
              sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
              params: ["bad-parent-task", "Bad Parent", "inbox", "user"],
            },
            "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          ),
        ],
        2,
      ) as never;
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await assert.rejects(() => runtime.pull(), /parent hash mismatch/);

  assert.equal(db.getWatermark(), 1);
  assert.equal(
    db.listTasks().some((task) => task.id === "bad-parent-task"),
    false,
  );
});

test("pull recovers from a local oplog replay failure with a fresh SQL dump", async () => {
  const db = createTestLocalDb();
  const localHash =
    "sha256:1111111111111111111111111111111111111111111111111111111111111111";
  const recoveryHash =
    "sha256:2222222222222222222222222222222222222222222222222222222222222222";
  await db.setSyncCursor(1, localHash);

  const incompatibleOp = await sqlOp(
    2,
    {
      sql: "INSERT INTO tasks (id, title, status, kind, server_only_column) VALUES (?, ?, ?, ?, ?)",
      params: [
        "bad-op-task",
        "Bad op task",
        "inbox",
        "user",
        "not-in-local-schema",
      ],
    },
    localHash,
  );
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=1&schemaVersion=6") {
        return okPull([incompatibleOp], 2) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 2,
          headHash: recoveryHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=recovery",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 2,
        headHash: recoveryHash,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=recovery");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('recovered-task', 'Recovered from dump', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=1&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=recovery",
  ]);
  assert.equal(db.getWatermark(), 2);
  assert.equal(db.getHeadHash(), recoveryHash);
  assert.deepEqual(
    db.listTasks().map((task) => task.id),
    ["recovered-task"],
  );
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("pull imports a dump returned directly by the pull response", async () => {
  const db = createTestLocalDb();
  const localHash =
    "sha256:1111111111111111111111111111111111111111111111111111111111111111";
  const dumpHash =
    "sha256:2222222222222222222222222222222222222222222222222222222222222222";
  await db.setSyncCursor(1, localHash);

  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/pull?since=1&schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 2,
          headHash: dumpHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=large-diff",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 2,
        headHash: dumpHash,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=large-diff");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('dump-task', 'Loaded from pull dump', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=1&schemaVersion=6",
    "/sync/bootstrap/dump?key=large-diff",
  ]);
  assert.equal(db.getWatermark(), 2);
  assert.equal(db.getHeadHash(), dumpHash);
  assert.deepEqual(
    db.listTasks().map((task) => task.id),
    ["dump-task"],
  );
});

test("pull recovers with bootstrap when the remote oplog head is behind the local cursor", async () => {
  const db = createTestLocalDb();
  await db.setSyncCursor(
    55,
    "sha256:5555555555555555555555555555555555555555555555555555555555555555",
  );
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=55&schemaVersion=6") {
        return okPull([], 0) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 0,
          headHash: GENESIS_SYNC_HASH,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=oplog-reset",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 0,
        headHash: GENESIS_SYNC_HASH,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=oplog-reset");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('dump-task', 'Recovered after oplog reset', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=55&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=oplog-reset",
  ]);
  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getHeadHash(), GENESIS_SYNC_HASH);
  assert.deepEqual(
    db.listTasks().map((task) => task.id),
    ["dump-task"],
  );
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("pull bootstraps when local data is empty but the cursor is already current", async () => {
  const db = createTestLocalDb();
  const currentHash =
    "sha256:7777777777777777777777777777777777777777777777777777777777777777";
  await db.setSyncCursor(7, currentHash);
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=7&schemaVersion=6") {
        return okPull([], 7, currentHash) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 7,
          headHash: currentHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=empty-local-current-cursor",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 7,
        headHash: currentHash,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=empty-local-current-cursor");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('current-dump-task', 'Recovered current dump', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=7&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=empty-local-current-cursor",
  ]);
  assert.equal(db.getWatermark(), 7);
  assert.deepEqual(
    db.listTasks().map((task) => task.id),
    ["current-dump-task"],
  );
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("pull recovers when the remote head hash differs at the same watermark", async () => {
  const db = createTestLocalDb();
  const localHash =
    "sha256:1717171717171717171717171717171717171717171717171717171717171717";
  const remoteHash =
    "sha256:2727272727272727272727272727272727272727272727272727272727272727";
  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["stale-local-task", "Stale local task", "inbox", "user"],
    },
  ]);
  await db.setSyncCursor(7, localHash);
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=7&schemaVersion=6") {
        return okPull([], 7, remoteHash) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 7,
          headHash: remoteHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=head-hash-mismatch",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 7,
        headHash: remoteHash,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=head-hash-mismatch");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('remote-current-task', 'Remote current task', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=7&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=head-hash-mismatch",
  ]);
  assert.equal(db.getWatermark(), 7);
  assert.equal(db.getHeadHash(), remoteHash);
  assert.deepEqual(
    db.listTasks().map((task) => task.id),
    ["remote-current-task"],
  );
});

test("pull does not repeatedly bootstrap a verified empty local dataset", async () => {
  const db = createTestLocalDb();
  const currentHash =
    "sha256:7777777777777777777777777777777777777777777777777777777777777777";
  await db.setSyncCursor(7, currentHash);
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=7&schemaVersion=6") {
        return okPull([], 7, currentHash) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 7,
          headHash: currentHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=empty-local-verified",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 7,
        headHash: currentHash,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=empty-local-verified");
      return "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);";
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();
  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=7&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=empty-local-verified",
    "/sync/pull?since=7&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 7);
  assert.deepEqual(db.listTasks(), []);
  assert.equal(runtime.status.getSnapshot().isOnline, true);
});

test("pull applies later remote ops normally after an oplog reset recovery", async () => {
  const db = createTestLocalDb();
  await db.setSyncCursor(
    55,
    "sha256:5555555555555555555555555555555555555555555555555555555555555555",
  );
  const remoteAfterReset = await sqlOp(1, {
    sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
    params: ["remote-after-reset", "Remote after reset", "inbox", "user"],
  });
  const calls: string[] = [];
  const api: HttpClient = {
    get: async (path) => {
      calls.push(path);
      if (path === "/sync/pull?since=55&schemaVersion=6") {
        return okPull([], 0) as never;
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        return okPull([remoteAfterReset], 1) as never;
      }
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 0,
          headHash: GENESIS_SYNC_HASH,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=oplog-reset",
            tables: ["tasks"],
          },
        },
        ops: [],
        head: 0,
        headHash: GENESIS_SYNC_HASH,
      } as never;
    },
    getText: async (path) => {
      calls.push(path);
      assert.equal(path, "/sync/bootstrap/dump?key=oplog-reset");
      return [
        "CREATE TABLE `tasks` (`id` TEXT PRIMARY KEY, `title` TEXT NOT NULL, `status` TEXT NOT NULL, `kind` TEXT NOT NULL, `project_id` TEXT, `section_id` TEXT, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `tasks` (`id`, `title`, `status`, `kind`, `project_id`, `section_id`, `created_at`, `updated_at`) VALUES ('dump-task', 'Recovered after oplog reset', 'inbox', 'user', NULL, NULL, '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.pull();
  await runtime.pull();

  assert.deepEqual(calls, [
    "/sync/pull?since=55&schemaVersion=6",
    "/sync/bootstrap?schemaVersion=6",
    "/sync/bootstrap/dump?key=oplog-reset",
    "/sync/pull?since=0&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 1);
  assert.deepEqual(
    db.listTasks()
      .map((task) => task.id)
      .sort(),
    ["dump-task", "remote-after-reset"],
  );
});

test("enqueue drains ops added while another drain is in flight", async () => {
  const db = createTestLocalDb();
  let releaseFirstPush!: () => void;
  let markFirstPushStarted!: () => void;
  const firstPushStarted = new Promise<void>((resolve) => {
    markFirstPushStarted = resolve;
  });
  const firstPushGate = new Promise<void>((resolve) => {
    releaseFirstPush = resolve;
  });
  const pushedBatches: string[][] = [];
  let seq = 0;
  let parentHash: SyncHash = GENESIS_SYNC_HASH;
  const api: HttpClient = {
    get: async () => okPull([], db.getWatermark(), db.getHeadHash()) as never,
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      const ops = (body as { ops: SyncPushResponse["results"][number]["op"][] })
        .ops;
      pushedBatches.push(ops.map((op) => op.opId));
      if (pushedBatches.length === 1) {
        markFirstPushStarted();
        await firstPushGate;
      }
      const results = [];
      for (const op of ops) {
        const sequenced = await buildSequencedSyncOp({
          op,
          seq: ++seq,
          parentHash,
          applied: true,
        });
        parentHash = sequenced.hash;
        results.push({ op: sequenced });
      }
      return {
        ok: true,
        head: seq,
        results,
      } satisfies SyncPushResponse as never;
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    clientId: "mobile",
    generateOpId: (() => {
      let next = 0;
      return () => `mobile-op-${++next}`;
    })(),
  });

  const first = runtime.enqueueStatements([
    {
      sql: "UPDATE tasks SET title = ? WHERE id = ?",
      params: ["first", "task-1"],
    },
  ]);
  await firstPushStarted;

  const second = runtime.enqueueStatements([
    {
      sql: "UPDATE tasks SET title = ? WHERE id = ?",
      params: ["second", "task-1"],
    },
  ]);
  releaseFirstPush();
  await Promise.all([first, second]);

  assert.deepEqual(pushedBatches, [["mobile-op-1"], ["mobile-op-2"]]);
  assert.equal(db.getPendingOps().length, 0);
});

test("start bootstraps genesis local SQLite from a SQLite dump before tailing ops", async () => {
  const db = createTestLocalDb();
  const baselineHash =
    "sha256:3333333333333333333333333333333333333333333333333333333333333333";
  const tail = await buildSequencedSyncOp({
    seq: 2,
    parentHash: baselineHash,
    applied: true,
    op: await buildClientSyncOp({
      opId: "remote-after-bootstrap",
      clientId: "remote",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: {
        statements: [
          {
            sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
            params: ["section-1", "project-1", "After Bootstrap", 1],
          },
        ],
      },
      createdAt: "2026-06-28T00:00:01.000Z",
    }),
  });
  const api: HttpClient = {
    get: async (path) => {
      assert.equal(path, "/sync/bootstrap?schemaVersion=6");
      return {
        ok: true,
        status: "ready",
        baseline: {
          seq: 1,
          headHash: baselineHash,
          schemaVersion: "3",
          createdAt: "2026-06-28T00:00:00.000Z",
          dump: {
            format: "sqlite-sql",
            url: "/api/sync/bootstrap/dump?key=baseline",
            tables: ["projects"],
          },
        },
        ops: [tail],
        head: 2,
        headHash: tail.hash,
      } as never;
    },
    getText: async (path) => {
      assert.equal(path, "/sync/bootstrap/dump?key=baseline");
      return [
        "CREATE TABLE `projects` (`id` TEXT PRIMARY KEY, `name` TEXT NOT NULL, `status` TEXT NOT NULL, `created_at` TEXT, `updated_at` TEXT);",
        "INSERT INTO `projects` (`id`, `name`, `status`, `created_at`, `updated_at`) VALUES ('project-1', 'Dump Project', 'active', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
      ].join("\n");
    },
    post: async () => {
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await runtime.start();

  assert.equal(db.listProjects()[0]?.name, "Dump Project");
  assert.equal(db.listSections()[0]?.title, "After Bootstrap");
  assert.equal(db.getWatermark(), 2);
  assert.equal(db.getHeadHash(), tail.hash);
});

test("a 426 upgrade-required response latches upgradeRequired and halts sync", async () => {
  const db = createTestLocalDb();
  await db.setSyncCursor(
    1,
    "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  );
  let gets = 0;
  let posts = 0;
  const api: HttpClient = {
    get: async () => {
      gets += 1;
      throw new ApiError("upgrade_required", 426, {
        ok: false,
        error: "upgrade_required",
        minSchemaVersion: "7",
        serverSchemaVersion: "7",
      });
    },
    post: async () => {
      posts += 1;
      throw new Error("post should not be called");
    },
    patch: async () => {
      throw new Error("patch should not be called");
    },
    put: async () => {
      throw new Error("put should not be called");
    },
    delete: async () => {
      throw new Error("delete should not be called");
    },
  };
  const runtime = createLocalFirstSyncRuntime({ api, db, clientId: "web" });

  await assert.rejects(runtime.pull());

  const snapshot = runtime.status.getSnapshot();
  assert.equal(snapshot.upgradeRequired, true);
  assert.equal(snapshot.isOnline, true);

  // Local-first writes still land locally, but nothing is pushed or pulled
  // again until the app is updated.
  await runtime.enqueueStatements([
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["project-1", "Local Project", "active"],
    },
  ]);
  assert.equal(db.listProjects()[0]?.name, "Local Project");
  assert.equal(db.getPendingOps().length, 1);
  assert.equal(posts, 0);
  assert.equal(gets, 1);

  // Direct pull() calls (hook-driven refreshes) are gated too — no further
  // doomed round-trips while the latch is set.
  await runtime.pull();
  assert.equal(gets, 1);
});
