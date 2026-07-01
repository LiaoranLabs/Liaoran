import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  ClientSyncOpSchema,
  GENESIS_SYNC_HASH,
  SyncBootstrapBaselineSchema,
  SyncBootstrapResponseSchema,
  SyncCatchupMessageSchema,
  SyncHelloMessageSchema,
  SyncPullResponseSchema,
  SyncPushRequestSchema,
  hashSyncPayload,
  normalizeSyncPushRequest,
  verifySequencedSyncOp,
} from "./oplog.ts";

test("parses a sql exec op", async () => {
  const op = ClientSyncOpSchema.parse(await buildClientSyncOp({
    opId: "op-sql-1",
    clientId: "test",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO sections (id, project_id, title) VALUES (?, ?, ?)",
          params: ["section-1", "project-1", "Inbox"],
        },
      ],
    },
    hlc: "2026-06-28T00:00:00.000Z:0000:test",
    createdAt: "2026-06-28T00:00:00.000Z",
  }));

  assert.equal(op.entity, "sql");
  assert.equal(op.kind, "exec");
  assert.equal(op.payload.statements.length, 1);
  assert.match(op.payloadHash, /^sha256:[0-9a-f]{64}$/);
});

test("client ops no longer require or retain hlc metadata", async () => {
  const op = await buildClientSyncOp({
    opId: "op-no-hlc",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE tasks SET title = ? WHERE id = ?",
          params: ["No HLC", "task-1"],
        },
      ],
    },
    hlc: "2026-06-28T09:06:42.358Z:0000:web",
    createdAt: "2026-06-28T09:06:42.358Z",
  });

  assert.equal("hlc" in op, false);
  assert.match(op.payloadHash, /^sha256:[0-9a-f]{64}$/);
});

test("push schema accepts ops without hlc", async () => {
  const op = await buildClientSyncOp({
    opId: "op-push-no-hlc",
    clientId: "web",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE tasks SET title = ? WHERE id = ?",
          params: ["No HLC", "task-1"],
        },
      ],
    },
    createdAt: "2026-06-28T09:06:42.358Z",
  });

  const push = SyncPushRequestSchema.parse({ ops: [op] });

  assert.equal(push.ops[0]?.opId, "op-push-no-hlc");
});

test("normalizes legacy push requests without payloadHash", async () => {
  const push = await normalizeSyncPushRequest({
    ops: [
      {
        opId: "op-legacy-push",
        clientId: "web",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: "UPDATE tasks SET title = ? WHERE id = ?",
              params: ["Legacy", "task-1"],
            },
          ],
        },
        hlc: "2026-06-28T09:06:42.358Z:0000:web",
        createdAt: "2026-06-28T09:06:42.358Z",
      },
    ],
  });

  assert.equal(push.ops[0]?.opId, "op-legacy-push");
  assert.match(push.ops[0]?.payloadHash ?? "", /^sha256:[0-9a-f]{64}$/);
  assert.equal("hlc" in push.ops[0]!, false);
});

test("normalizing push requests rejects mismatched payloadHash", async () => {
  await assert.rejects(
    () =>
      normalizeSyncPushRequest({
        ops: [
          {
            opId: "op-bad-payload-hash",
            clientId: "web",
            entity: "sql",
            entityId: "user-db",
            kind: "exec",
            payloadHash:
              "sha256:1111111111111111111111111111111111111111111111111111111111111111",
            payload: {
              statements: [
                {
                  sql: "UPDATE tasks SET title = ? WHERE id = ?",
                  params: ["Bad", "task-1"],
                },
              ],
            },
            createdAt: "2026-06-28T09:06:42.358Z",
          },
        ],
      }),
    /payload hash mismatch/,
  );
});

