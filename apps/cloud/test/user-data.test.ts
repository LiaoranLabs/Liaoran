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
