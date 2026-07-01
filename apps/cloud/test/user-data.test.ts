import { env } from "cloudflare:test";
import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  GENESIS_SYNC_HASH,
  verifySequencedSyncOp,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";

async function provisionUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env, { bypassUserData: true });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const db = await getUserDb(userId, userData);
  const projectId = crypto.randomUUID();
  await db.insert(schema.projects).values({
    id: projectId,
    name: "Sync Project",
  });
  const oplog = env.UserData.get(env.UserData.idFromName(userId));
  return { db, projectId, oplog, userId };
}

async function sectionCreateOp(projectId: string, sectionId: string, opId: string) {
  return buildClientSyncOp({
    opId,
    clientId: "test:client",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
          params: [
            sectionId,
            projectId,
            `Section ${sectionId.slice(0, 4)}`,
            1,
          ],
        },
      ],
    },
    hlc: `2026-06-28T00:00:00.000Z:${opId}:test`,
    createdAt: "2026-06-28T00:00:00.000Z",
  });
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

async function flush(
  oplog: DurableObjectStub,
  userId: string,
  retentionTail: number,
) {
  return oplog.fetch(
    new Request(
      `http://user-data/sync/_test-flush?retentionTail=${retentionTail}`,
      {
        method: "POST",
        headers: { "x-liaoran-user-id": userId },
      },
    ),
  );
}

async function queryUserData(
  oplog: DurableObjectStub,
  sql: string,
  params: unknown[] = [],
) {
  return (oplog as unknown as {
    query(sql: string, params?: unknown[]): Promise<{ rows: unknown[][] }>;
  }).query(sql, params);
}

