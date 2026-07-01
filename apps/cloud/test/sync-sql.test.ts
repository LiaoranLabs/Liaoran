import { env } from "cloudflare:test";
import { buildClientSyncOp, SYNC_BOOTSTRAP_TABLES } from "@liaoran/shared";
import { describe, expect, it, vi } from "vitest";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";

async function provisionSyncUser() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Sync SQL ${userId.slice(0, 8)}`,
  });
  return {
    oplog: env.UserData.get(env.UserData.idFromName(userId)),
    userId,
  };
}

async function sqlOp(opId: string, statements: unknown[]) {
  return buildClientSyncOp({
    opId,
    clientId: "test:sql-parser",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: { statements },
    createdAt: "2026-06-28T00:00:00.000Z",
  });
}

async function pushSql(
  oplog: DurableObjectStub,
  userId: string,
  opId: string,
  statements: unknown[],
) {
  return oplog.fetch(
    new Request("http://user-data/sync/push", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-liaoran-user-id": userId,
      },
      body: JSON.stringify({ ops: [await sqlOp(opId, statements)] }),
    }),
  );
}

const SYNC_TABLE_SUBQUERY_STATEMENTS = {
  projects:
    "UPDATE projects SET name = (SELECT name FROM projects WHERE id = ?) WHERE id = ?",
  sections:
    "UPDATE sections SET title = (SELECT title FROM sections WHERE id = ?) WHERE id = ?",
  tasks:
    "UPDATE tasks SET title = (SELECT title FROM tasks WHERE id = ?) WHERE id = ?",
  labels:
    "UPDATE labels SET color = (SELECT color FROM labels WHERE name = ?) WHERE name = ?",
  task_labels:
    "UPDATE task_labels SET label_name = (SELECT label_name FROM task_labels WHERE task_id = ?) WHERE task_id = ?",
  comments:
    "UPDATE comments SET text = (SELECT text FROM comments WHERE id = ?) WHERE id = ?",
  notifications:
    "UPDATE notifications SET payload = (SELECT payload FROM notifications WHERE id = ?) WHERE id = ?",
} satisfies Record<(typeof SYNC_BOOTSTRAP_TABLES)[number], string>;

describe("sync SQL validation", () => {
  it("accepts portable sync SQL using SQLite parsing instead of string scanning", async () => {
    const { oplog, userId } = await provisionSyncUser();
    const taskId = crypto.randomUUID();

    const create = await pushSql(oplog, userId, "op-parser-task-create", [
      {
        sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
        params: [taskId, "Original", "inbox", "user"],
      },
    ]);
    expect(create.status, await create.clone().text()).toBe(200);

    const update = await pushSql(oplog, userId, "op-parser-semicolon-literal", [
      {
        sql: "UPDATE tasks SET title = 'literal; still one statement' WHERE id = ?",
        params: [taskId],
      },
    ]);
    expect(update.status, await update.clone().text()).toBe(200);
  });

  it("logs rejected physical task deletes with sync SQL context", async () => {
    const { oplog, userId } = await provisionSyncUser();
    const taskId = crypto.randomUUID();

    const create = await pushSql(oplog, userId, "op-parser-task-delete-base", [
      {
        sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
        params: [taskId, "Original", "inbox", "user"],
      },
    ]);
    expect(create.status, await create.clone().text()).toBe(200);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const remove = await pushSql(oplog, userId, "op-parser-task-delete", [
        {
          sql: "DELETE FROM tasks WHERE id = ?",
          params: [taskId],
        },
      ]);
      expect(remove.status).toBe(400);
      await expect(remove.json()).resolves.toEqual({
        error: expect.stringMatching(/unsupported table reference|unsupported table/),
      });

      const syncSqlLog = warn.mock.calls
        .map(([line]) => (typeof line === "string" ? JSON.parse(line) : null))
        .find((line) => line?.tag === "sync-sql");
      expect(syncSqlLog).toMatchObject({
        level: "warn",
        tag: "sync-sql",
        msg: "statement failed",
        userId,
        opId: "op-parser-task-delete",
        clientId: "test:sql-parser",
        statementIndex: 0,
        sql: "DELETE FROM tasks WHERE id = ?",
        error: expect.stringMatching(/unsupported table reference|unsupported table/),
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("rejects synced-table mutations that read non-synced tables", async () => {
    const { oplog, userId } = await provisionSyncUser();

    const res = await pushSql(oplog, userId, "op-parser-agent-task-read", [
      {
        sql: 'update "tasks" set "clarify_last_run_id" = ? where "tasks"."id" = (SELECT "agent_tasks"."task_id" FROM "agent_tasks" WHERE "agent_tasks"."id" = ?)',
        params: ["run-1", "agent-task-1"],
      },
    ]);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringMatching(/unsupported table reference: agent_tasks/),
    });
  });

  it("rejects state-dependent sync SQL even when it only reads synced tables", async () => {
    const { oplog, userId } = await provisionSyncUser();

    const res = await pushSql(oplog, userId, "op-parser-same-table-subquery", [
      {
        sql: "UPDATE tasks SET title = (SELECT title FROM tasks WHERE id = ?) WHERE id = ?",
        params: ["source-task", "target-task"],
      },
    ]);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringMatching(/only simple/i),
    });
  });

  it("rejects subqueries for every synced table", async () => {
    const { oplog, userId } = await provisionSyncUser();

    for (const table of SYNC_BOOTSTRAP_TABLES) {
      const res = await pushSql(oplog, userId, `op-parser-${table}-subquery`, [
        {
          sql: SYNC_TABLE_SUBQUERY_STATEMENTS[table],
          params: ["source", "target"],
        },
      ]);

      expect(res.status, `${table}: ${await res.clone().text()}`).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        error: expect.stringMatching(/only simple/i),
      });
    }
  });

  it("allows any existing columns on synced tables so full table schema can sync", async () => {
    const { oplog, userId } = await provisionSyncUser();
    const taskId = crypto.randomUUID();

    const addColumn = await oplog.fetch(
      new Request("http://user-data/sync/cloud-sql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-liaoran-user-id": userId,
        },
        body: JSON.stringify({
          sql: "ALTER TABLE tasks ADD COLUMN hidden_state TEXT",
          params: [],
        }),
      }),
    );
    expect(addColumn.status).toBe(200);

    const create = await pushSql(oplog, userId, "op-parser-dynamic-column", [
      {
        sql: "INSERT INTO tasks (id, title, status, kind, hidden_state) VALUES (?, ?, ?, ?, ?)",
        params: [taskId, "Dynamic", "inbox", "user", "visible-to-sync"],
      },
    ]);

    expect(create.status, await create.clone().text()).toBe(200);
  });
});
