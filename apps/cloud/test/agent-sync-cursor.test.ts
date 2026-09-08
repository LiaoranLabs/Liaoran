import { SYNC_ENTITY_ROW_SCHEMAS } from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { applyAgentSyncCursorOp } from "../src/sync/agent-cursor";
import { ensureSyncMetadata } from "../src/sync/metadata";
import { setEntitySyncHead } from "../src/sync/user-data";
import { tenantStore } from "./postgres-helpers";

const NOW = "2026-09-01T00:00:00.000Z";
function task(id: string, overrides: Record<string, unknown> = {}) {
  return SYNC_ENTITY_ROW_SCHEMAS.tasks.parse({
    id,
    title: "Task",
    status: "inbox",
    kind: "user",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

// Agent cursors consume the native action log independently of the browser
// transport. Use full canonical action rows, as the server publisher does.
function fixture(userId = crypto.randomUUID()) {
  const store = tenantStore(userId);
  const rows = new Map<string, Record<string, unknown>>();
  return {
    userId,
    bootstrap: () => ensureSyncMetadata(store),
    accepted: async (
      operations: Array<{
        action: "I" | "U" | "D";
        entity: string;
        key: string[];
        payload: Record<string, unknown>;
      }>,
    ) => {
      for (const operation of operations) {
        const id = operation.key[0]!;
        const row = { ...rows.get(id), ...operation.payload, id };
        if (operation.action === "D") rows.delete(id);
        else rows.set(id, row);
        const [published] = await store.sql.exec<{ position: number }>(
          "INSERT INTO sync_entity_changes (entity, record_id, change_kind, document) VALUES ($1, $2, $3, $4::jsonb) RETURNING position",
          operation.entity,
          id,
          { I: "insert", U: "update", D: "delete" }[operation.action],
          JSON.stringify(operation.action === "D" ? { id } : row),
        );
        await setEntitySyncHead(store.sql, published!.position);
      }
    },
  };
}

describe("agent cursors over append-only history", () => {
  it("keeps independent Agent entries and treats punctuation in IDs as literal JSON keys", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    const ids = ["agent.one", 'agent."two",\\{📁}'];
    const checkpoints = async () =>
      (
        await store.sql.exec<{ agent_cursors: Record<string, unknown> }>(
          "SELECT agent_cursors FROM sync_tenant_state",
        )
      )[0]!.agent_cursors;
    await Promise.all(
      ids.map(async (agentId) => {
        await op({
          kind: "read_changes",
          agentId,
          agentTaskId: "baseline",
          limit: 10,
        });
        expect(
          await op({ kind: "commit", agentId, agentTaskId: "baseline" }),
        ).toEqual({ kind: "commit", committed: true });
      }),
    );
    const baseline = await checkpoints();
    expect(Object.keys(baseline).sort()).toEqual([...ids].sort());
    for (const agentId of ids)
      expect(baseline[agentId]).toMatchObject({ committed: { seq: 0 } });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["task"],
        payload: task("task"),
      },
    ]);
    await Promise.all(
      ids.map((agentId) =>
        op({
          kind: "read_changes",
          agentId,
          agentTaskId: "run",
          limit: 10,
        }),
      ),
    );
    const pending = await checkpoints();
    for (const agentId of ids)
      expect(pending[agentId]).toMatchObject({
        committed: { seq: 0 },
        pending: { agentTaskId: "run" },
      });
    expect(
      await op({ kind: "commit", agentId: ids[0]!, agentTaskId: "run" }),
    ).toEqual({ kind: "commit", committed: true });
    expect((await checkpoints())[ids[1]!]).toEqual(pending[ids[1]!]);
    expect(
      await op({ kind: "commit", agentId: ids[1]!, agentTaskId: "run" }),
    ).toEqual({ kind: "commit", committed: true });
    const committed = await checkpoints();
    for (const agentId of ids) {
      expect(committed[agentId]).not.toHaveProperty("pending");
      expect(await op({ kind: "count_changes", agentId })).toEqual({
        kind: "count",
        count: 0,
      });
    }
    await op({
      kind: "read_changes",
      agentId: ids[0]!,
      agentTaskId: "no-changes",
      limit: 10,
    });
    expect(
      await op({
        kind: "commit",
        agentId: ids[0]!,
        agentTaskId: "no-changes",
      }),
    ).toEqual({ kind: "commit", committed: false });
    expect(await checkpoints()).toEqual(committed);
  });

  it("does not let a late old run commit or clear a newer pending cursor", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    const agentId = 'late.agent."quoted"';
    await op({
      kind: "read_changes",
      agentId,
      agentTaskId: "baseline",
      limit: 10,
    });
    await op({ kind: "commit", agentId, agentTaskId: "baseline" });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["first"],
        payload: task("first"),
      },
    ]);
    await op({
      kind: "read_changes",
      agentId,
      agentTaskId: "old-run",
      limit: 10,
    });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["second"],
        payload: task("second"),
      },
    ]);
    await op({
      kind: "read_changes",
      agentId,
      agentTaskId: "new-run",
      limit: 10,
    });
    const before = await store.sql.exec(
      "SELECT agent_cursors FROM sync_tenant_state",
    );
    expect(
      await op({ kind: "commit", agentId, agentTaskId: "old-run" }),
    ).toEqual({ kind: "commit", committed: false });
    expect(
      await store.sql.exec("SELECT agent_cursors FROM sync_tenant_state"),
    ).toEqual(before);
    expect(
      await op({ kind: "commit", agentId, agentTaskId: "new-run" }),
    ).toEqual({ kind: "commit", committed: true });
    expect(
      await op({ kind: "commit", agentId, agentTaskId: "new-run" }),
    ).toEqual({ kind: "commit", committed: false });
    expect(await op({ kind: "count_changes", agentId })).toEqual({
      kind: "count",
      count: 0,
    });
  });

  it("rolls back a failed cursor commit and leaves the pending run retryable", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const read = {
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "run",
      limit: 10,
    } as const;
    const commit = {
      kind: "commit",
      agentId: "agent",
      agentTaskId: "run",
    } as const;
    await store.transaction(() => applyAgentSyncCursorOp(store.sql, read));
    const before = await store.sql.exec(
      "SELECT agent_cursors FROM sync_tenant_state",
    );
    await expect(
      store.transaction(async () => {
        expect(await applyAgentSyncCursorOp(store.sql, commit)).toEqual({
          kind: "commit",
          committed: true,
        });
        throw new Error("failed run");
      }),
    ).rejects.toThrow("failed run");
    expect(
      await store.sql.exec("SELECT agent_cursors FROM sync_tenant_state"),
    ).toEqual(before);
    expect(
      await store.transaction(() =>
        applyAgentSyncCursorOp(store.sql, commit),
      ),
    ).toEqual({ kind: "commit", committed: true });
  });

  it("keeps native actions tenant-scoped and resets a cursor behind the retained-history floor", async () => {
    const first = fixture();
    const second = fixture();
    await first.bootstrap();
    await second.bootstrap();
    const store = tenantStore(first.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "baseline",
      limit: 10,
    });
    await op({ kind: "commit", agentId: "agent", agentTaskId: "baseline" });
    await second.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["private"],
        payload: task("private"),
      },
    ]);
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 0,
    });
    await first.accepted([
      { action: "I", entity: "tasks", key: ["own"], payload: task("own") },
    ]);
    const [row] = await store.sql.exec<{ id: number }>(
      "SELECT MAX(position) AS id FROM sync_entity_changes",
    );
    await store.sql.exec(
      "UPDATE sync_tenant_state SET retained_after = $1",
      row!.id,
    );
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: null,
    });
    expect(
      await op({
        kind: "read_changes",
        agentId: "agent",
        agentTaskId: "reset",
        limit: 10,
      }),
    ).toMatchObject({
      kind: "changes",
      reset: true,
      resetReason: "history_reset",
      ops: [],
    });
    expect(
      await op({ kind: "commit", agentId: "agent", agentTaskId: "reset" }),
    ).toEqual({ kind: "commit", committed: true });
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 0,
    });
  });

  it("does not advance past a native delete excluded by the task-count limit", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "baseline",
      limit: 1,
    });
    await op({ kind: "commit", agentId: "agent", agentTaskId: "baseline" });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["first"],
        payload: task("first"),
      },
      {
        action: "I",
        entity: "tasks",
        key: ["second"],
        payload: task("second"),
      },
      { action: "D", entity: "tasks", key: ["first"], payload: {} },
    ]);
    for (const id of ["first", "second"]) {
      expect(
        await op({
          kind: "read_changes",
          agentId: "agent",
          agentTaskId: id,
          limit: 1,
        }),
      ).toMatchObject({
        kind: "changes",
        truncated: true,
        ops: [{ op: "put", row: { id } }],
      });
      await op({ kind: "commit", agentId: "agent", agentTaskId: id });
    }
    expect(
      await op({
        kind: "read_changes",
        agentId: "agent",
        agentTaskId: "delete",
        limit: 1,
      }),
    ).toMatchObject({
      kind: "changes",
      truncated: false,
      ops: [{ op: "delete", entity: "tasks", key: ["first"] }],
    });
  });

  it("uses the latest scanned task state for human-to-agent-to-human transitions", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "baseline",
      limit: 10,
    });
    await op({ kind: "commit", agentId: "agent", agentTaskId: "baseline" });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["task"],
        payload: task("task"),
      },
    ]);
    await f.accepted([
      {
        action: "U",
        entity: "tasks",
        key: ["task"],
        payload: {
          title: "Agent handled",
          agentLastRunId: "agent-run",
          agentLastTouchedAt: NOW,
        },
      },
    ]);
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 0,
    });
    expect(
      await op({
        kind: "read_changes",
        agentId: "agent",
        agentTaskId: "agent-only",
        limit: 10,
      }),
    ).toMatchObject({
      kind: "changes",
      ops: [],
      skippedAgentOps: 1,
      totalChangedOps: 2,
    });
    // The previous run did not commit; human work after the Agent stamp must
    // replace, not be hidden by, the older Agent-authored event in this window.
    await f.accepted([
      {
        action: "U",
        entity: "tasks",
        key: ["task"],
        payload: {
          title: "Human follow-up",
          updatedAt: "2026-09-01T00:01:00.000Z",
        },
      },
    ]);
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 1,
    });
    expect(
      await op({
        kind: "read_changes",
        agentId: "agent",
        agentTaskId: "human-again",
        limit: 10,
      }),
    ).toMatchObject({
      kind: "changes",
      ops: [{ row: { id: "task", title: "Human follow-up" } }],
      totalChangedOps: 3,
    });
    expect(
      await op({
        kind: "commit",
        agentId: "agent",
        agentTaskId: "agent-only",
      }),
    ).toEqual({ kind: "commit", committed: false });
  });

  it("compresses repeated human task changes and commits only the matching run", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = <T extends Parameters<typeof applyAgentSyncCursorOp>[1]>(
      operation: T,
    ) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "baseline",
      limit: 10,
    });
    await op({ kind: "commit", agentId: "agent", agentTaskId: "baseline" });
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["task"],
        payload: task("task"),
      },
    ]);
    await f.accepted([
      {
        action: "U",
        entity: "tasks",
        key: ["task"],
        payload: { title: "Latest human title" },
      },
    ]);
    await f.accepted([
      {
        action: "I",
        entity: "tasks",
        key: ["agent-task"],
        payload: task("agent-task", {
          agentLastRunId: "run",
          agentLastTouchedAt: NOW,
        }),
      },
    ]);
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 1,
    });
    const read = await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "run",
      limit: 10,
    });
    expect(read).toMatchObject({
      kind: "changes",
      reset: false,
      totalChangedOps: 3,
      skippedAgentOps: 1,
      truncated: false,
      ops: [{ row: { id: "task", title: "Latest human title" } }],
    });
    expect(
      await op({
        kind: "commit",
        agentId: "agent",
        agentTaskId: "wrong-run",
      }),
    ).toEqual({ kind: "commit", committed: false });
    expect(
      await op({ kind: "commit", agentId: "agent", agentTaskId: "run" }),
    ).toEqual({ kind: "commit", committed: true });
    expect(await op({ kind: "count_changes", agentId: "agent" })).toEqual({
      kind: "count",
      count: 0,
    });
  });

  it("advances through only delivered prefixes when the agent byte budget is reached", async () => {
    const f = fixture();
    await f.bootstrap();
    const store = tenantStore(f.userId);
    const op = (operation: Parameters<typeof applyAgentSyncCursorOp>[1]) =>
      store.transaction(() => applyAgentSyncCursorOp(store.sql, operation));
    await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "baseline",
      limit: 200,
    });
    await op({ kind: "commit", agentId: "agent", agentTaskId: "baseline" });
    for (let index = 0; index < 3; index += 1) {
      await f.accepted([
        {
          action: "I",
          entity: "tasks",
          key: [`task-${index}`],
          payload: task(`task-${index}`, {
            description: "x".repeat(450_000),
          }),
        },
      ]);
    }
    const first = await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "first",
      limit: 200,
    });
    expect(first).toMatchObject({ kind: "changes", truncated: true });
    if (first.kind !== "changes") throw new Error("Expected changes");
    expect(first.ops).toHaveLength(2);
    await op({ kind: "commit", agentId: "agent", agentTaskId: "first" });
    const second = await op({
      kind: "read_changes",
      agentId: "agent",
      agentTaskId: "second",
      limit: 200,
    });
    expect(second).toMatchObject({
      kind: "changes",
      truncated: false,
      ops: [{ row: { id: "task-2" } }],
    });
  });
});