describe("UserData section oplog", () => {
  it("assigns a monotonic seq and applies a section create to UserData SQLite", async () => {
    const { db, projectId, oplog, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();

    const res = await push(oplog, userId, [
      await sectionCreateOp(projectId, sectionId, "op-create-1"),
    ]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: true;
      head: number;
      results: Array<{
        op: { seq: number; opId: string; parentHash: string; hash: string };
        result: unknown;
      }>;
    };

    expect(body.head).toBe(1);
    expect(body.results[0]?.op.seq).toBe(1);
    expect(body.results[0]?.op.opId).toBe("op-create-1");
    expect(body.results[0]?.op.parentHash).toBe(GENESIS_SYNC_HASH);
    expect(body.results[0]?.op.hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const rows = await db.select().from(schema.sections);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(sectionId);
  });

  it("dedupes duplicate op ids and does not apply twice", async () => {
    const { db, projectId, oplog, userId } = await provisionUserDb();
    const sectionId = crypto.randomUUID();
    const op = await sectionCreateOp(projectId, sectionId, "op-duplicate-1");

    const first = await push(oplog, userId, [op]);
    const second = await push(oplog, userId, [op]);
    const firstBody = (await first.json()) as {
      results: Array<{ op: { seq: number } }>;
    };
    const secondBody = (await second.json()) as {
      results: Array<{ op: { seq: number } }>;
    };

    expect(firstBody.results[0]?.op.seq).toBe(1);
    expect(secondBody.results[0]?.op.seq).toBe(1);

    const rows = await db.select().from(schema.sections);
    expect(rows).toHaveLength(1);
  });

  it("returns catchup ops after the requested seq", async () => {
    const { projectId, oplog, userId } = await provisionUserDb();
    await push(oplog, userId, [
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-catchup-1"),
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-catchup-2"),
    ]);

    const res = await pull(oplog, userId, 1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: true;
      head: number;
      ops: Array<{ seq: number; opId: string }>;
    };

    expect(body.head).toBe(2);
    expect(body.ops.map((op) => op.opId)).toEqual(["op-catchup-2"]);
  });

  it("returns a verifiable parent hash chain", async () => {
    const { projectId, oplog, userId } = await provisionUserDb();
    const res = await push(oplog, userId, [
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-chain-1"),
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-chain-2"),
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      results: Array<{
        op: { seq: number; opId: string; parentHash: string; hash: string };
      }>;
    };
    expect(body.results[0]?.op.parentHash).toBe(GENESIS_SYNC_HASH);
    expect(body.results[1]?.op.parentHash).toBe(body.results[0]?.op.hash);
    expect(body.results[1]?.op.hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const pullRes = await pull(oplog, userId, 0);
    const pullBody = (await pullRes.json()) as {
      headHash: string;
      ops: Array<{ opId: string; parentHash: string; hash: string }>;
    };
    expect(pullBody.ops.map((op) => op.opId)).toEqual([
      "op-chain-1",
      "op-chain-2",
    ]);
    expect(pullBody.ops[0]?.parentHash).toBe(GENESIS_SYNC_HASH);
    expect(pullBody.ops[1]?.parentHash).toBe(pullBody.ops[0]?.hash);
    expect(pullBody.headHash).toBe(pullBody.ops[1]?.hash);
  });

  it("continues the verifiable chain from sync metadata when oplog rows are gone", async () => {
    const { projectId, oplog, userId } = await provisionUserDb();
    const first = await push(oplog, userId, [
      await sectionCreateOp(
        projectId,
        crypto.randomUUID(),
        "op-before-oplog-reset",
      ),
    ]);
    const firstBody = (await first.json()) as {
      results: Array<{ op: { hash: string } }>;
    };
    const firstHash = firstBody.results[0]?.op.hash;
    expect(firstHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    await queryUserData(oplog, "DELETE FROM user_oplog");

    const res = await push(oplog, userId, [
      await sectionCreateOp(
        projectId,
        crypto.randomUUID(),
        "op-after-oplog-reset",
      ),
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      head: number;
      results: Array<{
        op: { seq: number; opId: string; parentHash: string; hash: string };
      }>;
    };
    expect(body.head).toBe(2);
    expect(body.results[0]?.op).toMatchObject({
      seq: 2,
      opId: "op-after-oplog-reset",
      parentHash: firstHash,
    });
    expect(body.results[0]?.op.hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const pullRes = await pull(oplog, userId, 1);
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as {
      ops: Array<{ opId: string; parentHash: string }>;
    };
    expect(pullBody.ops).toHaveLength(1);
    expect(pullBody.ops[0]?.parentHash).toBe(firstHash);
  });

  it("compacts old oplog rows and serves dump when a pull starts before the retained tail", async () => {
    const { projectId, oplog, userId } = await provisionUserDb();
    await push(oplog, userId, [
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-archive-1"),
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-archive-2"),
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-archive-3"),
    ]);

    const flushRes = await flush(oplog, userId, 1);
    expect(flushRes.status).toBe(200);
    const flushBody = (await flushRes.json()) as {
      ok: true;
      checkpointSeq: number;
      deletedThroughSeq: number;
    };
    expect(flushBody.checkpointSeq).toBe(3);
    expect(flushBody.deletedThroughSeq).toBe(2);

    const remaining = await queryUserData(
      oplog,
      "SELECT seq, op_id FROM user_oplog ORDER BY seq ASC",
    );
    expect(remaining.rows).toEqual([[3, "op-archive-3"]]);

    const tailRes = await pull(oplog, userId, 2);
    expect(tailRes.status).toBe(200);
    const tailBody = (await tailRes.json()) as {
      ok: true;
      head: number;
      ops: Array<{ seq: number; opId: string }>;
    };

    expect(tailBody.head).toBe(3);
    expect(tailBody.ops.map((op) => op.opId)).toEqual(["op-archive-3"]);

    const res = await pull(oplog, userId, 0);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: true;
      status?: "ready";
      head: number;
      baseline?: { seq: number; dump: { url: string } };
      ops: unknown[];
    };

    expect(body.status).toBe("ready");
    expect(body.head).toBe(3);
    expect(body.baseline?.seq).toBe(3);
    expect(body.ops).toEqual([]);
  });

  it("repairs legacy task ops that reference agent_tasks before serving pull", async () => {
    const { db, oplog, projectId, userId } = await provisionUserDb();
    const taskId = crypto.randomUUID();
    const agentTaskId = crypto.randomUUID();
    const touchedAt = "2026-06-29T18:39:16.180Z";

    const first = await push(oplog, userId, [
      await sectionCreateOp(projectId, crypto.randomUUID(), "op-repair-base"),
    ]);
    const firstBody = (await first.json()) as {
      results: Array<{ op: { hash: string } }>;
    };
    const parentHash = firstBody.results[0]?.op.hash ?? GENESIS_SYNC_HASH;

    await db.insert(schema.tasks).values({
      id: taskId,
      title: "Repair target",
      status: "inbox",
      kind: "user",
    });
    await db.insert(schema.agentTasks).values({
      id: agentTaskId,
      agentId: crypto.randomUUID(),
      taskId,
      kind: "gtd-task-triage",
      status: "completed",
    });

    const legacy = await buildSequencedSyncOp({
      seq: 2,
      parentHash,
      applied: true,
      op: await buildClientSyncOp({
        opId: "op-legacy-agent-task-subquery",
        clientId: "cloud",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: 'update "tasks" set "clarify_last_run_id" = ?, "clarify_last_touched_at" = ?, "updated_at" = ? where "tasks"."id" = (SELECT "agent_tasks"."task_id" FROM "agent_tasks" WHERE "agent_tasks"."id" = ?)',
              params: [agentTaskId, touchedAt, touchedAt, agentTaskId],
            },
          ],
        },
        createdAt: touchedAt,
      }),
    });
    const tail = await buildSequencedSyncOp({
      seq: 3,
      parentHash: legacy.hash,
      applied: true,
      op: await buildClientSyncOp({
        opId: "op-after-legacy-agent-task-subquery",
        clientId: "web",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql: "UPDATE tasks SET title = ? WHERE id = ?",
              params: ["After repair", taskId],
            },
          ],
        },
        createdAt: "2026-06-29T18:40:16.180Z",
      }),
    });

    for (const op of [legacy, tail]) {
      await queryUserData(
        oplog,
        `INSERT INTO user_oplog
          (seq, op_id, client_id, entity, entity_id, kind, payload, payload_hash, parent_hash, hash, hlc, applied, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          op.seq,
          op.opId,
          op.clientId,
          op.entity,
          op.entityId,
          op.kind,
          JSON.stringify(op.payload),
          op.payloadHash,
          op.parentHash,
          op.hash,
          op.hlc ?? "",
          Date.parse(op.createdAt),
        ],
      );
    }
    await queryUserData(
      oplog,
      `INSERT INTO sync_meta (key, value)
       VALUES ('head_hash', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [tail.hash],
    );

    const res = await pull(oplog, userId, 1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ops: Array<typeof legacy>;
      head: number;
    };
    expect(body.head).toBe(3);
    expect(body.ops).toHaveLength(2);
    expect(body.ops[0]?.payload.statements[0]?.sql).not.toContain(
      "agent_tasks",
    );
    expect(body.ops[0]?.payload.statements[0]?.params).toEqual([
      agentTaskId,
      touchedAt,
      touchedAt,
      taskId,
    ]);
    await verifySequencedSyncOp(body.ops[0]!, parentHash);
    await verifySequencedSyncOp(body.ops[1]!, body.ops[0]!.hash);
  });

  it("rejects sync requests without the authenticated user header", async () => {
    const { projectId, oplog } = await provisionUserDb();
    const res = await oplog.fetch(
      new Request("http://user-data/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ops: [
            await sectionCreateOp(
              projectId,
              crypto.randomUUID(),
              "op-no-user",
            ),
          ],
        }),
      }),
    );

    expect(res.status).toBe(401);
  });
});
