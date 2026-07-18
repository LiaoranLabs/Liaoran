import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import type {
  CommentSyncRow,
  EntityPushRequest,
  ProjectSyncRow,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";
import { createLocalFirstSyncRuntime } from "./sync-runtime.ts";
import type { LocalDb } from "./types.ts";

const NOW = "2026-07-13T00:00:00.000Z";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const GENERATION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GENERATION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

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

function createApi(handlers: {
  get?: (path: string) => unknown | Promise<unknown>;
  post?: (path: string, body: unknown) => unknown | Promise<unknown>;
}): HttpClient {
  const unavailable = (method: string) => async () => {
    throw new Error(`${method} should not be called`);
  };
  return {
    get: (async <T>(path: string) => {
      const value = await handlers.get?.(path);
      if (
        value &&
        typeof value === "object" &&
        "mode" in value &&
        ((value as { mode?: unknown }).mode === "diff" ||
          (value as { mode?: unknown }).mode === "bootstrap_required") &&
        !("generation" in value)
      ) {
        return { ...value, generation: GENERATION_A } as T;
      }
      return value as T;
    }) as HttpClient["get"],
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
          op: "put",
          entity: "projects",
          row: projectRow(`Project ${index}`, uuid(index)),
        },
      ],
      NOW,
    );
  }
}

async function markBootstrapped(
  db: LocalDb,
  head = 0,
  generation = GENERATION_A,
): Promise<void> {
  const result = await db.applyBootstrapPullPage({
    expectedWatermark: db.getWatermark(),
    generation,
    nextSince: head,
    changes: [],
  });
  if (head === 0) {
    assert.equal(result, "published");
    return;
  }
  assert.equal(result, "staged");
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: head,
      generation,
      nextSince: head,
      changes: [],
    }),
    "published",
  );
}

test("Push drains before Pull-based bootstrap staging", async () => {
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
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        calls.push("pull:0");
        return {
          mode: "diff",
          head: 55,
          nextSince: 55,
          changes: pushed[0]!.changes.map((change, index) => {
            assert.equal(change.op, "put");
            assert.equal(change.entity, "projects");
            return { seq: index + 1, change };
          }),
        };
      }
      calls.push("pull:55");
      assert.equal(path, "/sync/pull?since=55&schemaVersion=6");
      return { mode: "diff", head: 55, nextSince: 55, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(calls, ["push:55", "pull:0", "pull:55"]);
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

test("Pull-based bootstrap accepts sequence gaps and publishes only after an empty confirmation", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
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
      if (path === "/sync/pull?since=3&schemaVersion=6") {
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
      }
      assert.equal(path, "/sync/pull?since=10&schemaVersion=6");
      return { mode: "diff", head: 10, nextSince: 10, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=3&schemaVersion=6",
    "/sync/pull?since=10&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 10);
  assert.equal(db.listProjects()[0]?.name, "Page two");
  runtime.stop();
  await db.close();
});

test("Pull-based bootstrap resumes its persisted staging watermark after a network failure and restart", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  const firstPaths: string[] = [];
  const firstRuntime = createLocalFirstSyncRuntime({
    db,
    api: createApi({
      async get(path) {
        firstPaths.push(path);
        if (path === "/sync/pull?since=0&schemaVersion=6") {
          return {
            mode: "diff",
            head: 4,
            nextSince: 4,
            changes: [
              {
                seq: 4,
                change: {
                  op: "put",
                  entity: "projects",
                  row: projectRow("Persisted"),
                },
              },
            ],
          };
        }
        assert.equal(path, "/sync/pull?since=4&schemaVersion=6");
        throw new Error("offline during confirmation");
      },
    }),
  });

  await firstRuntime.start();

  assert.deepEqual(firstPaths, [
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=4&schemaVersion=6",
  ]);
  assert.equal(db.getBootstrapWatermark(), 4);
  assert.equal(db.getBootstrapGeneration(), GENERATION_A);
  assert.equal(db.getWatermark(), 0);
  assert.deepEqual(db.listProjects(), []);
  firstRuntime.stop();

  const resumedPaths: string[] = [];
  const resumedRuntime = createLocalFirstSyncRuntime({
    db,
    api: createApi({
      async get(path) {
        resumedPaths.push(path);
        assert.equal(path, "/sync/pull?since=4&schemaVersion=6");
        return { mode: "diff", head: 4, nextSince: 4, changes: [] };
      },
    }),
  });
  await resumedRuntime.start();

  assert.deepEqual(resumedPaths, ["/sync/pull?since=4&schemaVersion=6"]);
  assert.equal(db.getWatermark(), 4);
  assert.equal(db.getGeneration(), GENERATION_A);
  assert.equal(db.getBootstrapWatermark(), null);
  assert.equal(db.getBootstrapGeneration(), null);
  assert.equal(db.listProjects()[0]?.name, "Persisted");
  resumedRuntime.stop();
  await db.close();
});

test("bootstrap_required during staging discards the old stage and restarts Pull from zero", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 5,
      changes: [
        {
          seq: 5,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow("Discarded", uuid(1)),
          },
        },
      ],
    }),
    "staged",
  );
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (path === "/sync/pull?since=5&schemaVersion=6") {
        return { mode: "bootstrap_required", head: 2 };
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        return {
          mode: "diff",
          head: 2,
          nextSince: 2,
          changes: [
            {
              seq: 2,
              change: {
                op: "put",
                entity: "projects",
                row: projectRow("Replacement", uuid(2)),
              },
            },
          ],
        };
      }
      assert.equal(path, "/sync/pull?since=2&schemaVersion=6");
      return { mode: "diff", head: 2, nextSince: 2, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/pull?since=5&schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=2&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 2);
  assert.equal(db.getBootstrapWatermark(), null);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: uuid(2), name: "Replacement" }],
  );
  runtime.stop();
  await db.close();
});

