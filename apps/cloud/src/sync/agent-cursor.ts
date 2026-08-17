/**
 * Agent task_changes cursor over the sync oplog.
 *
 * Everything here runs INSIDE the UserData DO on `storage.sql`,
 * reached through the DO's `agentSyncCursor` RPC — one round trip per
 * tool call. Two reasons for that placement: generic user SQL
 * deliberately cannot write sync metadata (inspectSqlWrite's
 * PROTECTED_SYNC_TABLES guard), and the oplog's internals (sync_meta
 * keys, seq semantics, tombstone horizon, payload layout) stay private
 * to the sync module instead of leaking into a service.
 *
 * Why the oplog and not `tasks.updatedAt > last run time`: `updatedAt`
 * is CLIENT-written in this local-first app — an offline edit synced
 * later carries an old timestamp and a time window would miss it
 * forever, while sync_ops re-mints `seq` when the write REACHES the
 * server. Hard-purge tombstones are only visible here too.
 *
 * Cursor state lives in the existing sync_meta KV table:
 * `agent_sync_cursor:<agentId>` (committed) and
 * `agent_sync_cursor_pending:<agentId>` (what the latest read handed
 * out, tagged with the reading run's id). Reading never advances the
 * committed cursor; the run's clean settle commits it, so a failed run
 * re-delivers the same window.
 */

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
      /** Max human-side ops to return; the caller clamps it. */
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
      /** Task ops in the delivered window, before self-filtering. */
      totalChangedOps: number;
      truncated: boolean;
      /** Human-side ops, oldest first, up to `limit`. */
      ops: CanonicalEntityChange[];
    }
  | {
      kind: "count";
      /** Human-side ops since the committed cursor; null when no
       * usable cursor exists (first use / generation mismatch). */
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
  /** Human-side ops, oldest first, up to `limit` (empty in countOnly). */
  ops: CanonicalEntityChange[];
  humanCount: number;
  truncated: boolean;
  /** seq of the last DELIVERED human op; `afterSeq` when none. */
  lastDeliveredSeq: number;
  /** Task ops scanned up to and including lastDeliveredSeq. */
  scannedThroughDelivered: number;
  /** All task ops scanned (the full tail when not truncated). */
  scannedTotal: number;
}

/** Walk task ops after `afterSeq` in seq order, classifying each via
 * the shared review-stamp predicate. Stops after `limit` human ops
 * (+1 probe) so a bounded read never scans past what it can deliver.
 * The scan is O(number of task rows) worst case — sync_ops is a
 * latest-state table, one row per entity, regardless of edit count. */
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
    // Malformed ops and agent-last-touched puts are both "not for the
    // feed" — they count toward the window but are never delivered.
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

/** Apply one cursor op. Runs synchronously on the DO's SqlStorage, so
 * each op is atomic with respect to other DO work. */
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
    // No usable baseline: anchor at head and deliver nothing. The
    // backlog is deliberately skipped — incremental only means
    // anything relative to a baseline, and full state is tasks_list's
    // job. O(1): no oplog scan happens on this path.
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
  // On truncation the pending mark stops at the last DELIVERED op, so
  // a later commit can never skip past changes the model never saw.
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
  // The pending mark must belong to the completing run — a newer run's
  // read overwrites the mark and orphans this one (correct: the newer
  // window covers this one's). Never rewind within a generation.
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
