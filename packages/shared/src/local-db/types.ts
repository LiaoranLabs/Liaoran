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
  EntityBootstrapResponse,
  SequencedEntityChange,
} from "../sync/oplog.ts";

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
  nextSince: number;
  changes: readonly SequencedEntityChange[];
  isCurrent?: () => boolean;
}

export interface BootstrapReplaceInput {
  expectedWatermark: number;
  head: number;
  rows: EntityBootstrapResponse["rows"];
  isCurrent?: () => boolean;
}

export interface LocalDb {
  restore(): Promise<void>;
  flush(): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;

  getWatermark(): number;
  getSchemaVersion(): string;
  isBootstrapRequired(): boolean;
  getPendingChanges(limit?: number): PendingEntityChange[];

  enqueueLocalChanges(
    optimisticStatements: readonly LocalSqlStatement[],
    recordedAt?: string,
  ): Promise<PendingEntityChange[]>;
  settlePushAttempt(
    captured: readonly PendingEntityChangeCapture[],
    isCurrent?: () => boolean,
  ): Promise<LocalDbApplyResult>;
  applyPullPage(input: PullPageApplyInput): Promise<PullPageApplyResult>;
  replaceFromBootstrap(
    input: BootstrapReplaceInput,
  ): Promise<LocalDbApplyResult>;

  subscribe(listener: () => void): () => void;
  getRevision(): number;
  listTasks(): Task[];
  listProjects(): ProjectWithRole[];
  listSections(): Section[];
  listLabels(): Label[];
  listCommentsForTask(taskId: string): CommentWithAuthor[];
  listNotifications(): Notification[];
}
