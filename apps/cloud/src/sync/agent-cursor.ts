import type { PostgresSql } from "../lib/postgres";
import {
  CanonicalEntityChangeSchema,
  isAgentLastToucher,
  type CanonicalEntityChange,
} from "@liaoran/shared";
import {
  deleteSyncMetaValue,
  getEntitySyncHead,
  readOrCreateSyncGeneration,
  readSyncMetaValue,
  readTombstonesPrunedThrough,
  writeSyncMetaValue,
} from "./user-data";
type DurableSql = PostgresSql;
export interface AgentSyncCursor {
  generation: string;
  seq: number;
}
export interface PendingAgentSyncCursor extends AgentSyncCursor {
  agentTaskId: string;
}
export type AgentSyncCursorOp =
  | {
      kind: "read_changes";
      agentId: string;
      agentTaskId: string;
      limit: number;
    }
  | {
      kind: "count_changes";
      agentId: string;
    }
  | {
      kind: "commit";
      agentId: string;
      agentTaskId: string;
    };
export type AgentSyncCursorOpResult =
  | {
      kind: "changes";
      reset: boolean;
      resetReason: "first_use" | "history_reset" | null;
      sinceSeq: number | null;
      head: number;
      totalChangedOps: number;
      truncated: boolean;
      ops: CanonicalEntityChange[];
    }
  | {
      kind: "count";
      count: number | null;
    }
  | {
      kind: "commit";
      committed: boolean;
    };
