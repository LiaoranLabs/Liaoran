import { env } from "cloudflare:test";
import {
  LOCAL_DB_SCHEMA_VERSION,
  MIN_SUPPORTED_SCHEMA_VERSION,
  buildClientSyncOp,
} from "@liaoran/shared";
import { inArray } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import { seedSampleInbox } from "../src/services/sample-inbox";
import { shouldServeSyncPullDump } from "../src/sync/user-data";
import { staleSyncSchema } from "../src/user-data";

async function provisionUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `SQL ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, userData);
  const projectId = crypto.randomUUID();
  await db.insert(schema.projects).values({
    id: projectId,
    name: "SQL Sync Project",
  });
  const oplog = env.UserData.get(env.UserData.idFromName(userId));
  return { db, oplog, projectId, userData, userId };
}

async function push(oplog: DurableObjectStub, userId: string, ops: unknown[]) {
  return oplog.fetch(
    new Request("http://user-data/sync/push", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-liaoran-user-id": userId,
      },
      body: JSON.stringify({ ops }),
    }),
  );
}

async function pull(oplog: DurableObjectStub, userId: string, since: number) {
  return oplog.fetch(
    new Request(`http://user-data/sync/pull?since=${since}`, {
      headers: { "x-liaoran-user-id": userId },
    }),
  );
}

async function bootstrap(oplog: DurableObjectStub, userId: string) {
  return oplog.fetch(
    new Request("http://user-data/sync/bootstrap", {
      headers: { "x-liaoran-user-id": userId },
    }),
  );
}

async function readBootstrapDump(
  oplog: DurableObjectStub,
  userId: string,
  dumpUrl: string,
) {
  const url = new URL(dumpUrl, "http://user-data");
  return oplog.fetch(
    new Request(`http://user-data/sync/bootstrap/dump${url.search}`, {
      headers: { "x-liaoran-user-id": userId },
    }),
  );
}

async function connect(oplog: DurableObjectStub) {
  const response = await oplog.fetch(
    new Request("http://user-data/connect", {
      headers: { upgrade: "websocket" },
    }),
  );
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  expect(socket).toBeTruthy();
  const messages: string[] = [];
  socket!.accept();
  socket!.addEventListener("message", (event) => {
    messages.push(String(event.data));
  });
  return { socket: socket!, messages };
}

async function connectWithMethod(oplog: DurableObjectStub, method: string) {
  return oplog.fetch(
    new Request("http://user-data/connect", {
      method,
    }),
  );
}

