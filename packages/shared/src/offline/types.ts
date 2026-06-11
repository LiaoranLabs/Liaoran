export type OutboxEntity = "task" | "project" | "section" | "label" | "comment";

export type OutboxOpKind = "create" | "update" | "delete";

/**
 * One durable, replayable mutation. `payload` is the full optimistic
 * row for creates and the field delta for updates (matching the wire
 * contracts the live handlers already use); deletes carry no payload.
 * Stored as JSON — Date fields serialize to ISO strings, which every
 * server input schema coerces back.
 */
export interface OutboxOp {
  opId: string;
  entity: OutboxEntity;
  kind: OutboxOpKind;
  entityId: string;
  payload?: unknown;
  enqueuedAt: number;
  attempts: number;
}

/**
 * Durable storage for the queue. Implementations persist the whole
 * array on every change — queues are small (bounded by coalescing)
 * and whole-array writes keep the contract trivial to implement on
 * IndexedDB, expo-file-system, and localStorage alike.
 */
export interface OutboxStore {
  load(): Promise<OutboxOp[]>;
  save(ops: OutboxOp[]): Promise<void>;
}

/**
 * Platform connectivity signal. `subscribe` fires the callback on
 * transitions to online (used to kick the drainer); `isOnline` is a
 * best-effort hint — the drainer treats a network-level fetch failure
 * as the ground truth regardless.
 */
export interface ConnectivitySource {
  isOnline(): boolean;
  subscribe(onOnline: () => void): () => void;
}

export interface FailedOp {
  op: OutboxOp;
  message: string;
  failedAt: number;
}
