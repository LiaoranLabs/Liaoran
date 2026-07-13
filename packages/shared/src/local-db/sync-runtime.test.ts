import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import type {
  EntityBootstrapRows,
  EntityPushRequest,
  ProjectSyncRow,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";
import { createLocalFirstSyncRuntime } from "./sync-runtime.ts";
import type { LocalDb } from "./types.ts";

const NOW = "2026-07-13T00:00:00.000Z";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

function uuid(index: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${index.toString(16).padStart(12, "0")}`;
}

function projectRow(name: string, id = PROJECT_ID): ProjectSyncRow {
  return {
    id,
    name,
    description: null,
    backgroundUrl: null,
    pmAgentId: null,
    archivedAt: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function emptyRows(): EntityBootstrapRows {
  return {
    projects: [],
    sections: [],
    tasks: [],
    labels: [],
    task_labels: [],
    comments: [],
    notifications: [],
  };
}

function createApi(handlers: {
  get?: (path: string) => unknown | Promise<unknown>;
  post?: (path: string, body: unknown) => unknown | Promise<unknown>;
}): HttpClient {
  const unavailable = (method: string) => async () => {
    throw new Error(`${method} should not be called`);
  };
  return {
    get: (async <T>(path: string) => (await handlers.get?.(path)) as T),
    post: (async <T>(path: string, body?: unknown) =>
      (await handlers.post?.(path, body)) as T),
    patch: unavailable("patch"),
    put: unavailable("put"),
    delete: unavailable("delete"),
  };
}

async function enqueueProjects(db: LocalDb, count: number): Promise<void> {
  for (let index = 1; index <= count; index += 1) {
    await db.enqueueLocalChanges(
      [
        {
          sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
          params: [uuid(index), `Project ${index}`, "active"],
        },
      ],
      NOW,
    );
  }
}

async function markBootstrapped(db: LocalDb, head = 0): Promise<void> {
  const result = await db.replaceFromBootstrap({
    expectedWatermark: db.getWatermark(),
    head,
    rows: emptyRows(),
  });
  assert.equal(result, "applied");
}

test("Push sends direct entity changes before bootstrap and Pull", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await enqueueProjects(db, 55);
  const calls: string[] = [];
  const pushed: EntityPushRequest[] = [];
  const api = createApi({
    async post(path, body) {
      assert.equal(path, "/sync/push");
      const request = body as EntityPushRequest;
      pushed.push(request);
      calls.push(`push:${request.changes.length}`);
      return { head: 55 };
    },
    async get(path) {
      if (path.startsWith("/sync/bootstrap")) {
        calls.push("bootstrap");
        return {
          mode: "snapshot",
          schemaVersion: "6",
          head: 55,
          rows: {
            ...emptyRows(),
            projects: pushed[0]!.changes.map((change) => {
              assert.equal(change.op, "put");
              assert.equal(change.entity, "projects");
              return (change as { row: ProjectSyncRow }).row;
            }),
          },
        };
      }
      calls.push("pull");
      assert.equal(path, "/sync/pull?since=55&schemaVersion=6");
      return { mode: "diff", head: 55, nextSince: 55, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(calls, ["push:55", "bootstrap", "pull"]);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0]?.schemaVersion, "6");
  assert.equal(pushed[0]?.changes.every((change) => change.op === "put"), true);
  assert.equal(JSON.stringify(pushed).includes("name\":\"project.create"), false);
  assert.equal(JSON.stringify(pushed).includes("opId"), false);
  assert.equal(JSON.stringify(pushed).includes("sql"), false);
  assert.equal(db.getPendingChanges().length, 0);
  assert.equal(db.isBootstrapRequired(), false);
  runtime.stop();
  await db.close();
});

test("Pull accepts sequence gaps and applies every page through head", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (path.startsWith("/sync/bootstrap")) {
        return {
          mode: "snapshot",
          schemaVersion: "6",
          head: 0,
          rows: emptyRows(),
        };
      }
      if (path.includes("since=0")) {
        return {
          mode: "diff",
          head: 10,
          nextSince: 3,
          changes: [
            {
              seq: 3,
              change: {
                op: "put",
                entity: "projects",
                row: projectRow("Page one"),
              },
            },
          ],
        };
      }
      assert.equal(path, "/sync/pull?since=3&schemaVersion=6");
      return {
        mode: "diff",
        head: 10,
        nextSince: 10,
        changes: [
          {
            seq: 10,
            change: {
              op: "put",
              entity: "projects",
              row: projectRow("Page two"),
            },
          },
        ],
      };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/bootstrap?schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=3&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 10);
  assert.equal(db.listProjects()[0]?.name, "Page two");
  runtime.stop();
  await db.close();
});

test("an empty terminal Pull is an observable no-op", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db, 1);
  let revisionAtGet = -1;
  let refetches = 0;
  let gets = 0;
  const api = createApi({
    async get(path) {
      gets += 1;
      revisionAtGet = db.getRevision();
      assert.equal(path, "/sync/pull?since=1&schemaVersion=6");
      return { mode: "diff", head: 1, nextSince: 1, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });
  runtime.subscribeRefetch(() => {
    refetches += 1;
  });

  await runtime.start();

  assert.equal(gets, 1);
  assert.equal(db.getRevision(), revisionAtGet);
  assert.equal(refetches, 0);
  runtime.reconcile({ remoteHead: 1 });
  runtime.notifyWsConnected();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(gets, 1);
  runtime.stop();
  await db.close();
});

test("a persistently stale Pull response does not self-schedule", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  db.applyPullPage = async () => "stale";
  let gets = 0;
  const api = createApi({
    async get() {
      gets += 1;
      if (gets > 1) throw new Error("stale Pull response was retried");
      return {
        mode: "diff",
        head: 1,
        nextSince: 1,
        changes: [
          {
            seq: 1,
            change: {
              op: "put",
              entity: "projects",
              row: projectRow("Remote"),
            },
          },
        ],
      };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.equal(gets, 1);
  assert.equal(runtime.status.getSnapshot().isOnline, true);
  runtime.stop();
  await db.close();
});

test("an invalid Push acknowledgement leaves the exact pending facts intact", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  await enqueueProjects(db, 1);
  const api = createApi({
    async post() {
      return { outcomes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.equal(db.getPendingChanges().length, 1);
  assert.equal(runtime.status.getSnapshot().isOnline, false);
  runtime.stop();
  await db.close();
});

test("a newer local Put cannot be deleted by an older in-flight Push", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  await db.enqueueLocalChanges(
    [
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: [PROJECT_ID, "First", "active"],
      },
    ],
    NOW,
  );
  let release!: (value: unknown) => void;
  let markStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const firstResponse = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  const pushed: EntityPushRequest[] = [];
  const api = createApi({
    async post(_path, body) {
      pushed.push(body as EntityPushRequest);
      if (pushed.length === 1) {
        markStarted();
        return firstResponse;
      }
      return { head: 2 };
    },
    async get() {
      return { mode: "diff", head: 0, nextSince: 0, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  const starting = runtime.start();
  await firstStarted;
  await db.enqueueLocalChanges(
    [
      {
        sql: "UPDATE projects SET name = ? WHERE id = ?",
        params: ["Latest", PROJECT_ID],
      },
    ],
    "2026-07-13T00:00:01.000Z",
  );
  release({ head: 1 });
  await starting;

  assert.equal(pushed.length, 2);
  const names = pushed.map((request) => {
    const change = request.changes[0]!;
    assert.equal(change.op, "put");
    assert.equal(change.entity, "projects");
    return (change as { row: ProjectSyncRow }).row.name;
  });
  assert.deepEqual(names, ["First", "Latest"]);
  assert.deepEqual(db.getPendingChanges(), []);
  runtime.stop();
  await db.close();
});

test("a response released after stop fails the runtime epoch guard", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  let release!: (value: unknown) => void;
  let markStarted!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const response = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  const api = createApi({
    async get() {
      markStarted();
      return response;
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  const starting = runtime.start();
  await requestStarted;
  runtime.stop();
  release({
    mode: "snapshot",
    schemaVersion: "6",
    head: 9,
    rows: { ...emptyRows(), projects: [projectRow("Too late")] },
  });
  await starting;

  assert.equal(db.getWatermark(), 0);
  assert.equal(db.isBootstrapRequired(), true);
  assert.deepEqual(db.listProjects(), []);
  await db.close();
});

test("a stale HTTP 426 released after stop cannot pause a newer runtime epoch", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  let reject!: (reason: unknown) => void;
  let markStarted!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const response = new Promise<never>((_resolve, rejectResponse) => {
    reject = rejectResponse;
  });
  const api = createApi({
    async get() {
      markStarted();
      return response;
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  const starting = runtime.start();
  await requestStarted;
  runtime.stop();
  reject(
    new ApiError("upgrade required", 426, {
      mode: "upgrade_required",
      requiredSchemaVersion: "6",
    }),
  );
  await starting;

  assert.equal(runtime.status.getSnapshot().upgradeRequired, false);
  assert.equal(db.getWatermark(), 0);
  await db.close();
});

test("HTTP 426 pauses sync and rejects new local changes", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  let getCount = 0;
  const api = createApi({
    async get() {
      getCount += 1;
      throw new ApiError("upgrade required", 426, {
        mode: "upgrade_required",
        requiredSchemaVersion: "6",
      });
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.equal(runtime.status.getSnapshot().upgradeRequired, true);
  await assert.rejects(() => runtime.enqueueChanges([]), /upgrade_required/);
  runtime.reconcile();
  await Promise.resolve();
  assert.equal(getCount, 1);
  assert.equal(db.getPendingChanges().length, 0);
  runtime.stop();
  await db.close();
});

test("Push prefixes respect the encoded one-megabyte request limit", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  for (let index = 1; index <= 40; index += 1) {
    await db.enqueueLocalChanges(
      [
        {
          sql: "INSERT INTO comments (id, task_id, user_id, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          params: [
            uuid(index),
            PROJECT_ID,
            PROJECT_ID,
            "x".repeat(30_000),
            NOW,
            NOW,
          ],
        },
      ],
      `${NOW}:${index}`,
    );
  }
  const bodies: EntityPushRequest[] = [];
  const api = createApi({
    async post(_path, body) {
      const request = body as EntityPushRequest;
      bodies.push(request);
      return { head: bodies.length };
    },
    async get() {
      return { mode: "diff", head: 0, nextSince: 0, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.ok(bodies.length > 1);
  for (const body of bodies) {
    assert.ok(
      new TextEncoder().encode(JSON.stringify(body)).byteLength <= 1_000_000,
    );
  }
  assert.equal(db.getPendingChanges().length, 0);
  runtime.stop();
  await db.close();
});