async function waitForMessage(
  messages: string[],
  predicate: (message: string) => boolean,
): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Expected websocket message. Received: ${messages.join(", ")}`);
}

async function sqlOp(opId: string, statements: unknown[]) {
  return buildClientSyncOp({
    opId,
    clientId: "test:sql",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: { statements },
    hlc: `2026-06-28T00:00:00.000Z:${opId}:test`,
    createdAt: "2026-06-28T00:00:00.000Z",
  });
}

describe("UserData sql ops", () => {
  it("switches pull to dump only when the diff op count exceeds the limit", () => {
    expect(shouldServeSyncPullDump(2, 3)).toBe(false);
    expect(shouldServeSyncPullDump(3, 3)).toBe(false);
    expect(shouldServeSyncPullDump(4, 3)).toBe(true);
  });

  it("only routes connect requests over GET", async () => {
    const { oplog } = await provisionUserDb();

    const response = await connectWithMethod(oplog, "POST");

    expect(response.status).toBe(404);
  });

  it("applies a constrained SQL op to D1 and exposes it through pull", async () => {
    const { db, oplog, projectId, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();

    const res = await push(oplog, userId, [
      await sqlOp("op-sql-section-create", [
        {
          sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
          params: [sectionId, projectId, "SQL Section", 1],
        },
      ]),
    ]);

    expect(res.status).toBe(200);
    const sections = await db.select().from(schema.sections);
    expect(sections.some((row) => row.id === sectionId)).toBe(true);

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{ entity: string; kind: string; opId: string }>;
    };
    expect(body.ops).toHaveLength(1);
    expect(body.ops[0]).toMatchObject({
      entity: "sql",
      kind: "exec",
      opId: "op-sql-section-create",
    });
  });

  it("broadcasts a sync.changed event after ingesting SQL ops", async () => {
    const { oplog, projectId, userId } = await provisionUserDb();
    const { socket, messages } = await connect(oplog);
    const sectionId = crypto.randomUUID();

    const res = await push(oplog, userId, [
      await sqlOp("op-sql-broadcast", [
        {
          sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
          params: [sectionId, projectId, "Broadcast Section", 1],
        },
      ]),
    ]);

    expect(res.status).toBe(200);
    const message = await waitForMessage(messages, (raw) =>
      raw.includes('"type":"sync.changed"'),
    );
    expect(JSON.parse(message)).toMatchObject({
      type: "sync.changed",
      head: 2,
      opCount: 1,
    });
    socket.close();
  });

  it("routes direct writes for synced tables through UserData", async () => {
    const { db, oplog, projectId, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();

    const [section] = await db
      .insert(schema.sections)
      .values({
        id: sectionId,
        projectId,
        title: "Direct Drizzle Section",
      })
      .returning();

    expect(section?.id).toBe(sectionId);
    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{
        clientId: string;
        entity: string;
        payload: { statements: Array<{ sql: string }> };
      }>;
    };
    expect(body.ops).toHaveLength(1);
    expect(body.ops[0]?.clientId).toBe("cloud");
    expect(body.ops[0]?.entity).toBe("sql");
    expect(body.ops[0]?.payload.statements[0]?.sql.toLowerCase()).toContain(
      "insert into sections",
    );
  });

  it("canonicalizes non-portable cloud writes into portable sync ops", async () => {
    const { db, oplog, userData, userId } = await provisionUserDb();
    const taskId = crypto.randomUUID();

    await userData.query(
      userId,
      "ALTER TABLE tasks ADD COLUMN runtime_note TEXT",
    );

    const createRes = await push(oplog, userId, [
      await sqlOp("op-sql-nonportable-bypass-base", [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: [taskId, "Original title", "inbox", "user"],
        },
      ]),
    ]);
    expect(createRes.status).toBe(200);

    const result = await userData.query(
      userId,
      "WITH next_values(title, note) AS (SELECT ?, ?) UPDATE tasks SET title = (SELECT title FROM next_values), runtime_note = (SELECT note FROM next_values) WHERE id = ?",
      ["Canonical title", "Runtime note", taskId],
    );
    expect(result.rows).toEqual([]);

    const rows = await db
      .select({ title: schema.tasks.title })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, [taskId]));
    expect(rows[0]?.title).toBe("Canonical title");
    const dynamicRows = await userData.query(
      userId,
      "SELECT title, runtime_note FROM tasks WHERE id = ?",
      [taskId],
    );
    expect(dynamicRows.rows[0]).toEqual(["Canonical title", "Runtime note"]);

    const pullRes = await pull(oplog, userId, 2);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{
        clientId: string;
        payload: { statements: Array<{ sql: string; params: unknown[] }> };
      }>;
    };
    expect(body.ops).toHaveLength(1);
    expect(body.ops[0]?.clientId).toBe("cloud");
    const statement = body.ops[0]?.payload.statements[0];
    expect(statement?.sql.toLowerCase()).toContain("insert into tasks");
    expect(statement?.sql.toLowerCase()).toContain("on conflict(id)");
    expect(statement?.sql.toLowerCase()).toContain("runtime_note");
    expect(statement?.sql.toLowerCase()).not.toMatch(/\b(with|select|join)\b/);
    expect(statement?.params).toContain("Canonical title");
    expect(statement?.params).toContain("Runtime note");
  });

  it("seeds the onboarding sample inbox as one sync SQL op", async () => {
    const { db, oplog, userId } = await provisionUserDb();

    const result = await seedSampleInbox(db, env.UserData, userId);

    expect(result.created).toBe(true);
    expect(result.taskIds).toHaveLength(5);

    const seededTasks = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, result.taskIds));
    expect(seededTasks).toHaveLength(5);

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{
        clientId: string;
        entity: string;
        payload: { statements: Array<{ sql: string }> };
      }>;
    };
    expect(body.ops).toHaveLength(1);
    expect(body.ops[0]?.clientId).toBe("cloud");
    expect(body.ops[0]?.entity).toBe("sql");
    expect(body.ops[0]?.payload.statements).toHaveLength(11);
    expect(body.ops[0]?.payload.statements[0]?.sql).toContain(
      "INSERT INTO labels",
    );
    expect(
      body.ops[0]?.payload.statements.filter((statement) =>
        statement.sql.includes("INSERT INTO tasks"),
      ),
    ).toHaveLength(5);
    expect(
      body.ops[0]?.payload.statements.filter((statement) =>
        statement.sql.includes("INSERT INTO task_labels"),
      ),
    ).toHaveLength(5);
  });

  it("applies task updates through the oplog so other clients can pull them", async () => {
    const { db, oplog, userId } = await provisionUserDb();
    const taskId = crypto.randomUUID();

    const createRes = await push(oplog, userId, [
      await sqlOp("op-sql-task-create", [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: [taskId, "Mobile task", "inbox", "user"],
        },
      ]),
    ]);
    expect(createRes.status).toBe(200);

    const updateRes = await push(oplog, userId, [
      await sqlOp("op-sql-task-update", [
        {
          sql: "UPDATE tasks SET status = ?, title = ? WHERE id = ?",
          params: ["done", "Mobile task updated", taskId],
        },
      ]),
    ]);
    expect(updateRes.status).toBe(200);

    const rows = await db
      .select({ title: schema.tasks.title, status: schema.tasks.status })
      .from(schema.tasks);
    expect(rows.find((row) => row.title === "Mobile task updated")).toEqual({
      title: "Mobile task updated",
      status: "done",
    });

    const pullRes = await pull(oplog, userId, 2);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{ opId: string; payload: { statements: Array<{ sql: string }> } }>;
    };
    expect(body.ops.map((op) => op.opId)).toEqual(["op-sql-task-update"]);
    expect(body.ops[0]?.payload.statements[0]?.sql).toBe(
      "UPDATE tasks SET status = ?, title = ? WHERE id = ?",
    );
  });

  it("canonicalizes duplicate SQL inserts into upserts before appending the op", async () => {
    const { db, oplog, userId } = await provisionUserDb();
    const taskId = crypto.randomUUID();

    const createRes = await push(oplog, userId, [
      await sqlOp("op-sql-task-create-conflict-base", [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: [taskId, "Original", "inbox", "user"],
        },
      ]),
    ]);
    expect(createRes.status).toBe(200);

    const duplicateRes = await push(oplog, userId, [
      await sqlOp("op-sql-task-create-conflict-duplicate", [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: [taskId, "Duplicate", "inbox", "user"],
        },
      ]),
    ]);
    expect(duplicateRes.status).toBe(200);

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{ opId: string; payload: { statements: Array<{ sql: string }> } }>;
    };
    const duplicateOp = body.ops.find(
      (op) => op.opId === "op-sql-task-create-conflict-duplicate",
    );
    expect(duplicateOp?.payload.statements[0]?.sql.toLowerCase()).toContain(
      "on conflict(id) do update",
    );
    expect(body.ops.map((op) => op.opId)).toContain(
      "op-sql-task-create-conflict-duplicate",
    );

    const rows = await db.select({ title: schema.tasks.title }).from(schema.tasks);
    expect(rows.find((row) => row.title === "Duplicate")).toBeDefined();
  });

  it("treats duplicate label SQL inserts and task label links as idempotent", async () => {
    const { db, oplog, userId } = await provisionUserDb();
    const taskId = crypto.randomUUID();
    const labelName = `label-${crypto.randomUUID()}`;

    const createRes = await push(oplog, userId, [
      await sqlOp("op-sql-label-link-create", [
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: [taskId, "Label target", "inbox", "user"],
        },
        {
          sql: "INSERT INTO labels (name, kind, color) VALUES (?, ?, ?)",
          params: [labelName, "label", "red"],
        },
        {
          sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
          params: [taskId, labelName],
        },
      ]),
    ]);
    expect(createRes.status).toBe(200);

    const duplicateRes = await push(oplog, userId, [
      await sqlOp("op-sql-label-link-duplicate", [
        {
          sql: "INSERT INTO labels (name, kind, color) VALUES (?, ?, ?)",
          params: [labelName, "label", "blue"],
        },
        {
          sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
          params: [taskId, labelName],
        },
      ]),
    ]);
    expect(duplicateRes.status).toBe(200);

    const labels = await db.select().from(schema.labels);
    expect(labels.filter((label) => label.name === labelName)).toEqual([
      expect.objectContaining({ name: labelName, color: "blue" }),
    ]);

    const links = await db.select().from(schema.taskLabels);
    expect(
      links.filter(
        (link) => link.taskId === taskId && link.labelName === labelName,
      ),
    ).toHaveLength(1);

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as {
      ops: Array<{ opId: string; payload: { statements: Array<{ sql: string }> } }>;
    };
    expect(body.ops.map((op) => op.opId)).toEqual(
      expect.arrayContaining([
        "op-sql-label-link-create",
        "op-sql-label-link-duplicate",
      ]),
    );
    const duplicateOp = body.ops.find(
      (op) => op.opId === "op-sql-label-link-duplicate",
    );
    expect(duplicateOp?.payload.statements.map((statement) =>
      statement.sql.toLowerCase(),
    )).toEqual([
      expect.stringContaining("on conflict(name) do update"),
      expect.stringContaining("on conflict(task_id, label_name) do nothing"),
    ]);
  });

  it("rejects unsafe SQL before appending the op", async () => {
    const { oplog, userId } = await provisionUserDb();

    const res = await push(oplog, userId, [
      await sqlOp("op-sql-drop", [{ sql: "DROP TABLE sections", params: [] }]),
    ]);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "SQL op contains a forbidden statement",
    });

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as { ops: unknown[] };
    expect(body.ops).toHaveLength(0);
  });

  it("rejects SQL ops with a mismatched payload hash", async () => {
    const { oplog, projectId, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();
    const op = await sqlOp("op-sql-bad-payload-hash", [
      {
        sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
        params: [sectionId, projectId, "Bad Hash", 1],
      },
    ]);

    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let res: Response | null = null;
    let errorCalls: unknown[][] = [];
    try {
      res = await push(oplog, userId, [
        {
          ...op,
          payloadHash:
            "sha256:1111111111111111111111111111111111111111111111111111111111111111",
        },
      ]);
      errorCalls = [...error.mock.calls];
    } finally {
      error.mockRestore();
    }

    if (!res) throw new Error("missing sync push response");
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining("payload hash mismatch"),
    });
    const syncPushLog = errorCalls
      .map(([line]) => (typeof line === "string" ? JSON.parse(line) : null))
      .find((line) => line?.tag === "sync-push");
    expect(syncPushLog).toMatchObject({
      level: "critical",
      tag: "sync-push",
      msg: "request rejected",
      userId,
      status: 400,
      phase: "parse",
      opCount: 1,
      opIds: ["op-sql-bad-payload-hash"],
      clientIds: ["test:sql"],
      error: expect.stringContaining("payload hash mismatch"),
    });

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const body = (await pullRes.json()) as { ops: unknown[] };
    expect(body.ops).toHaveLength(0);
  });

  it("accepts legacy SQL push ops without payloadHash", async () => {
    const { db, oplog, projectId, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();

    const res = await push(oplog, userId, [
      {
        opId: "op-sql-legacy-no-payload-hash",
        clientId: "web",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
              params: [sectionId, projectId, "Legacy Push", 1],
            },
          ],
        },
        hlc: "2026-06-28T09:06:42.358Z:0000:web",
        createdAt: "2026-06-28T09:06:42.358Z",
      },
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      results: Array<{ op: { payloadHash: string; hlc?: string } }>;
    };
    expect(body.results[0]?.op.payloadHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(body.results[0]?.op.hlc).toBeUndefined();

    const rows = await db.select().from(schema.sections);
    expect(rows.some((row) => row.id === sectionId)).toBe(true);
  });

  it("bootstraps local SQLite from a current UserData SQL dump", async () => {
    const { oplog, projectId, userId } = await provisionUserDb();

    const first = await bootstrap(oplog, userId);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      status: "ready";
      baseline: {
        seq: number;
        schemaVersion: string;
        dump: { url: string; format: string; tables: string[] };
      };
      ops: unknown[];
    };
    expect(firstBody.status).toBe("ready");
    expect(firstBody.baseline.seq).toBe(1);
    expect(firstBody.baseline.schemaVersion).toBe(LOCAL_DB_SCHEMA_VERSION);
    expect(firstBody.baseline.dump.format).toBe("sqlite-sql");
    expect(firstBody.baseline.dump.tables).toContain("projects");
    expect(firstBody.baseline.dump.tables).not.toContain("areas");
    expect(firstBody.ops).toEqual([]);

    const dump = await readBootstrapDump(
      oplog,
      userId,
      firstBody.baseline.dump.url,
    );
    expect(dump.status).toBe(200);
    const dumpSql = await dump.text();
    expect(dumpSql).toContain("CREATE TABLE `projects`");
    expect(dumpSql).toContain("SQL Sync Project");
    expect(dumpSql).not.toContain("user_oplog");

    const sectionId = crypto.randomUUID();
    const pushRes = await push(oplog, userId, [
      await sqlOp("op-sql-after-bootstrap", [
        {
          sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
          params: [sectionId, projectId, "After Bootstrap", 1],
        },
      ]),
    ]);
    expect(pushRes.status).toBe(200);

    const second = await bootstrap(oplog, userId);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      status: "ready";
      baseline: { seq: number; dump: { url: string } };
      ops: unknown[];
      head: number;
    };
    expect(secondBody.baseline.seq).toBe(2);
    expect(secondBody.head).toBe(2);
    expect(secondBody.ops).toEqual([]);

    const secondDump = await readBootstrapDump(
      oplog,
      userId,
      secondBody.baseline.dump.url,
    );
    expect(secondDump.status).toBe(200);
    await expect(secondDump.text()).resolves.toContain("After Bootstrap");
  });
});

describe("sync schema version gate", () => {
  it("classifies client schema versions against min/current", () => {
    expect(staleSyncSchema(null, "6", "8")).toBe(null);
    expect(staleSyncSchema("5", "6", "8")).toBe("upgrade");
    expect(staleSyncSchema("6", "6", "8")).toBe("bootstrap");
    expect(staleSyncSchema("7", "6", "8")).toBe("bootstrap");
    expect(staleSyncSchema("8", "6", "8")).toBe(null);
    expect(staleSyncSchema("9", "6", "8")).toBe(null);
    expect(staleSyncSchema("not-a-number", "6", "8")).toBe("upgrade");
  });

  it("rejects pull, push, and bootstrap from clients below the supported minimum", async () => {
    const { oplog, userId } = await provisionUserDb();

    const pullRes = await oplog.fetch(
      new Request("http://user-data/sync/pull?since=0&schemaVersion=1", {
        headers: { "x-liaoran-user-id": userId },
      }),
    );
    expect(pullRes.status).toBe(426);
    const pullBody = (await pullRes.json()) as Record<string, unknown>;
    expect(pullBody.error).toBe("upgrade_required");
    expect(pullBody.minSchemaVersion).toBe(MIN_SUPPORTED_SCHEMA_VERSION);
    expect(pullBody.serverSchemaVersion).toBe(LOCAL_DB_SCHEMA_VERSION);

    const bootstrapRes = await oplog.fetch(
      new Request("http://user-data/sync/bootstrap?schemaVersion=1", {
        headers: { "x-liaoran-user-id": userId },
      }),
    );
    expect(bootstrapRes.status).toBe(426);

    const op = await sqlOp("gate-op-1", [
      {
        sql: "INSERT INTO labels (name, kind) VALUES (?, ?)",
        params: ["gated", "label"],
      },
    ]);
    const pushRes = await oplog.fetch(
      new Request("http://user-data/sync/push", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-liaoran-user-id": userId,
        },
        body: JSON.stringify({ ops: [op], schemaVersion: "1" }),
      }),
    );
    expect(pushRes.status).toBe(426);
    const pushBody = (await pushRes.json()) as Record<string, unknown>;
    expect(pushBody.error).toBe("upgrade_required");
  });

  it("serves current-version and legacy (no version) clients unchanged", async () => {
    const { oplog, userId } = await provisionUserDb();

    const currentRes = await oplog.fetch(
      new Request(
        `http://user-data/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        { headers: { "x-liaoran-user-id": userId } },
      ),
    );
    expect(currentRes.status).toBe(200);
    const currentBody = (await currentRes.json()) as Record<string, unknown>;
    expect(currentBody.ok).toBe(true);

    const legacyRes = await pull(oplog, userId, 0);
    expect(legacyRes.status).toBe(200);
    const legacyBody = (await legacyRes.json()) as Record<string, unknown>;
    expect(legacyBody.ok).toBe(true);

    const op = await sqlOp("gate-op-2", [
      {
        sql: "INSERT INTO labels (name, kind) VALUES (?, ?)",
        params: ["current-version", "label"],
      },
    ]);
    const pushRes = await push(oplog, userId, [op]);
    expect(pushRes.status).toBe(200);
  });
});