test("rejects legacy section ops before they reach UserData", () => {
  assert.throws(
    () =>
      ClientSyncOpSchema.parse({
        opId: "op-section-create-1",
        clientId: "rest:sections",
        entity: "section",
        entityId: "11111111-1111-4111-8111-111111111111",
        kind: "create",
        payload: {
          projectId: "project-1",
          title: "Inbox",
          description: null,
          orderNum: 10,
        },
        hlc: "2026-06-28T00:00:00.000Z:0000:rest",
        createdAt: "2026-06-28T00:00:00.000Z",
      }),
    /Invalid input/,
  );
});

test("rejects unsupported sync entities before they reach UserData", () => {
  assert.throws(
    () =>
      ClientSyncOpSchema.parse({
        opId: "op-task-1",
        clientId: "rest:tasks",
        entity: "task",
        entityId: "task-1",
        kind: "update",
        payload: { title: "Not migrated yet" },
        hlc: "2026-06-28T00:00:00.000Z:0000:rest",
        createdAt: "2026-06-28T00:00:00.000Z",
      }),
    /Invalid input/,
  );
});

test("parses hello, push, catchup, and pull response envelopes", async () => {
  const pendingOp = await buildClientSyncOp({
    opId: "op-sql-2",
    clientId: "mobile:test",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO sections (id, project_id, title) VALUES (?, ?, ?)",
          params: [
            "22222222-2222-4222-8222-222222222222",
            "project-2",
            "Later",
          ],
        },
      ],
    },
    hlc: "2026-06-28T00:02:00.000Z:0000:mobile",
    createdAt: "2026-06-28T00:02:00.000Z",
  });

  const hello = SyncHelloMessageSchema.parse({
    t: "hello",
    clientId: "mobile:test",
    since: 4,
    pending: [pendingOp],
  });
  assert.equal(hello.since, 4);
  assert.equal(hello.pending.length, 1);

  const push = SyncPushRequestSchema.parse({ ops: [pendingOp] });
  assert.equal(push.ops[0]?.opId, "op-sql-2");

  const sequenced = await buildSequencedSyncOp({
    op: pendingOp,
    seq: 5,
    parentHash: GENESIS_SYNC_HASH,
    applied: true,
  });
  const catchup = SyncCatchupMessageSchema.parse({
    t: "catchup",
    ops: [sequenced],
    head: 5,
  });
  assert.equal(catchup.head, 5);

  const pull = SyncPullResponseSchema.parse({
    ok: true,
    ops: [sequenced],
    head: 5,
    headHash: sequenced.hash,
  });
  assert.equal(pull.ops[0]?.seq, 5);
});

test("computes stable payload and sequenced hashes", async () => {
  const first = await buildClientSyncOp({
    opId: "op-hash-1",
    clientId: "mobile:test",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["task-1", "Task", "inbox", "user"],
        },
      ],
    },
    hlc: "2026-06-28T00:03:00.000Z:0000:mobile",
    createdAt: "2026-06-28T00:03:00.000Z",
  });
  const second = await buildClientSyncOp({ ...first, payloadHash: undefined });

  assert.equal(first.payloadHash, second.payloadHash);

  const sequenced = await buildSequencedSyncOp({
    op: first,
    seq: 1,
    parentHash: GENESIS_SYNC_HASH,
    applied: true,
  });

  await verifySequencedSyncOp(sequenced, GENESIS_SYNC_HASH);
  assert.equal(sequenced.parentHash, GENESIS_SYNC_HASH);
  assert.match(sequenced.hash, /^sha256:[0-9a-f]{64}$/);
});

test("hashing works when Web Crypto subtle digest is unavailable", async () => {
  const payload = {
    statements: [
      {
        sql: "UPDATE tasks SET title = ? WHERE id = ?",
        params: ["Fallback", "task-1"],
      },
    ],
  };
  const expected = await hashSyncPayload(payload);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    value: {},
    configurable: true,
  });
  try {
    assert.equal(await hashSyncPayload(payload), expected);
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "crypto", descriptor);
    }
  }
});

