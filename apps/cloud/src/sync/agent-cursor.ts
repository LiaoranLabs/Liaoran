import {
  CanonicalEntityChangeSchema,
  isAgentLastToucher,
  type CanonicalEntityChange,
} from "@liaoran/shared";
import type { PostgresSql } from "../db/postgres";
import { readEntityChangePage } from "./delta-read";
import {
  first,
  getEntitySyncHead,
  readOrCreateSyncGeneration,
  readSyncHistoryPrunedThrough,
} from "./user-data";
export interface AgentSyncCursor {
  generation: string;
  seq: number;
}
export interface PendingAgentSyncCursor extends AgentSyncCursor {
  agentTaskId: string;
}
export interface AgentTaskChanges {
  reset: boolean;
  resetReason: "first_use" | "history_reset" | null;
  sinceSeq: number | null;
  head: number;
  totalChangedOps: number;
  skippedAgentOps: number;
  truncated: boolean;
  ops: CanonicalEntityChange[];
}
export function parseAgentSyncCursor(raw: unknown): AgentSyncCursor | null {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    !("generation" in raw) ||
    !("seq" in raw)
  )
    return null;
  const { generation, seq } = raw;
  if (typeof generation !== "string" || generation.length === 0) return null;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0)
    return null;
  return { generation, seq };
}
export function parsePendingAgentSyncCursor(
  raw: unknown,
): PendingAgentSyncCursor | null {
  const cursor = parseAgentSyncCursor(raw);
  if (!cursor) return null;
  const agentTaskId =
    raw && typeof raw === "object" && "agentTaskId" in raw
      ? raw.agentTaskId
      : null;
  if (typeof agentTaskId !== "string" || agentTaskId.length === 0) return null;
  return { ...cursor, agentTaskId };
}
async function readCommittedCursor(
  sql: PostgresSql,
  agentId: string,
): Promise<AgentSyncCursor | null> {
  return parseAgentSyncCursor(
    await readStoredCursor(sql, agentId, "committed"),
  );
}
async function readStoredCursor(
  sql: PostgresSql,
  agentId: string,
  kind: "committed" | "pending",
): Promise<unknown> {
  const row = await first<{ cursor: unknown }>(
    sql,
    "SELECT agent_cursors #> $1::text[] AS cursor FROM sync_tenant_state",
    [agentId, kind],
  );
  return row?.cursor ?? null;
}
interface TaskOpsScan {
  ops: CanonicalEntityChange[];
  humanCount: number;
  truncated: boolean;
  lastDeliveredSeq: number;
  scannedTotal: number;
  skippedAgentOps: number;
}
async function scanTaskOps(
  sql: PostgresSql,
  params: {
    afterSeq: number;
    head: number;
    limit: number;
    countOnly?: boolean;
  },
): Promise<TaskOpsScan> {
  const scan: TaskOpsScan = {
    ops: [],
    humanCount: 0,
    truncated: false,
    lastDeliveredSeq: params.afterSeq,
    scannedTotal: 0,
    skippedAgentOps: 0,
  };
  const maxBytes = 1_000_000;
  let retainedBytes = 0;
  const latest = new Map<
    string,
    { change: CanonicalEntityChange; bytes: number }
  >();
  const humanKeys = new Set<string>();
  const encoder = new TextEncoder();
  let afterSeq = params.afterSeq;
  while (true) {
    const page = await readEntityChangePage(sql, {
      since: afterSeq,
      head: params.head,
      entity: "tasks",
      maxRows: 200,
      maxBytes,
    });
    for (const row of page.rows) {
      let change: CanonicalEntityChange | null = null;
      try {
        const parsed = CanonicalEntityChangeSchema.safeParse(
          row.change_kind === "delete"
            ? { op: "delete", entity: row.entity, key: [row.record_id] }
            : row.change_kind === "insert" || row.change_kind === "update"
              ? { op: "put", entity: row.entity, row: row.document }
              : null,
        );
        change = parsed.success ? parsed.data : null;
      } catch {
        change = null;
      }
      if (change === null || change.entity !== "tasks") {
        scan.scannedTotal += 1;
        scan.lastDeliveredSeq = row.position;
        continue;
      }
      if (change.op === "put" && isAgentLastToucher(change.row)) {
        // The tool describes changed tasks at the consumed boundary, not a
        // replay of stale human rows superseded by the Agent's own work.
        retainedBytes -= latest.get(row.record_id)?.bytes ?? 0;
        latest.delete(row.record_id);
        humanKeys.delete(row.record_id);
        scan.humanCount = humanKeys.size;
        scan.skippedAgentOps += 1;
        scan.scannedTotal += 1;
        scan.lastDeliveredSeq = row.position;
        continue;
      }
      const existing = latest.get(row.record_id);
      const bytes = params.countOnly
        ? 0
        : encoder.encode(JSON.stringify(row.document)).byteLength;
      const nextBytes = retainedBytes - (existing?.bytes ?? 0) + bytes;
      // Consume a contiguous prefix only. The next run must see any row that
      // did not fit, including a later update for an already delivered task.
      if (
        (!humanKeys.has(row.record_id) &&
          humanKeys.size >= Math.max(1, params.limit)) ||
        (!params.countOnly && latest.size > 0 && nextBytes > maxBytes)
      ) {
        scan.truncated = true;
        scan.ops = [...latest.values()].map(({ change }) => change);
        return scan;
      }
      humanKeys.add(row.record_id);
      scan.humanCount = humanKeys.size;
      scan.scannedTotal += 1;
      scan.lastDeliveredSeq = row.position;
      if (!params.countOnly) {
        retainedBytes = nextBytes;
        latest.delete(row.record_id);
        latest.set(row.record_id, { change, bytes });
      }
    }
    if (!page.hasMore || page.rows.length === 0) {
      scan.ops = [...latest.values()].map(({ change }) => change);
      return scan;
    }
    afterSeq = page.rows.at(-1)!.position;
  }
}
async function usableCursor(
  sql: PostgresSql,
  agentId: string,
  generation: string,
  head: number,
): Promise<AgentSyncCursor | null> {
  const cursor = await readCommittedCursor(sql, agentId);
  if (!cursor || cursor.generation !== generation) return null;
  if (cursor.seq > head) return null;
  if (cursor.seq < (await readSyncHistoryPrunedThrough(sql))) return null;
  return cursor;
}
export async function readAgentTaskChanges(
  sql: PostgresSql,
  params: { agentId: string; agentTaskId: string; limit: number },
): Promise<AgentTaskChanges> {
  const generation = await readOrCreateSyncGeneration(sql);
  const head = await getEntitySyncHead(sql);
  const cursor = await usableCursor(sql, params.agentId, generation, head);
  // Patch only this Agent's entry inside the tenant-locked transaction.
  const writePending = async (seq: number) =>
    await sql.exec(
      `UPDATE sync_tenant_state SET agent_cursors = jsonb_set(
        agent_cursors, ARRAY[$1::text],
        COALESCE(agent_cursors -> $1::text, '{}'::jsonb) || jsonb_build_object('pending', $2::jsonb)
      )`,
      params.agentId,
      JSON.stringify({
        generation,
        seq,
        agentTaskId: params.agentTaskId,
      } satisfies PendingAgentSyncCursor),
    );
  if (!cursor) {
    const hadCursor = (await readCommittedCursor(sql, params.agentId)) !== null;
    await writePending(head);
    return {
      reset: true,
      resetReason: hadCursor ? "history_reset" : "first_use",
      sinceSeq: null,
      head,
      totalChangedOps: 0,
      skippedAgentOps: 0,
      truncated: false,
      ops: [],
    };
  }
  const scan = await scanTaskOps(sql, {
    afterSeq: cursor.seq,
    head,
    limit: params.limit,
  });
  await writePending(scan.truncated ? scan.lastDeliveredSeq : head);
  return {
    reset: false,
    resetReason: null,
    sinceSeq: cursor.seq,
    head,
    totalChangedOps: scan.scannedTotal,
    skippedAgentOps: scan.skippedAgentOps,
    truncated: scan.truncated,
    ops: scan.ops,
  };
}
export async function countAgentTaskChanges(
  sql: PostgresSql,
  agentId: string,
): Promise<number | null> {
  const generation = await readOrCreateSyncGeneration(sql);
  const head = await getEntitySyncHead(sql);
  const cursor = await usableCursor(sql, agentId, generation, head);
  if (!cursor) return null;
  const scan = await scanTaskOps(sql, {
    afterSeq: cursor.seq,
    head,
    limit: Number.MAX_SAFE_INTEGER,
    countOnly: true,
  });
  return scan.humanCount;
}
export async function commitAgentTaskCursor(
  sql: PostgresSql,
  params: { agentId: string; agentTaskId: string },
): Promise<boolean> {
  const pending = parsePendingAgentSyncCursor(
    await readStoredCursor(sql, params.agentId, "pending"),
  );
  if (!pending || pending.agentTaskId !== params.agentTaskId) {
    return false;
  }
  const committed = await readCommittedCursor(sql, params.agentId);
  const clearPending = () =>
    sql.exec(
      `UPDATE sync_tenant_state SET agent_cursors = agent_cursors #- ARRAY[$1::text, 'pending']
       WHERE agent_cursors -> $1::text -> 'pending' ->> 'agentTaskId' = $2`,
      params.agentId,
      params.agentTaskId,
    );
  if (
    committed &&
    committed.generation === pending.generation &&
    committed.seq >= pending.seq
  ) {
    await clearPending();
    return false;
  }
  await sql.exec(
    `UPDATE sync_tenant_state SET agent_cursors = jsonb_set(
      agent_cursors, ARRAY[$1::text],
      ((agent_cursors -> $1::text) - 'pending') || jsonb_build_object('committed', $3::jsonb)
    ) WHERE agent_cursors -> $1::text -> 'pending' ->> 'agentTaskId' = $2`,
    params.agentId,
    params.agentTaskId,
    JSON.stringify({
      generation: pending.generation,
      seq: pending.seq,
    } satisfies AgentSyncCursor),
  );
  return true;
}

