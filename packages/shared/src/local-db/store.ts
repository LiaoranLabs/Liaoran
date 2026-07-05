import {
  CommentWithAuthorSchema,
  LabelSchema,
  NotificationSchema,
  ProjectSchema,
  SectionSchema,
  TaskSchema,
} from "../schemas/index.ts";
import {
  GENESIS_SYNC_HASH,
  SYNC_BOOTSTRAP_TABLES,
  SyncHashSchema,
  type ClientSyncOp,
  type SequencedSyncOp,
  type SyncBootstrapTable,
  type SyncHash,
} from "../sync/oplog.ts";
import { orphanLinkedLabel } from "../util/label-kind.ts";
import { canonicalizeInsertStatement } from "./sql.ts";
import type {
  LocalDb,
  LocalSqliteAdapter,
  LocalSqlStatement,
} from "./types.ts";

export const LOCAL_DB_SCHEMA_VERSION = "6";
// Oldest client schema the server still accepts ops/pulls from. Bump ONLY on
// destructive schema changes (rename/drop/semantic change); additive changes
// must leave it alone so stale apps keep working via server-forced bootstrap.
export const MIN_SUPPORTED_SCHEMA_VERSION = "6";

export function schemaVersionNumber(
  version: string | null | undefined,
): number {
  if (!version) return 0;
  const parsed = Number.parseInt(version, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const WATERMARK_KEY = "watermark";
const HEAD_HASH_KEY = "head_hash";
const SCHEMA_VERSION_KEY = "schema_version";

const SYNC_TABLES = SYNC_BOOTSTRAP_TABLES;
type SyncTable = SyncBootstrapTable;
type RawRow = Record<string, unknown>;

const LOCAL_SCHEMA: LocalSqlStatement[] = [
  {
    sql: "DROP TABLE IF EXISTS areas",
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      description TEXT,
      background_url TEXT,
      pm_agent_id TEXT,
      archived_at TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      support_notes TEXT,
      is_sequential INTEGER,
      is_focused INTEGER,
      order_num INTEGER,
      rev INTEGER,
      rev_by TEXT,
      deleted_at TEXT,
      purged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      description TEXT,
      order_num INTEGER,
      is_collapsed INTEGER,
      rev INTEGER,
      rev_by TEXT,
      archived_at TEXT,
      purged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'inbox',
      kind TEXT NOT NULL DEFAULT 'user',
      description TEXT,
      priority TEXT,
      energy_level TEXT,
      time_estimate TEXT,
      is_focused_today INTEGER,
      due_date TEXT,
      start_date TEXT,
      review_at TEXT,
      completed_at TEXT,
      recurrence TEXT,
      attachments TEXT,
      checklist TEXT,
      project_id TEXT,
      section_id TEXT,
      parent_task_id TEXT,
      assignee_id TEXT,
      blocker_reason TEXT,
      blocked_by TEXT,
      blocks TEXT,
      order_nums TEXT,
      agent_last_run_id TEXT,
      agent_last_touched_at TEXT,
      agent_reviewed_at TEXT,
      rev INTEGER,
      rev_by TEXT,
      archived_at TEXT,
      deleted_at TEXT,
      purged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS labels (
      name TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'label',
      color TEXT,
      order_num INTEGER,
      rev INTEGER,
      rev_by TEXT,
      deleted_at TEXT,
      purged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS task_labels (
      task_id TEXT NOT NULL,
      label_name TEXT NOT NULL,
      PRIMARY KEY (task_id, label_name)
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      agent_task_id TEXT,
      text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT '',
      task_id TEXT,
      entity_id TEXT,
      actor_id TEXT,
      payload TEXT,
      read_at TEXT,
      dismissed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS local_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
  },
  {
    sql: `CREATE TABLE IF NOT EXISTS local_pending_ops (
      op_id TEXT PRIMARY KEY,
      op_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  },
  {
    sql: `CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id)`,
  },
  {
    sql: `CREATE INDEX IF NOT EXISTS tasks_section_idx ON tasks(section_id)`,
  },
  {
    sql: `CREATE INDEX IF NOT EXISTS comments_task_idx ON comments(task_id)`,
  },
  {
    sql: `CREATE INDEX IF NOT EXISTS notifications_inbox_idx ON notifications(dismissed_at, created_at)`,
  },
];

const DROP_SYNC_TABLES: LocalSqlStatement[] = SYNC_TABLES.map((table) => ({
  sql: `DROP TABLE IF EXISTS ${table}`,
}));
const DROP_LOCAL_SCHEMA: LocalSqlStatement[] = [
  ...DROP_SYNC_TABLES,
  { sql: "DROP TABLE IF EXISTS local_pending_ops" },
  { sql: "DROP TABLE IF EXISTS local_sync_meta" },
];

const LOCAL_META_SCHEMA: LocalSqlStatement[] = [
  {
    sql: `CREATE TABLE IF NOT EXISTS local_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
  },
];

function emptyTables(): Record<SyncTable, RawRow[]> {
  return Object.fromEntries(
    SYNC_TABLES.map((table) => [table, []]),
  ) as unknown as Record<SyncTable, RawRow[]>;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function toBool(value: unknown): boolean | null {
  if (value == null) return null;
  return value === true || value === 1 || value === "1";
}

function rowDate(row: RawRow, key: string): unknown {
  return row[key] ?? new Date().toISOString();
}

function rowToProject(row: RawRow) {
  return {
    ...ProjectSchema.parse({
      id: String(row.id),
      name: String(row.name ?? ""),
      description: row.description ?? null,
      status: row.status ?? "active",
      supportNotes: row.support_notes ?? null,
      isSequential: toBool(row.is_sequential),
      isFocused: toBool(row.is_focused),
      orderNum: row.order_num ?? null,
      archivedAt: row.archived_at ?? null,
      createdAt: rowDate(row, "created_at"),
      updatedAt: rowDate(row, "updated_at"),
    }),
    role: "admin" as const,
  };
}

function rowToSection(row: RawRow) {
  return SectionSchema.parse({
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title ?? ""),
    description: row.description ?? null,
    orderNum: row.order_num ?? null,
    isCollapsed: toBool(row.is_collapsed),
    archivedAt: row.archived_at ?? null,
    createdAt: rowDate(row, "created_at"),
    updatedAt: rowDate(row, "updated_at"),
  });
}

function rowToLabel(row: RawRow) {
  return LabelSchema.parse({
    kind: row.kind ?? "label",
    name: String(row.name),
    color: row.color ?? null,
    orderNum: row.order_num ?? null,
    createdAt: rowDate(row, "created_at"),
    updatedAt: rowDate(row, "updated_at"),
  });
}

function labelsForTask(tables: Record<SyncTable, RawRow[]>, taskId: string) {
  const linked = tables.task_labels
    .filter((row) => row.task_id === taskId)
    .map((row) => String(row.label_name));
  return linked
    .map((name) => {
      const row = tables.labels.find((label) => label.name === name);
      return row ? rowToLabel(row) : orphanLinkedLabel(name);
    })
    .filter((label): label is NonNullable<typeof label> => !!label);
}

function rowToTask(tables: Record<SyncTable, RawRow[]>, row: RawRow) {
  return TaskSchema.parse({
    id: String(row.id),
    title: String(row.title ?? ""),
    status: row.status ?? "inbox",
    kind: row.kind ?? "user",
    description: row.description ?? null,
    priority: row.priority ?? null,
    energyLevel: row.energy_level ?? null,
    isFocusedToday: toBool(row.is_focused_today),
    dueDate: row.due_date ?? null,
    startDate: row.start_date ?? null,
    reviewAt: row.review_at ?? null,
    completedAt: row.completed_at ?? null,
    archivedAt: row.archived_at ?? null,
    recurrence: parseJson(row.recurrence),
    attachments: parseJson(row.attachments),
    checklist: parseJson(row.checklist),
    projectId: row.project_id ?? null,
    sectionId: row.section_id ?? null,
    parentTaskId: row.parent_task_id ?? null,
    assigneeId: row.assignee_id ?? null,
    agentLastRunId: row.agent_last_run_id ?? null,
    agentLastTouchedAt: row.agent_last_touched_at ?? null,
    agentReviewedAt: row.agent_reviewed_at ?? null,
    blockerReason: row.blocker_reason ?? null,
    blockedBy: parseJson(row.blocked_by),
    blocks: parseJson(row.blocks),
    orderNums: parseJson(row.order_nums),
    deletedAt: row.deleted_at ?? null,
    purgedAt: row.purged_at ?? null,
    createdAt: rowDate(row, "created_at"),
    updatedAt: rowDate(row, "updated_at"),
    labels: labelsForTask(tables, String(row.id)),
  });
}

function rowToComment(row: RawRow) {
  return CommentWithAuthorSchema.parse({
    id: String(row.id),
    taskId: String(row.task_id),
    userId: String(row.user_id ?? ""),
    agentTaskId: row.agent_task_id ?? null,
    text: String(row.text ?? ""),
    createdAt: rowDate(row, "created_at"),
    updatedAt: rowDate(row, "updated_at"),
    author: null,
  });
}

function rowToNotification(row: RawRow) {
  return NotificationSchema.parse({
    id: String(row.id),
    kind: String(row.kind ?? ""),
    taskId: row.task_id ?? null,
    entityId: row.entity_id ?? null,
    actorId: row.actor_id ?? null,
    payload: parseJson(row.payload),
    readAt: row.read_at ?? null,
    dismissedAt: row.dismissed_at ?? null,
    createdAt: rowDate(row, "created_at"),
  });
}

function parsePendingOp(row: RawRow): ClientSyncOp | null {
  try {
    return JSON.parse(String(row.op_json)) as ClientSyncOp;
  } catch {
    return null;
  }
}

class SqliteLocalDb implements LocalDb {
  private readonly adapter: LocalSqliteAdapter;
  private opened = false;
  private watermark = 0;
  private headHash: SyncHash = GENESIS_SYNC_HASH;
  // The schema version the local tables are ACTUALLY in — the app constant
  // for locally-created tables, or the dump's version after a bootstrap
  // import (which may be newer than this build's LOCAL_DB_SCHEMA_VERSION).
  private schemaVersion = LOCAL_DB_SCHEMA_VERSION;
  private pendingOps: ClientSyncOp[] = [];
  private tables = emptyTables();
  private listeners = new Set<() => void>();
  private revision = 0;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(adapter: LocalSqliteAdapter) {
    this.adapter = adapter;
  }

  async restore(): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      await this.loadMeta();
      await this.loadPendingOps();
      await this.refreshTables();
      this.emit();
    });
  }

  async flush(): Promise<void> {
    await this.serialize(async () => {
      await this.open();
    });
  }

  async clear(): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      await this.adapter.transaction(async () => {
        await this.adapter.exec([
          ...SYNC_TABLES.map((table) => ({ sql: `DELETE FROM ${table}` })),
          { sql: "DELETE FROM local_pending_ops" },
          { sql: "DELETE FROM local_sync_meta" },
          {
            // The (possibly dump-provided) tables survive a clear, so the
            // stamped version must survive with them.
            sql: `INSERT INTO local_sync_meta (key, value) VALUES (?, ?)`,
            params: [SCHEMA_VERSION_KEY, this.schemaVersion],
          },
        ]);
      });
      this.watermark = 0;
      this.headHash = GENESIS_SYNC_HASH;
      this.pendingOps = [];
      this.tables = emptyTables();
      this.emit();
    });
  }

  async importSqlDump(
    sql: string,
    cursor: { watermark: number; headHash: SyncHash; schemaVersion?: string },
  ): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      const watermark = Math.max(0, cursor.watermark);
      const headHash =
        watermark === 0
          ? GENESIS_SYNC_HASH
          : SyncHashSchema.parse(cursor.headHash);
      // The dump's CREATE TABLEs define what the local tables now are, so
      // record its version when it's NEWER than this build's constant (a
      // server-forced bootstrap on a stale client). An older dump means the
      // server lags this build — LOCAL_SCHEMA below still ensures this
      // build's tables, and stamping the older number would make the next
      // open() drop + re-bootstrap in a loop, so keep the build version.
      const schemaVersion =
        cursor.schemaVersion &&
        schemaVersionNumber(cursor.schemaVersion) >
          schemaVersionNumber(LOCAL_DB_SCHEMA_VERSION)
          ? cursor.schemaVersion
          : LOCAL_DB_SCHEMA_VERSION;

      await this.adapter.exec([{ sql: "PRAGMA foreign_keys = OFF" }]);
      try {
        await this.adapter.exec(DROP_SYNC_TABLES);
        await this.adapter.execRaw(sql);
        await this.adapter.exec(LOCAL_SCHEMA);
        this.watermark = watermark;
        this.headHash = headHash;
        this.schemaVersion = schemaVersion;
        await this.adapter.transaction(async () => {
          await this.adapter.exec([
            { sql: "DELETE FROM local_pending_ops" },
            {
              sql: `INSERT INTO local_sync_meta (key, value)
              VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
              params: [SCHEMA_VERSION_KEY, schemaVersion],
            },
            {
              sql: `INSERT INTO local_sync_meta (key, value)
              VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
              params: [WATERMARK_KEY, String(this.watermark)],
            },
            {
              sql: `INSERT INTO local_sync_meta (key, value)
              VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
              params: [HEAD_HASH_KEY, this.headHash],
            },
          ]);
        });
      } finally {
        await this.adapter.exec([{ sql: "PRAGMA foreign_keys = ON" }]);
      }

      await this.loadPendingOps();
      await this.refreshTables();
      this.emit();
    });
  }

  async execute(statements: LocalSqlStatement[]): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      await this.adapter.transaction(async () => {
        await this.adapter.exec(statements);
      });
      await this.refreshTables();
      this.emit();
    });
  }

  async applySequencedOp(op: SequencedSyncOp): Promise<void> {
    // Server-sequenced ops are already canonicalized on ingest, so this is
    // a no-op today — it guards replay idempotency against any op producer
    // that missed canonicalization (e.g. a stale server).
    await this.execute(op.payload.statements.map(canonicalizeInsertStatement));
  }

  getWatermark(): number {
    return this.watermark;
  }

  getSchemaVersion(): string {
    return this.schemaVersion;
  }

  getHeadHash(): SyncHash {
    return this.headHash;
  }

  async setWatermark(seq: number): Promise<void> {
    await this.setSyncCursor(seq, seq === 0 ? GENESIS_SYNC_HASH : this.headHash);
  }

  async setSyncCursor(seq: number, headHash: SyncHash): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      this.watermark = Math.max(0, seq);
      this.headHash =
        this.watermark === 0
          ? GENESIS_SYNC_HASH
          : SyncHashSchema.parse(headHash);
      await this.adapter.transaction(async () => {
        await this.setMeta(WATERMARK_KEY, String(this.watermark));
        await this.setMeta(HEAD_HASH_KEY, this.headHash);
      });
      this.emit();
    });
  }

  getPendingOps(): ClientSyncOp[] {
    return [...this.pendingOps];
  }

  async addPendingOp(op: ClientSyncOp): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      await this.adapter.exec([
        {
          sql: `INSERT OR IGNORE INTO local_pending_ops (op_id, op_json, created_at)
          VALUES (?, ?, ?)`,
          params: [op.opId, JSON.stringify(op), op.createdAt],
        },
      ]);
      await this.loadPendingOps();
      this.emit();
    });
  }

  async removePendingOps(opIds: readonly string[]): Promise<void> {
    if (opIds.length === 0) return;
    await this.serialize(async () => {
      await this.open();
      await this.adapter.exec(
        opIds.map((opId) => ({
          sql: "DELETE FROM local_pending_ops WHERE op_id = ?",
          params: [opId],
        })),
      );
      await this.loadPendingOps();
      this.emit();
    });
  }

  hasSyncedData(): boolean {
    return SYNC_TABLES.some((table) => this.tables[table].length > 0);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRevision(): number {
    return this.revision;
  }

  listTasks() {
    return this.tables.tasks
      .filter((row) => row.deleted_at == null)
      .map((row) => rowToTask(this.tables, row));
  }

  listProjects() {
    return this.tables.projects.map(rowToProject);
  }

  listSections() {
    return this.tables.sections.map(rowToSection);
  }

  listLabels() {
    return this.tables.labels.map(rowToLabel);
  }

  listCommentsForTask(taskId: string) {
    return this.tables.comments
      .filter((row) => row.task_id === taskId)
      .map(rowToComment);
  }

  listNotifications() {
    return this.tables.notifications.map(rowToNotification);
  }

  async close(): Promise<void> {
    await this.serialize(async () => {
      await this.adapter.close();
      this.opened = false;
    });
  }

  private async serialize<T>(run: () => Promise<T>): Promise<T> {
    const previous = this.operationQueue.catch(() => undefined);
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.operationQueue = previous.then(() => current);
    await previous;
    try {
      return await run();
    } finally {
      release();
    }
  }

  private async open(): Promise<void> {
    if (this.opened) return;
    await this.adapter.open();
    await this.resetStaleSchemaIfNeeded();
    await this.adapter.exec(LOCAL_SCHEMA);
    await this.setMeta(SCHEMA_VERSION_KEY, this.schemaVersion);
    this.opened = true;
  }

  private async resetStaleSchemaIfNeeded(): Promise<void> {
    await this.adapter.exec(LOCAL_META_SCHEMA);
    const rows = await this.adapter.select<{ value: string }>(
      "SELECT value FROM local_sync_meta WHERE key = ? LIMIT 1",
      [SCHEMA_VERSION_KEY],
    );
    const storedVersion = rows[0]?.value ?? null;
    // Full-table sync: the bootstrap dump carries the CREATE TABLE schema,
    // so a schema change is signalled by bumping LOCAL_DB_SCHEMA_VERSION.
    // No per-column check needed — a stale local DB is one whose version
    // is OLDER than this build's, and it gets dropped + re-bootstrapped
    // below. A NEWER stored version means a server bootstrap already
    // upgraded the tables past this build (schema changes are additive
    // between forced upgrades) — keep it, dropping would just re-import
    // the same newer dump.
    if (
      storedVersion &&
      schemaVersionNumber(storedVersion) >=
        schemaVersionNumber(LOCAL_DB_SCHEMA_VERSION)
    ) {
      this.schemaVersion = storedVersion;
      return;
    }
    if (!storedVersion && !(await this.hasExistingLocalData())) return;
    await this.adapter.exec(DROP_LOCAL_SCHEMA);
    this.watermark = 0;
    this.headHash = GENESIS_SYNC_HASH;
    this.pendingOps = [];
    this.tables = emptyTables();
    this.schemaVersion = LOCAL_DB_SCHEMA_VERSION;
  }

  private async hasExistingLocalData(): Promise<boolean> {
    const rows = await this.adapter.select<{ name: string }>(
      `SELECT name
       FROM sqlite_master
       WHERE type = 'table'
         AND name IN (${SYNC_TABLES.map(() => "?").join(", ")})
       LIMIT 1`,
      [...SYNC_TABLES],
    );
    return rows.length > 0;
  }

  private async setMeta(key: string, value: string): Promise<void> {
    await this.adapter.exec([
      {
        sql: `INSERT INTO local_sync_meta (key, value)
          VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        params: [key, value],
      },
    ]);
  }

  private async loadMeta(): Promise<void> {
    const rows = await this.adapter.select<{ key: string; value: string }>(
      "SELECT key, value FROM local_sync_meta",
    );
    const meta = new Map(rows.map((row) => [row.key, row.value]));
    const watermark = Number.parseInt(meta.get(WATERMARK_KEY) ?? "0", 10);
    this.watermark = Number.isFinite(watermark) && watermark > 0 ? watermark : 0;
    const headHash = meta.get(HEAD_HASH_KEY);
    const parsedHeadHash = SyncHashSchema.safeParse(headHash);
    this.headHash =
      this.watermark === 0 || !parsedHeadHash.success
        ? GENESIS_SYNC_HASH
        : parsedHeadHash.data;
    // schemaVersion is not re-read here: open() (which always precedes
    // loadMeta) has already normalized and re-stamped it.
  }

  private async loadPendingOps(): Promise<void> {
    const rows = await this.adapter.select(
      "SELECT op_json FROM local_pending_ops ORDER BY created_at ASC, op_id ASC",
    );
    this.pendingOps = rows
      .map(parsePendingOp)
      .filter((op): op is ClientSyncOp => !!op);
  }

  private async refreshTables(): Promise<void> {
    const next = emptyTables();
    for (const table of SYNC_TABLES) {
      next[table] = await this.adapter.select(`SELECT * FROM ${table}`);
    }
    this.tables = next;
  }

  private emit(): void {
    this.revision++;
    for (const listener of this.listeners) listener();
  }
}

export function createSqliteLocalDb(params: {
  adapter: LocalSqliteAdapter;
}): LocalDb {
  return new SqliteLocalDb(params.adapter);
}

export const createLocalDb = createSqliteLocalDb;