test("rejects sequenced ops when payload or parent hash does not match", async () => {
  const op = await buildSequencedSyncOp({
    op: await buildClientSyncOp({
      opId: "op-hash-2",
      clientId: "web:test",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: {
        statements: [
          {
            sql: "UPDATE tasks SET title = ? WHERE id = ?",
            params: ["Before", "task-1"],
          },
        ],
      },
      hlc: "2026-06-28T00:04:00.000Z:0000:web",
      createdAt: "2026-06-28T00:04:00.000Z",
    }),
    seq: 2,
    parentHash: GENESIS_SYNC_HASH,
    applied: true,
  });

  await assert.rejects(
    () =>
      verifySequencedSyncOp(
        {
          ...op,
          payload: {
            statements: [
              {
                sql: "UPDATE tasks SET title = ? WHERE id = ?",
                params: ["After", "task-1"],
              },
            ],
          },
        },
        GENESIS_SYNC_HASH,
      ),
    /payload hash mismatch/,
  );
  await assert.rejects(
    () => verifySequencedSyncOp(op, "sha256:1111111111111111111111111111111111111111111111111111111111111111"),
    /parent hash mismatch/,
  );
});

test("parses a sync bootstrap SQLite dump baseline envelope", () => {
  const baseline = SyncBootstrapBaselineSchema.parse({
    seq: 12,
    headHash:
      "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    schemaVersion: "3",
    createdAt: "2026-06-28T00:00:00.000Z",
    dump: {
      format: "sqlite-sql",
      url: "/api/sync/bootstrap/dump?key=sync-export.sql",
      expiresAt: "2026-06-28T00:05:00.000Z",
      tables: [
        "projects",
        "sections",
        "tasks",
        "labels",
        "task_labels",
        "comments",
        "notifications",
      ],
    },
  });

  assert.equal(baseline.seq, 12);
  assert.equal(baseline.schemaVersion, "3");
  assert.equal(baseline.dump.format, "sqlite-sql");
  assert.equal(baseline.dump.tables[0], "projects");
  assert.equal(baseline.dump.tables.includes("areas" as never), false);
});

test("parses a pending sync bootstrap response", () => {
  const response = SyncBootstrapResponseSchema.parse({
    ok: true,
    status: "pending",
    retryAfterMs: 1000,
    head: 0,
    headHash: GENESIS_SYNC_HASH,
  });

  assert.equal(response.head, 0);
  assert.equal(response.status, "pending");
});

test("parses a ready sync bootstrap response at genesis", () => {
  const response = SyncBootstrapResponseSchema.parse({
    ok: true,
    status: "ready",
    baseline: {
      seq: 0,
      headHash: GENESIS_SYNC_HASH,
      schemaVersion: "3",
      createdAt: "2026-06-28T00:00:00.000Z",
      dump: {
        format: "sqlite-sql",
        url: "/api/sync/bootstrap/dump?key=genesis.sql",
        tables: ["projects"],
      },
    },
    ops: [],
    head: 0,
    headHash: GENESIS_SYNC_HASH,
  });

  assert.equal(response.head, 0);
  assert.equal(response.status, "ready");
  assert.equal(response.baseline.headHash, GENESIS_SYNC_HASH);
});

test("parses a ready sync pull response with a dump baseline", () => {
  const response = SyncPullResponseSchema.parse({
    ok: true,
    status: "ready",
    baseline: {
      seq: 12,
      headHash:
        "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      schemaVersion: "3",
      createdAt: "2026-06-28T00:00:00.000Z",
      dump: {
        format: "sqlite-sql",
        url: "/api/sync/bootstrap/dump?key=large-diff.sql",
        tables: ["projects"],
      },
    },
    ops: [],
    head: 12,
    headHash:
      "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });

  assert.equal("status" in response, true);
  if (!("status" in response)) throw new Error("expected pull dump response");
  assert.equal(response.status, "ready");
  assert.equal(response.baseline.seq, 12);
});