test("ordinary Pull requests an empty confirmation after a non-empty page at head", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (path === "/sync/pull?since=0&schemaVersion=6") {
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
                row: projectRow("Ordinary"),
              },
            },
          ],
        };
      }
      assert.equal(path, "/sync/pull?since=1&schemaVersion=6");
      return { mode: "diff", head: 1, nextSince: 1, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=1&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 1);
  assert.equal(db.listProjects()[0]?.name, "Ordinary");
  runtime.stop();
  await db.close();
});

test("an equal remote head still checks generation without changing local state", async () => {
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
  assert.equal(gets, 2);
  assert.equal(db.getRevision(), revisionAtGet);
  assert.equal(refetches, 0);
  runtime.stop();
  await db.close();
});

test("a new generation above the old watermark rebuilds instead of applying its diff", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 10,
      changes: [
        {
          seq: 10,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow("Ghost", uuid(1)),
          },
        },
      ],
    }),
    "staged",
  );
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 10,
      generation: GENERATION_A,
      nextSince: 10,
      changes: [],
    }),
    "published",
  );

  const replacement = projectRow("Replacement", uuid(2));
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (path === "/sync/pull?since=10&schemaVersion=6") {
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 12,
          nextSince: 12,
          changes: [
            {
              seq: 12,
              change: { op: "put", entity: "projects", row: replacement },
            },
          ],
        };
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        // The first new-generation diff must be discarded before the
        // authoritative rebuild starts; the old live projection remains intact
        // and observable until the final empty confirmation swaps staging.
        assert.equal(db.getWatermark(), 10);
        assert.equal(db.getGeneration(), GENERATION_A);
        assert.deepEqual(
          db.listProjects().map(({ id, name }) => ({ id, name })),
          [{ id: uuid(1), name: "Ghost" }],
        );
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 12,
          nextSince: 12,
          changes: [
            {
              seq: 12,
              change: { op: "put", entity: "projects", row: replacement },
            },
          ],
        };
      }
      assert.equal(path, "/sync/pull?since=12&schemaVersion=6");
      return {
        mode: "diff",
        generation: GENERATION_B,
        head: 12,
        nextSince: 12,
        changes: [],
      };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/pull?since=10&schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=12&schemaVersion=6",
  ]);
  assert.equal(db.getGeneration(), GENERATION_B);
  assert.equal(db.getWatermark(), 12);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: uuid(2), name: "Replacement" }],
  );
  runtime.stop();
  await db.close();
});

