import { ApiError } from "../http/errors.ts";
import type { ExecutorMap } from "./executors.ts";
import type { SyncStatusStore } from "./sync-status.ts";
import type { OutboxEntity, OutboxOp } from "./types.ts";

/**
 * The drainer's window onto the runtime-owned queue. The runtime keeps
 * the array (and its durable persistence); the drainer only ever
 * touches the head, so enqueue/coalesce can keep running concurrently
 * against the tail (see `appendWithCoalescing`'s frozenPrefix).
 */
export interface DrainQueue {
  size(): number;
  peek(): OutboxOp | undefined;
  /** Removes the head op and persists the queue. */
  removeHead(): Promise<void>;
  /** Persists in-place mutations to the head (attempt counts). */
  persistHead(): Promise<void>;
}

export interface DrainerDeps {
  queue: DrainQueue;
  executors: ExecutorMap;
  status: SyncStatusStore;
  /** Reads the current local row, used to resurrect after a remote delete. */
  readLocalRow(entity: OutboxEntity, entityId: string): unknown;
  /** Called once after a drain pass that made progress (refetch/reconcile). */
  onDrained(): void;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  /** Fresh ids for resurrected rows. Must produce RFC UUIDs (server
   *  create inputs validate `.uuid()`). */
  generateId?(): string;
}

export interface Drainer {
  /** Single-flight: concurrent calls coalesce into the running pass. */
  drain(): Promise<void>;
}

type StepOutcome = "done" | "stop";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function fallbackUuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function defaultGenerateId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } })
    .crypto;
  return cryptoApi?.randomUUID ? cryptoApi.randomUUID() : fallbackUuid();
}

function shouldHoldQueue(error: ApiError): boolean {
  return (
    error.status === 401 ||
    error.status === 408 ||
    error.status === 429 ||
    error.status >= 500
  );
}

export function createDrainer({
  queue,
  executors,
  status,
  readLocalRow,
  onDrained,
  maxAttempts = 8,
  backoffBaseMs = 1_000,
  backoffMaxMs = 60_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  generateId = defaultGenerateId,
}: DrainerDeps): Drainer {
  const dropFailed = (op: OutboxOp, message: string): void => {
    status.recordFailedOp(op, message, now());
  };

  /**
   * The offline edit targeted a row the server has deleted in the
   * meantime. Per the approved conflict policy nothing the user typed
   * may be lost: re-create the row from its full local state. The
   * server delete is a tombstone (the row keeps its id with deletedAt
   * set), so re-creating under the ORIGINAL id would hit the UNIQUE
   * constraint with no live row to return — the resurrected copy gets
   * a fresh id and the post-drain refetch reconciles the local one.
   * For tasks, a parent project/section that was also deleted makes
   * the create fail — retry once detached before giving up.
   */
  const resurrect = async (op: OutboxOp): Promise<StepOutcome> => {
    const create = executors[op.entity].create;
    const row = readLocalRow(op.entity, op.entityId);
    if (!create || row === undefined) {
      dropFailed(op, "edited row was deleted remotely and could not be restored");
      return "done";
    }
    const resurrectedRow =
      isRecord(row) && "id" in row ? { ...row, id: generateId() } : row;

    const attempt = (payload: unknown): Promise<void> =>
      create({ ...op, kind: "create", payload });

    try {
      await attempt(resurrectedRow);
      return "done";
    } catch (error) {
      if (!(error instanceof ApiError)) return "stop";
      if (shouldHoldQueue(error)) return "stop"; // retried on the next pass
      if (op.entity === "task" && isRecord(resurrectedRow)) {
        try {
          await attempt({ ...resurrectedRow, projectId: null, sectionId: null });
          return "done";
        } catch (retryError) {
          if (!(retryError instanceof ApiError)) return "stop";
          if (shouldHoldQueue(retryError)) return "stop";
          dropFailed(op, retryError.message);
          return "done";
        }
      }
      dropFailed(op, error.message);
      return "done";
    }
  };

  const step = async (op: OutboxOp): Promise<StepOutcome> => {
    for (;;) {
      try {
        const execute = executors[op.entity][op.kind];
        if (!execute) {
          dropFailed(op, `no executor for ${op.entity}.${op.kind}`);
          return "done";
        }
        await execute(op);
        return "done";
      } catch (error) {
        // Anything that isn't a server response (fetch TypeError,
        // aborts, runtime faults) reads as "can't reach the server":
        // stop without consuming the op and wait for connectivity.
        if (!(error instanceof ApiError)) return "stop";
        // Auth expired: replaying would lose work to 401s. Hold the
        // queue; the next drain after re-auth replays everything.
        if (error.status === 401) return "stop";
        if (error.status === 404 && op.kind === "update") return resurrect(op);
        if (error.status === 404 && op.kind === "delete") return "done";
        const retryable =
          error.status >= 500 || error.status === 429 || error.status === 408;
        if (retryable) {
          op.attempts += 1;
          await queue.persistHead();
          if (op.attempts >= maxAttempts) {
            dropFailed(op, error.message);
            return "done";
          }
          const backoff = Math.min(
            backoffMaxMs,
            backoffBaseMs * 2 ** (op.attempts - 1),
          );
          await sleep(backoff);
          continue;
        }
        // Terminal rejection (validation, permissions): the server
        // will never accept this op — drop it, surface it, and let the
        // post-drain refetch restore canonical state.
        dropFailed(op, error.message);
        return "done";
      }
    }
  };

  let running: Promise<void> | null = null;
  let rerunRequested = false;

  const run = async (): Promise<void> => {
    status.update({ pendingCount: queue.size() });
    if (queue.size() === 0) return;
    status.update({ isSyncing: true });
    let progressed = false;
    try {
      for (;;) {
        const head = queue.peek();
        if (!head) break;
        const outcome = await step(head);
        if (outcome === "stop") {
          status.update({ isOnline: false });
          return;
        }
        await queue.removeHead();
        progressed = true;
        status.update({ pendingCount: queue.size(), isOnline: true });
      }
      status.update({ lastSyncedAt: now() });
    } finally {
      status.update({ isSyncing: false });
      if (progressed) onDrained();
    }
  };

  const drain = (): Promise<void> => {
    if (running) {
      rerunRequested = true;
      return running;
    }
    running = run().finally(() => {
      running = null;
      if (rerunRequested) {
        rerunRequested = false;
        void drain();
      }
    });
    return running;
  };

  return { drain };
}
