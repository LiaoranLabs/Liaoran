import {
  isAgentLastToucher,
  type CanonicalEntityChange,
} from "@liaoran/shared";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getTenantDb } from "../src/db";
import {
  commitAgentSyncCursor,
  countHumanTaskChangesSinceCursor,
  projectTaskChange,
  readTaskChangesForAgent,
} from "../src/services/task-changes";
import {
  parseAgentSyncCursor,
  parsePendingAgentSyncCursor,
} from "../src/sync/agent-cursor";

describe("task change services", () => {
  it("starts tracking only after the matching run commits", async () => {
    const db = await getTenantDb(crypto.randomUUID(), env);
    const agentId = crypto.randomUUID();
    const agentTaskId = crypto.randomUUID();
    expect(await readTaskChangesForAgent(db, { agentId, agentTaskId })).toEqual(
      {
        kind: "task_changes",
        reset: true,
        resetReason: "first_use",
        sinceSeq: null,
        head: 0,
        totalChangedOps: 0,
        agentTouchedSkipped: 0,
        changes: [],
        truncated: false,
        note: "Incremental history is unavailable (first use, or the sync history was reset). Review the list with tasks_list if you need the current state; incremental tracking starts once this run finishes cleanly (run completion, or the end of this turn in a chat).",
      },
    );
    expect(await countHumanTaskChangesSinceCursor(db, agentId)).toBeNull();
    await commitAgentSyncCursor(db, { agentId, agentTaskId: "another-run" });
    expect(await countHumanTaskChangesSinceCursor(db, agentId)).toBeNull();
    await commitAgentSyncCursor(db, { agentId, agentTaskId });
    expect(await countHumanTaskChangesSinceCursor(db, agentId)).toBe(0);
    expect(
      await readTaskChangesForAgent(db, { agentId, agentTaskId }),
    ).toMatchObject({
      kind: "task_changes",
      reset: false,
      resetReason: null,
      sinceSeq: 0,
      changes: [],
      note: "No human-side task changes since your last completed run.",
    });
  });
});

describe("agent sync cursor parsing", () => {
  it("round-trips a valid cursor", () => {
    expect(
      parseAgentSyncCursor({ generation: "a".repeat(32), seq: 42 }),
    ).toEqual({ generation: "a".repeat(32), seq: 42 });
  });

  it("rejects null, serialized values, and wrong typed shapes", () => {
    expect(parseAgentSyncCursor(null)).toBeNull();
    expect(parseAgentSyncCursor("not json")).toBeNull();
    expect(parseAgentSyncCursor("[1,2]")).toBeNull();
    expect(parseAgentSyncCursor({ generation: "", seq: 1 })).toBeNull();
    expect(parseAgentSyncCursor({ generation: "g", seq: -1 })).toBeNull();
    expect(parseAgentSyncCursor({ generation: "g", seq: "1" })).toBeNull();
    for (const seq of [1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseAgentSyncCursor({ generation: "g", seq })).toBeNull();
    }
  });

  it("pending cursor additionally requires the reading run's id", () => {
    const base = { generation: "g1", seq: 7 };
    expect(parsePendingAgentSyncCursor(base)).toBeNull();
    expect(
      parsePendingAgentSyncCursor({ ...base, agentTaskId: "run-1" }),
    ).toEqual({ generation: "g1", seq: 7, agentTaskId: "run-1" });
  });
});

describe("isAgentLastToucher", () => {
  it("is true only when the review stamp is at or after updatedAt", () => {
    const stamped = {
      agentLastRunId: "run-1",
      agentLastTouchedAt: "2026-08-17T02:00:00.000Z",
      updatedAt: "2026-08-17T02:00:00.000Z",
    };
    expect(isAgentLastToucher(stamped)).toBe(true);
    // Human edited after the agent's stamp.
    expect(
      isAgentLastToucher({
        ...stamped,
        updatedAt: "2026-08-17T03:00:00.000Z",
      }),
    ).toBe(false);
    // Never agent-touched.
    expect(isAgentLastToucher({ ...stamped, agentLastRunId: null })).toBe(
      false,
    );
    expect(isAgentLastToucher({ ...stamped, agentLastTouchedAt: null })).toBe(
      false,
    );
    // Missing updatedAt counts as human — the safe failure direction.
    expect(isAgentLastToucher({ ...stamped, updatedAt: null })).toBe(false);
  });
});

describe("projectTaskChange", () => {
  const taskRow = {
    id: "t1",
    title: "Buy cat food",
    status: "inbox",
    projectId: null,
    priority: "medium",
    dueDate: "2026-08-20T00:00:00.000Z",
    assigneeId: null,
    blockerReason: null,
    deletedAt: null,
    createdAt: "2026-08-17T01:00:00.000Z",
    updatedAt: "2026-08-17T02:00:00.000Z",
    description: "should not leak",
  };
  const put = (row: Record<string, unknown>) =>
    ({
      op: "put",
      entity: "tasks",
      row,
    }) as unknown as CanonicalEntityChange;

  it("projects a put row to the compact model-facing shape", () => {
    expect(projectTaskChange(put(taskRow))).toEqual({
      id: "t1",
      title: "Buy cat food",
      status: "inbox",
      projectId: null,
      priority: "medium",
      dueDate: "2026-08-20T00:00:00.000Z",
      assigneeId: null,
      blockerReason: null,
      createdAt: "2026-08-17T01:00:00.000Z",
      updatedAt: "2026-08-17T02:00:00.000Z",
    });
  });

  it("flags soft-deleted rows and hard-delete tombstones", () => {
    expect(
      projectTaskChange(
        put({
          ...taskRow,
          id: "t2",
          deletedAt: "2026-08-17T03:00:00.000Z",
        }),
      ),
    ).toMatchObject({ id: "t2", deleted: true });
    expect(
      projectTaskChange({
        op: "delete",
        entity: "tasks",
        key: ["t3"],
      } as CanonicalEntityChange),
    ).toEqual({ id: "t3", deleted: true });
  });

  it("ignores non-task entities", () => {
    expect(
      projectTaskChange({
        op: "delete",
        entity: "comments",
        key: ["c1"],
      } as CanonicalEntityChange),
    ).toBeNull();
  });
});