test("a new generation at the same remote head rebuilds after WebSocket reconciliation", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 1,
      changes: [
        {
          seq: 1,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow("Ghost", uuid(1)),
          },
        },
      ],
    }),
    "staged",
  );
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 1,
      generation: GENERATION_A,
      nextSince: 1,
      changes: [],
    }),
    "published",
  );

  let reset = false;
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (!reset) {
        assert.equal(path, "/sync/pull?since=1&schemaVersion=6");
        return {
          mode: "diff",
          generation: GENERATION_A,
          head: 1,
          nextSince: 1,
          changes: [],
        };
      }
      if (path === "/sync/pull?since=1&schemaVersion=6") {
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 1,
          nextSince: 1,
          changes: [],
        };
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 1,
          nextSince: 1,
          changes: [
            {
              seq: 1,
              change: {
                op: "put",
                entity: "projects",
                row: projectRow("Replacement", uuid(2)),
              },
            },
          ],
        };
      }
      throw new Error(`unexpected Pull ${path}`);
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });
  await runtime.start();

  reset = true;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const unsubscribe = runtime.status.subscribe(() => {
    if (paths.length >= 4 && !runtime.status.getSnapshot().isSyncing) finish();
  });
  runtime.reconcile({ remoteHead: 1 });
  await finished;
  unsubscribe();

  assert.deepEqual(paths, [
    "/sync/pull?since=1&schemaVersion=6",
    "/sync/pull?since=1&schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=1&schemaVersion=6",
  ]);
  assert.equal(db.getGeneration(), GENERATION_B);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: uuid(2), name: "Replacement" }],
  );
  runtime.stop();
  await db.close();
});

test("a generation change during staging discards the old stage and restarts at zero", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 5,
      changes: [
        {
          seq: 5,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow("Discarded", uuid(1)),
          },
        },
      ],
    }),
    "staged",
  );
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (path === "/sync/pull?since=5&schemaVersion=6") {
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 6,
          nextSince: 6,
          changes: [],
        };
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        return {
          mode: "diff",
          generation: GENERATION_B,
          head: 6,
          nextSince: 6,
          changes: [
            {
              seq: 6,
              change: {
                op: "put",
                entity: "projects",
                row: projectRow("Replacement", uuid(2)),
              },
            },
          ],
        };
      }
      assert.equal(path, "/sync/pull?since=6&schemaVersion=6");
      return {
        mode: "diff",
        generation: GENERATION_B,
        head: 6,
        nextSince: 6,
        changes: [],
      };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await runtime.start();

  assert.deepEqual(paths, [
    "/sync/pull?since=5&schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=6&schemaVersion=6",
  ]);
  assert.equal(db.getGeneration(), GENERATION_B);
  assert.equal(db.getBootstrapGeneration(), null);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: uuid(2), name: "Replacement" }],
  );
  runtime.stop();
  await db.close();
});