/** Read-only preflight. It must never write the full Agent's pending/committed cursor. */
export async function peekAgentChanges(
  sql: PostgresSql,
  agentId: string,
  recurringTaskId: string,
) {
  const state = await first<{ generation: string; head: number }>(
    sql,
    "SELECT generation, head_position AS head FROM sync_tenant_state",
  );
  if (!state) return null;
  const cursor = await usableCursor(
    sql,
    agentId,
    state.generation,
    state.head,
  );
  if (!cursor) return null;
  const [tasks, comments] = await Promise.all([
    readEntityChangePage(sql, {
      since: cursor.seq,
      head: state.head,
      entity: "tasks",
      // Current recurring-task instructions and schedule are supplied separately. Filter
      // their historical copies before applying the delta page's byte budget.
      excludeRecordId: recurringTaskId,
      maxRows: 200,
      maxBytes: 16 * 1024,
    }),
    readEntityChangePage(sql, {
      since: cursor.seq,
      head: state.head,
      entity: "comments",
      maxRows: 200,
      maxBytes: 16 * 1024,
    }),
  ]);
  if (tasks.hasMore || comments.hasMore) return null;
  const invalid = [...tasks.rows, ...comments.rows].some((row) =>
    !CanonicalEntityChangeSchema.safeParse(
      row.change_kind === "delete"
        ? { op: "delete", entity: row.entity, key: [row.record_id] }
        : { op: "put", entity: row.entity, row: row.document },
    ).success,
  );
  if (invalid) return null;
  return {
    ...state,
    since: cursor.seq,
    tasks: tasks.rows,
    comments: comments.rows,
  };
}
