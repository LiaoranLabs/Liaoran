import type {
  SyncAction,
  MutateResult,
  BootstrapMetadata,
  ModelRow,
} from "@liaoran/sync/core";
import type { HttpClient } from "../http/types.ts";
import { ApiError } from "../http/errors.ts";
import {
  entityRefFromCanonicalChange,
  type CanonicalEntityChange,
  type ProjectSyncRow,
  type TaskSyncRow,
  type LabelSyncRow,
} from "../sync/oplog.ts";
import {
  fromSyncModelRow,
  toSyncModelRow,
  modelIdFromKey,
  syncModelName,
} from "../sync/engine/protocol.ts";
export const NOW = "2026-07-13T00:00:00.000Z";
export const PROJECT_1 = "11111111-1111-4111-8111-111111111111";
export const PROJECT_2 = "22222222-2222-4222-8222-222222222222";
export const TASK_1 = "44444444-4444-4444-8444-444444444444";
export const GENERATION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const GENERATION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
export function projectRow(id: string, name = id): ProjectSyncRow {
  return {
    id,
    name,
    description: null,
    backgroundUrl: null,
    pmAgentId: null,
    archivedAt: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

export function labelRow(name: string): LabelSyncRow {
  return {
    name,
    kind: "label",
    color: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

export function taskRow(id: string, projectId: string): TaskSyncRow {
  return {
    id,
    title: id,
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    timeEstimate: null,
    isFocusedToday: null,
    dueDate: null,
    time: null,
    timezone: null,
    alarmEnabled: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    trigger: null,
    attachments: null,
    checklist: null,
    projectId,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
export async function eventually(
  check: () => boolean | Promise<boolean>,
  timeout = 3000,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Condition did not settle");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
export interface WireMutation {
  batchId: string;
  transactions: {
    clientTxId: string;
    clientId: string;
    modelName: string;
    modelId: string;
    action: "INSERT" | "UPDATE" | "DELETE";
    payload: Record<string, unknown>;
  }[];
}
export function fakeSyncServer(initial: CanonicalEntityChange[] = []) {
  let generation = GENERATION_A;
  const rows = new Map<string, ModelRow>();
  const log: SyncAction[] = [];
  const requests: WireMutation[] = [];
  const calls: string[] = [];
  const receipts = new Map<string, MutateResult>();
  const append = (
    change: CanonicalEntityChange,
    origin?: { clientTxId: string; clientId: string },
  ) => {
    const ref = entityRefFromCanonicalChange(change);
    const id = modelIdFromKey(ref.entity, ref.key);
    const mapKey = JSON.stringify([ref.entity, id]);
    const action: SyncAction = {
      id: String(log.length + 1),
      modelName: ref.entity,
      modelId: id,
      action: change.op === "delete" ? "D" : rows.has(mapKey) ? "U" : "I",
      data:
        change.op === "delete" ? {} : toSyncModelRow(change.entity, change.row),
      ...(origin
        ? { clientTxId: origin.clientTxId, clientId: origin.clientId }
        : {}),
    };
    if (change.op === "delete") rows.delete(mapKey);
    else rows.set(mapKey, { modelName: ref.entity, data: action.data });
    log.push(action);
  };
  for (const row of initial) append(row);
  const api: HttpClient = {
    async get<T>(path: string) {
      calls.push(path);
      const url = new URL(path, "https://test");
      if (url.pathname !== "/sync/deltas")
        throw new Error("Unexpected GET " + path);
      if (url.searchParams.get("generation") !== generation)
        throw new ApiError("bootstrap", 409, {
          code: "BOOTSTRAP_REQUIRED",
          generation,
        });
      const after = Number(url.searchParams.get("after"));
      const actions = log.filter((row) => Number(row.id) > after).slice(0, 2);
      const lastSyncId = actions.at(-1)?.id ?? String(log.length);
      return {
        generation,
        lastSyncId,
        actions: actions.map(({ id, ...action }) => ({
          ...action,
          syncId: id,
        })),
        hasMore: Number(lastSyncId) < log.length,
      } as T;
    },
    async getStream(path: string, signal?: AbortSignal) {
      calls.push(path);
      if (signal?.aborted) throw new Error("aborted");
      const lines = [...rows.values()].map((row) =>
        JSON.stringify({ __class: row.modelName, ...row.data }),
      );
      lines.push(
        JSON.stringify({
          _metadata_: {
            lastSyncId: String(log.length),
            subscribedSyncGroups: [],
            generation,
          },
        }),
      );
      lines.push(JSON.stringify({ type: "end", rowCount: rows.size }));
      return new Response(lines.join("\n") + "\n", {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    },
    async post<T>(path: string, data?: unknown) {
      calls.push(path);
      if (new URL(path, "https://test").pathname !== "/sync/mutate")
        throw new Error("Unexpected POST");
      const request = data as WireMutation;
      requests.push(structuredClone(request));
      const prior = receipts.get(request.batchId);
      if (prior) return prior as T;
      for (const tx of request.transactions) {
        const entity = syncModelName(tx.modelName);
        const mapKey = JSON.stringify([tx.modelName, tx.modelId]);
        const previous = rows.get(mapKey)?.data;
        if (
          tx.action === "INSERT" &&
          previous &&
          (entity === "labels" || entity === "task_labels")
        )
          continue;
        if (tx.action === "UPDATE" && !previous)
          return {
            success: false,
            generation,
            lastSyncId: String(log.length),
            results: request.transactions.map((row) => ({
              clientTxId: row.clientTxId,
              success: false,
              error: "Missing row",
            })),
          } as T;
        if (tx.action === "DELETE")
          append(
            {
              op: "delete",
              entity,
              key: [tx.modelId],
            } as CanonicalEntityChange,
            tx,
          );
        else
          append(
            {
              op: "put",
              entity,
              row: fromSyncModelRow(entity, {
                ...(previous ?? {}),
                ...tx.payload,
              }),
            } as CanonicalEntityChange,
            tx,
          );
      }
      const result: MutateResult = {
        success: true,
        generation,
        lastSyncId: String(log.length),
        results: request.transactions.map((tx) => ({
          clientTxId: tx.clientTxId,
          success: true,
          syncId: String(log.length),
        })),
      };
      receipts.set(request.batchId, result);
      return result as T;
    },
    async patch() {
      throw new Error("unused");
    },
    async put() {
      throw new Error("unused");
    },
    async delete() {
      throw new Error("unused");
    },
  };
  return {
    api,
    rows,
    log,
    requests,
    calls,
    append,
    get generation() {
      return generation;
    },
    reset(next: string, changes: CanonicalEntityChange[] = []) {
      generation = next;
      rows.clear();
      log.length = 0;
      receipts.clear();
      for (const row of changes) append(row);
    },
  };
}
export async function* snapshot(
  rows: ModelRow[],
  generation = GENERATION_A,
  head = "1",
): AsyncGenerator<ModelRow, BootstrapMetadata> {
  yield* rows;
  return { lastSyncId: head, generation };
}