test("a remote head behind the live watermark triggers destructive Pull rebuild", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db, 10);
  const paths: string[] = [];
  const api = createApi({
    async get(path) {
      paths.push(path);
      if (paths.length === 1) {
        assert.equal(path, "/sync/pull?since=10&schemaVersion=6");
        return { mode: "diff", head: 10, nextSince: 10, changes: [] };
      }
      if (paths.length === 2) {
        assert.equal(path, "/sync/pull?since=10&schemaVersion=6");
        return { mode: "bootstrap_required", head: 5 };
      }
      if (path === "/sync/pull?since=0&schemaVersion=6") {
        return { mode: "diff", head: 5, nextSince: 5, changes: [] };
      }
      assert.equal(path, "/sync/pull?since=5&schemaVersion=6");
      return { mode: "diff", head: 5, nextSince: 5, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });
  await runtime.start();

  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const unsubscribe = runtime.status.subscribe(() => {
    if (paths.length >= 4 && !runtime.status.getSnapshot().isSyncing) finish();
  });
  runtime.reconcile({ remoteHead: 5 });
  await finished;
  unsubscribe();

  assert.deepEqual(paths, [
    "/sync/pull?since=10&schemaVersion=6",
    "/sync/pull?since=10&schemaVersion=6",
    "/sync/pull?since=0&schemaVersion=6",
    "/sync/pull?since=5&schemaVersion=6",
  ]);
  assert.equal(db.getWatermark(), 5);
  assert.equal(db.isBootstrapRequired(), false);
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
    [{ op: "put", entity: "projects", row: projectRow("First") }],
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
    [{ op: "put", entity: "projects", row: projectRow("Latest") }],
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
    mode: "diff",
    head: 9,
    nextSince: 9,
    changes: [
      {
        seq: 9,
        change: {
          op: "put",
          entity: "projects",
          row: projectRow("Too late"),
        },
      },
    ],
  });
  await starting;

  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getBootstrapWatermark(), null);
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
    const row: CommentSyncRow = {
      id: uuid(index),
      taskId: PROJECT_ID,
      userId: PROJECT_ID,
      agentTaskId: null,
      text: "x".repeat(30_000),
      createdAt: NOW,
      updatedAt: NOW,
    };
    await db.enqueueLocalChanges(
      [{ op: "put", entity: "comments", row }],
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

test("a poke matching head and generation skips the Pull; mismatches Pull", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await markBootstrapped(db);
  let gets = 0;
  const api = createApi({
    async get() {
      gets += 1;
      return { mode: "diff", head: 0, nextSince: 0, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });
  await runtime.start();
  const settled = gets;

  // Same head + same generation: a WS reconnect greeting must not Pull.
  runtime.reconcile({ remoteHead: 0, generation: GENERATION_A });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(gets, settled);

  // A generation-less poke cannot prove the lineage; it must Pull.
  runtime.reconcile({ remoteHead: 0 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(gets, settled + 1);

  // A different generation must Pull even at an equal head.
  runtime.reconcile({ remoteHead: 0, generation: GENERATION_B });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(gets, settled + 2);

  // A higher head must Pull even when the generation matches.
  runtime.reconcile({ remoteHead: 5, generation: GENERATION_A });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(gets, settled + 3);

  runtime.stop();
  await db.close();
});

test("a failed restore rolls the runtime back so pokes cannot pull", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  db.restore = async () => {
    throw new Error("Error: sqlite3_open_v2");
  };
  let gets = 0;
  const api = createApi({
    async get() {
      gets += 1;
      return { mode: "diff", head: 0, nextSince: 0, changes: [] };
    },
  });
  const runtime = createLocalFirstSyncRuntime({ api, db });

  await assert.rejects(() => runtime.start(), /sqlite3_open_v2/);

  runtime.reconcile({ remoteHead: 8, generation: GENERATION_B });
  runtime.reconcile();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(gets, 0);
  runtime.stop();
});

test("local edits coalesce into one push inside the delay window", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.open();
  await markBootstrapped(db);

  const pushed: Array<{ changes: Array<{ row: { name?: string } }> }> = [];
  const api = createApi({
    post: async (path, body) => {
      assert.equal(path, "/sync/push");
      pushed.push(body as (typeof pushed)[number]);
      return { head: pushed.length };
    },
    get: async () => ({ mode: "diff", head: 1, nextSince: 1, changes: [] }),
  });
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    localPushDelayMs: 40,
  });
  await runtime.start();
  pushed.length = 0;

  // Three rapid edits to the SAME row: only the last state may push.
  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: projectRow("draft-1") },
  ]);
  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: projectRow("draft-2") },
  ]);
  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: projectRow("final") },
  ]);
  assert.equal(pushed.length, 0); // nothing pushed inside the window

  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0]?.changes.length, 1);
  assert.equal(pushed[0]?.changes[0]?.row.name, "final");
  assert.equal(db.getPendingChanges().length, 0);

  runtime.stop();
  await db.close();
});

test("requestDrain flushes the coalescing window immediately", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.open();
  await markBootstrapped(db);

  const pushed: unknown[] = [];
  const api = createApi({
    post: async (_path, body) => {
      pushed.push(body);
      return { head: pushed.length };
    },
    get: async () => ({ mode: "diff", head: 1, nextSince: 1, changes: [] }),
  });
  const runtime = createLocalFirstSyncRuntime({
    api,
    db,
    localPushDelayMs: 60_000,
  });
  await runtime.start();
  pushed.length = 0;

  await runtime.enqueueChanges([
    { op: "put", entity: "projects", row: projectRow("urgent") },
  ]);
  assert.equal(pushed.length, 0);
  runtime.requestDrain();
  await runtime.drain();
  assert.equal(pushed.length, 1);

  runtime.stop();
  await db.close();
});
