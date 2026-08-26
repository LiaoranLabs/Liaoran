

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

type DurableSql = SqlStorage;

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
  | { kind: "count_changes"; agentId: string }
  | { kind: "commit"; agentId: string; agentTaskId: string };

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
  | { kind: "commit"; committed: boolean };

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


function scanTaskOps(
  sql: DurableSql,
  params: { afterSeq: number; limit: number; countOnly?: boolean },
): TaskOpsScan {
  const scan: TaskOpsScan = {
    ops: [],
    humanCount: 0,
    truncated: false,
    lastDeliveredSeq: params.afterSeq,
    scannedThroughDelivered: 0,
    scannedTotal: 0,
  };
  const rows = sql.exec<{ seq: number; payload_json: string }>(
    `SELECT seq, payload_json FROM sync_ops
     WHERE seq > ? AND entity = 'tasks'
     ORDER BY seq ASC`,
    params.afterSeq,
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
      break;
    }
    scan.humanCount += 1;
    scan.lastDeliveredSeq = row.seq;
    scan.scannedThroughDelivered = scan.scannedTotal;
    if (!params.countOnly) scan.ops.push(change);
  }
  return scan;
}


export function applyAgentSyncCursorOp(
  sql: DurableSql,
  op: AgentSyncCursorOp,
): AgentSyncCursorOpResult {
  switch (op.kind) {
    case "read_changes":
      return readChanges(sql, op);
    case "count_changes":
      return countChanges(sql, op);
    case "commit":
      return commit(sql, op);
  }
}

function usableCursor(
  sql: DurableSql,
  agentId: string,
  generation: string,
  head: number,
): AgentSyncCursor | null {
  const cursor = parseAgentSyncCursor(
    readSyncMetaValue(sql, agentSyncCursorKey(agentId)),
  );
  if (!cursor || cursor.generation !== generation) return null;
  if (cursor.seq > head) return null;
  if (cursor.seq < readTombstonesPrunedThrough(sql)) return null;
  return cursor;
}

function readChanges(
  sql: DurableSql,
  op: Extract<AgentSyncCursorOp, { kind: "read_changes" }>,
): AgentSyncCursorOpResult {
  const generation = readOrCreateSyncGeneration(sql);
  const head = getEntitySyncHead(sql);
  const cursor = usableCursor(sql, op.agentId, generation, head);
  const writePending = (seq: number) =>
    writeSyncMetaValue(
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
        readSyncMetaValue(sql, agentSyncCursorKey(op.agentId)),
      ) !== null;
    writePending(head);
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

  const scan = scanTaskOps(sql, { afterSeq: cursor.seq, limit: op.limit });


  writePending(scan.truncated ? scan.lastDeliveredSeq : head);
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

function countChanges(
  sql: DurableSql,
  op: Extract<AgentSyncCursorOp, { kind: "count_changes" }>,
): AgentSyncCursorOpResult {
  const generation = readOrCreateSyncGeneration(sql);
  const head = getEntitySyncHead(sql);
  const cursor = usableCursor(sql, op.agentId, generation, head);
  if (!cursor) return { kind: "count", count: null };
  const scan = scanTaskOps(sql, {
    afterSeq: cursor.seq,
    limit: Number.MAX_SAFE_INTEGER,
    countOnly: true,
  });
  return { kind: "count", count: scan.humanCount };
}

function commit(
  sql: DurableSql,
  op: Extract<AgentSyncCursorOp, { kind: "commit" }>,
): AgentSyncCursorOpResult {
  const pendingKey = agentSyncPendingKey(op.agentId);
  const pending = parsePendingAgentSyncCursor(
    readSyncMetaValue(sql, pendingKey),
  );



  if (!pending || pending.agentTaskId !== op.agentTaskId) {
    return { kind: "commit", committed: false };
  }
  const committed = parseAgentSyncCursor(
    readSyncMetaValue(sql, agentSyncCursorKey(op.agentId)),
  );
  if (
    committed &&
    committed.generation === pending.generation &&
    committed.seq >= pending.seq
  ) {
    deleteSyncMetaValue(sql, pendingKey);
    return { kind: "commit", committed: false };
  }
  writeSyncMetaValue(
    sql,
    agentSyncCursorKey(op.agentId),
    JSON.stringify({
      generation: pending.generation,
      seq: pending.seq,
    } satisfies AgentSyncCursor),
  );
  deleteSyncMetaValue(sql, pendingKey);
  return { kind: "commit", committed: true };
}
