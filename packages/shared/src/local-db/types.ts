import type {
  CommentWithAuthor,
  Label,
  Notification,
  Project,
  Section,
  Task,
} from "../schemas/index.ts";
import type {
  CanonicalEntityChange,
  SequencedEntityChange,
  SyncEntityTypes,
  SyncGeneration,
} from "../sync/oplog.ts";
import type {
  SyncEntityName,
  SyncEntityRow,
} from "../sync/entity-schema.ts";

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

export interface PendingEntityChange {
  seq: number;
  syncKey: string;
  payloadJson: string;
  recordedAt: string;
  change: CanonicalEntityChange;
}

export type PendingEntityChangeCapture = Pick<
  PendingEntityChange,
  "seq" | "syncKey" | "payloadJson"
>;

export type LocalDbApplyResult = "applied" | "stale";
export type PullPageApplyResult = LocalDbApplyResult | "unchanged";

export interface PullPageApplyInput {
  expectedWatermark: number;
  generation: SyncGeneration;
  nextSince: number;
  changes: readonly SequencedEntityChange[];
  isCurrent?: () => boolean;
}

export interface BootstrapPullPageApplyInput {
  expectedWatermark: number;
  generation: SyncGeneration;
  nextSince: number;
  changes: readonly SequencedEntityChange[];
  isCurrent?: () => boolean;
}

export type BootstrapPullPageApplyResult =
  | "staged"
  | "published"
  | "stale";

export interface BootstrapRestartInput {
  expectedWatermark: number;
  expectedGeneration: SyncGeneration | null;
  isCurrent?: () => boolean;
}

export interface LocalDb {
  restore(): Promise<void>;
  flush(): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;
  /** Close the adapter and forget only the in-memory replica projection. */
  unload(): Promise<void>;

  getWatermark(): number;
  getGeneration(): SyncGeneration | null;
  getBootstrapWatermark(): number | null;
  getBootstrapGeneration(): SyncGeneration | null;
  getSchemaVersion(): string;
  isBootstrapRequired(): boolean;
  getPendingChanges(limit?: number): PendingEntityChange[];
  getEntityRow<E extends SyncEntityName>(
    entity: E,
    key: SyncEntityTypes[E]["key"],
  ): SyncEntityRow<E> | null;
  listEntityRows<E extends SyncEntityName>(entity: E): SyncEntityRow<E>[];

  enqueueLocalChanges(
    changes: readonly CanonicalEntityChange[],
    recordedAt?: string,
  ): Promise<PendingEntityChange[]>;
  settlePushAttempt(
    captured: readonly PendingEntityChangeCapture[],
    isCurrent?: () => boolean,
  ): Promise<LocalDbApplyResult>;
  applyPullPage(input: PullPageApplyInput): Promise<PullPageApplyResult>;
  applyBootstrapPullPage(
    input: BootstrapPullPageApplyInput,
  ): Promise<BootstrapPullPageApplyResult>;
  restartBootstrap(input: BootstrapRestartInput): Promise<LocalDbApplyResult>;

  subscribe(listener: () => void): () => void;
  getRevision(): number;
  listTasks(): Task[];
  listProjects(): ProjectWithRole[];
  listSections(): Section[];
  listLabels(): Label[];
  listCommentsForTask(taskId: string): CommentWithAuthor[];
  listNotifications(): Notification[];
}
