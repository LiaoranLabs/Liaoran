import type {
  CommentWithAuthor,
  Label,
  Notification,
  Project,
  Section,
  Task,
} from "../schemas/index.ts";
import type {
  ClientSyncOp,
  SequencedSyncOp,
  SyncHash,
  SqlStatementSyncPayload,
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

export interface LocalDbSnapshot {
  version: number;
  watermark: number;
  headHash: SyncHash;
  tables: Record<string, Record<string, Record<string, unknown>>>;
  pendingOps: ClientSyncOp[];
}

export interface LocalDb {
  restore(): Promise<void>;
  flush(): Promise<void>;
  clear(): Promise<void>;
  importSqlDump(
    sql: string,
    cursor: { watermark: number; headHash: SyncHash; schemaVersion?: string },
  ): Promise<void>;
  execute(statements: SqlStatementSyncPayload[]): Promise<void>;
  applySequencedOp(op: SequencedSyncOp): Promise<void>;
  getWatermark(): number;
  /** Schema version the local tables are actually in (may exceed the app's build constant after a server-forced bootstrap). */
  getSchemaVersion(): string;
  getHeadHash(): SyncHash;
  setWatermark(seq: number): Promise<void>;
  setSyncCursor(seq: number, headHash: SyncHash): Promise<void>;
  getPendingOps(): ClientSyncOp[];
  addPendingOp(op: ClientSyncOp): Promise<void>;
  removePendingOps(opIds: readonly string[]): Promise<void>;
  hasSyncedData(): boolean;
  subscribe(listener: () => void): () => void;
  getRevision(): number;
  listTasks(): Task[];
  listProjects(): ProjectWithRole[];
  listSections(): Section[];
  listLabels(): Label[];
  listCommentsForTask(taskId: string): CommentWithAuthor[];
  listNotifications(): Notification[];
  close(): Promise<void>;
}