export function agentSyncCursorKey(agentId: string): string {
  return `agent_sync_cursor:${agentId}`;
}
export function agentSyncPendingKey(agentId: string): string {
  return `agent_sync_cursor_pending:${agentId}`;
}
function parseCursorRecord(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
export function parseAgentSyncCursor(
  raw: string | null,
): AgentSyncCursor | null {
  const record = parseCursorRecord(raw);
  if (!record) return null;
  const { generation, seq } = record;
  if (typeof generation !== "string" || generation.length === 0) return null;
  if (typeof seq !== "number" || !Number.isFinite(seq) || seq < 0) return null;
  return { generation, seq };
}
export function parsePendingAgentSyncCursor(
  raw: string | null,
): PendingAgentSyncCursor | null {
  const cursor = parseAgentSyncCursor(raw);
  if (!cursor) return null;
  const agentTaskId = parseCursorRecord(raw)?.agentTaskId;
  if (typeof agentTaskId !== "string" || agentTaskId.length === 0) return null;
  return { ...cursor, agentTaskId };
}
interface TaskOpsScan {
  ops: CanonicalEntityChange[];
  humanCount: number;
  truncated: boolean;
  lastDeliveredSeq: number;
  scannedThroughDelivered: number;
  scannedTotal: number;
}
async function scanTaskOps(
  sql: DurableSql,
  params: {
    afterSeq: number;
    limit: number;
    countOnly?: boolean;
  },
): Promise<TaskOpsScan> {
  const scan: TaskOpsScan = {
    ops: [],
    humanCount: 0,
    truncated: false,
    lastDeliveredSeq: params.afterSeq,
    scannedThroughDelivered: 0,
    scannedTotal: 0,
  };
  // pg buffers a query's result; page the scan instead of loading the full log.
  const pageSize = 500;
  let afterSeq = params.afterSeq;
  while (true) {
    const rows = await sql.exec<{
      seq: number;
      payload_json: string;
    }>(
      `SELECT seq, payload_json FROM sync_ops
     WHERE seq > $1 AND entity = 'tasks'
     ORDER BY seq ASC LIMIT $2`,
      afterSeq,
      pageSize,
    );
    for (const row of rows) {
      scan.scannedTotal += 1;
      let change: CanonicalEntityChange | null = null;
      try {
        const parsed = CanonicalEntityChangeSchema.safeParse(
          JSON.parse(row.payload_json),
        );
        change = parsed.success ? parsed.data : null;
      } catch {
        change = null;
      }
      if (
        change === null ||
        change.entity !== "tasks" ||
        (change.op === "put" && isAgentLastToucher(change.row))
      ) {
        continue;
      }
      if (scan.humanCount === params.limit) {
        scan.truncated = true;
        return scan;
      }
      scan.humanCount += 1;
      scan.lastDeliveredSeq = row.seq;
      scan.scannedThroughDelivered = scan.scannedTotal;
      if (!params.countOnly) scan.ops.push(change);
    }
    if (rows.length < pageSize) return scan;
    afterSeq = rows.at(-1)!.seq;
  }
}
export async function applyAgentSyncCursorOp(
  sql: DurableSql,
  op: AgentSyncCursorOp,
): Promise<AgentSyncCursorOpResult> {
  switch (op.kind) {
    case "read_changes":
      return await readChanges(sql, op);
    case "count_changes":
      return await countChanges(sql, op);
    case "commit":
      return await commit(sql, op);
  }
}
async function usableCursor(
  sql: DurableSql,
  agentId: string,
  generation: string,
  head: number,
): Promise<AgentSyncCursor | null> {
  const cursor = parseAgentSyncCursor(
    await readSyncMetaValue(sql, agentSyncCursorKey(agentId)),
  );
  if (!cursor || cursor.generation !== generation) return null;
  if (cursor.seq > head) return null;
  if (cursor.seq < (await readTombstonesPrunedThrough(sql))) return null;
  return cursor;
}
async function readChanges(
  sql: DurableSql,
  op: Extract<
    AgentSyncCursorOp,
    {
      kind: "read_changes";
    }
  >,
): Promise<AgentSyncCursorOpResult> {
  const generation = await readOrCreateSyncGeneration(sql);
  const head = await getEntitySyncHead(sql);
  const cursor = await usableCursor(sql, op.agentId, generation, head);
  const writePending = async (seq: number) =>
    await writeSyncMetaValue(
      sql,
      agentSyncPendingKey(op.agentId),
      JSON.stringify({
        generation,
        seq,
        agentTaskId: op.agentTaskId,
      } satisfies PendingAgentSyncCursor),
    );
  if (!cursor) {
    const hadCursor =
      parseAgentSyncCursor(
        await readSyncMetaValue(sql, agentSyncCursorKey(op.agentId)),
      ) !== null;
    await writePending(head);
    return {
      kind: "changes",
      reset: true,
      resetReason: hadCursor ? "history_reset" : "first_use",
      sinceSeq: null,
      head,
      totalChangedOps: 0,
      truncated: false,
      ops: [],
    };
  }
  const scan = await scanTaskOps(sql, {
    afterSeq: cursor.seq,
    limit: op.limit,
  });
  await writePending(scan.truncated ? scan.lastDeliveredSeq : head);
  return {
    kind: "changes",
    reset: false,
    resetReason: null,
    sinceSeq: cursor.seq,
    head,
    totalChangedOps: scan.truncated
      ? scan.scannedThroughDelivered
      : scan.scannedTotal,
    truncated: scan.truncated,
    ops: scan.ops,
  };
}
async function countChanges(
  sql: DurableSql,
  op: Extract<
    AgentSyncCursorOp,
    {
      kind: "count_changes";
    }
  >,
): Promise<AgentSyncCursorOpResult> {
  const generation = await readOrCreateSyncGeneration(sql);
  const head = await getEntitySyncHead(sql);
  const cursor = await usableCursor(sql, op.agentId, generation, head);
  if (!cursor) return { kind: "count", count: null };
  const scan = await scanTaskOps(sql, {
    afterSeq: cursor.seq,
    limit: Number.MAX_SAFE_INTEGER,
    countOnly: true,
  });
  return { kind: "count", count: scan.humanCount };
}
async function commit(
  sql: DurableSql,
  op: Extract<
    AgentSyncCursorOp,
    {
      kind: "commit";
    }
  >,
): Promise<AgentSyncCursorOpResult> {
  const pendingKey = agentSyncPendingKey(op.agentId);
  const pending = parsePendingAgentSyncCursor(
    await readSyncMetaValue(sql, pendingKey),
  );
  if (!pending || pending.agentTaskId !== op.agentTaskId) {
    return { kind: "commit", committed: false };
  }
  const committed = parseAgentSyncCursor(
    await readSyncMetaValue(sql, agentSyncCursorKey(op.agentId)),
  );
  if (
    committed &&
    committed.generation === pending.generation &&
    committed.seq >= pending.seq
  ) {
    await deleteSyncMetaValue(sql, pendingKey);
    return { kind: "commit", committed: false };
  }
  await writeSyncMetaValue(
    sql,
    agentSyncCursorKey(op.agentId),
    JSON.stringify({
      generation: pending.generation,
      seq: pending.seq,
    } satisfies AgentSyncCursor),
  );
  await deleteSyncMetaValue(sql, pendingKey);
  return { kind: "commit", committed: true };
}
