import type { SyncClient, SyncClientEvent } from "@liaoran/sync/client";
import type { Transaction } from "@liaoran/sync/core";
import type {
  CommentWithAuthor,
  Label,
  Project,
  Section,
  Task,
} from "../schemas/index.ts";
import type { CanonicalEntityChange, SyncEntityTypes } from "../sync/oplog.ts";
import type { SyncEntityName, SyncEntityRow } from "../sync/entity-schema.ts";
import type { HttpClient } from "../http/types.ts";

export type LocalSqlParam = string | number | boolean | null;
export interface LocalSqlStatement {
  sql: string;
  params?: LocalSqlParam[];
}
export interface LocalSqliteAdapter {
  open(): Promise<void>;
  exec(statements: LocalSqlStatement[]): Promise<void>;
  execRaw(sql: string): Promise<void>;
  select<T extends Record<string, unknown>>(
    sql: string,
    params?: LocalSqlParam[],
  ): Promise<T[]>;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export type ProjectWithRole = Project & { role: "admin" };
/** Compatibility view, derived on demand; complete row histories are not persisted. */
export interface PendingEntityChange {
  seq: number;
  syncKey: string;
  payloadJson: string;
  recordedAt: string;
  change: CanonicalEntityChange;
  mutationId: string;
}

export interface LocalDb {
  restore(): Promise<void>;
  flush(): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;
  unload(): Promise<void>;
  getWatermark(): number;
  getGeneration(): string | null;
  getSchemaVersion(): string;
  isBootstrapRequired(): boolean;
  getClientId(): string;
  getPendingOperationCount(): number;
  getTransactions(): Promise<Transaction[]>;
  getEntityRow<E extends SyncEntityName>(
    entity: E,
    key: SyncEntityTypes[E]["key"],
  ): SyncEntityRow<E> | null;
  listEntityRows<E extends SyncEntityName>(entity: E): SyncEntityRow<E>[];
  enqueueLocalChanges(
    changes: readonly CanonicalEntityChange[],
    recordedAt?: string,
  ): Promise<PendingEntityChange[]>;
  subscribe(listener: () => void): () => void;
  getRevision(): number;
  listTasks(): Task[];
  listProjects(): ProjectWithRole[];
  listSections(): Section[];
  listLabels(): Label[];
  listCommentsForTask(taskId: string): CommentWithAuthor[];
  /** Sync engine; runtime delegates lifecycle and reconciliation. */
  getSyncClient(): SyncClient;
  configureSync(
    api: HttpClient,
    options?: { reconcileIntervalMs?: number; localPushDelayMs?: number },
  ): void;
  resumeSync(): Promise<void>;
  pauseSync(): Promise<void>;
  notifyRemoteChange(): void;
  onSyncEvent(listener: (event: SyncClientEvent) => void): () => void;
}
