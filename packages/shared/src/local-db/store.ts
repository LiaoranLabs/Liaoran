import {
  CommentWithAuthorSchema,
  LabelSchema,
  NotificationSchema,
  ProjectSchema,
  SectionSchema,
  TaskSchema,
  type Label,
  type Section,
  type Task,
} from "../schemas/index.ts";
import {
  EntityPushRequestSchema,
  SequencedEntityChangeSchema,
  StoredEntityStateSchema,
  SYNC_ENTITY_COLUMNS,
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_META_TABLE_DDL,
  SYNC_OPS_TABLE_DDL,
  SYNC_PRIMARY_KEYS,
  SyncGenerationSchema,
  encodeEntitySyncKey,
  entitySyncKeyOfChange,
  type CanonicalEntityChange,
  type CommentSyncRow,
  type LabelSyncRow,
  type NotificationSyncRow,
  type ProjectSyncRow,
  type SectionSyncRow,
  type SyncGeneration,
  type SyncEntityName,
  type SyncEntityTypes,
  type TaskSyncRow,
} from "../sync/oplog.ts";
import type { SyncEntityRow } from "../sync/entity-schema.ts";
import {
  CANONICAL_SELECT_LISTS,
  buildEntityDeleteStatement,
  buildEntityPutStatement,
  canonicalSqlValue,
  entityColumnForProperty,
  quoteSqlIdentifier,
} from "../sync/entity-sql.ts";
import { orphanLinkedLabel } from "../util/label-kind.ts";
import type {
  BootstrapPullPageApplyInput,
  BootstrapPullPageApplyResult,
  BootstrapRestartInput,
  LocalDb,
  LocalDbApplyResult,
  LocalSqliteAdapter,
  LocalSqlStatement,
  PendingEntityChange,
  PendingEntityChangeCapture,
  ProjectWithRole,
  PullPageApplyResult,
  PullPageApplyInput,
} from "./types.ts";

export const LOCAL_DB_SCHEMA_VERSION = "7";

const textEncoder = new TextEncoder();

const WATERMARK_KEY = "watermark";
const GENERATION_KEY = "sync_generation";
const SCHEMA_VERSION_KEY = "schema_version";
const BOOTSTRAP_REQUIRED_KEY = "bootstrap_required";
const BOOTSTRAP_WATERMARK_KEY = "bootstrap_staging_watermark";
const BOOTSTRAP_GENERATION_KEY = "bootstrap_staging_generation";

const SYNC_TABLES: readonly SyncEntityName[] = SYNC_ENTITY_NAMES;
const BOOTSTRAP_STAGE_TABLES = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity) => [
    entity,
    `sync_bootstrap_${entity}`,
  ]),
) as Record<SyncEntityName, string>;
type RawPendingRow = {
  seq: number;
  entity: string;
  sync_key: string;
  payload_json: string;
  recorded_at: string;
};

const PROJECTION_SCHEMA: LocalSqlStatement[] = [
  { sql: "DROP TABLE IF EXISTS areas" },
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
      trigger_spec TEXT,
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
  { sql: "CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id)" },
  { sql: "CREATE INDEX IF NOT EXISTS tasks_section_idx ON tasks(section_id)" },
  { sql: "CREATE INDEX IF NOT EXISTS comments_task_idx ON comments(task_id)" },
  {
    sql: "CREATE INDEX IF NOT EXISTS notifications_inbox_idx ON notifications(dismissed_at, created_at)",
  },
];

const DROP_ALL_LOCAL_TABLES: LocalSqlStatement[] = [
  ...SYNC_TABLES.map((table) => ({ sql: `DROP TABLE IF EXISTS ${table}` })),
  ...SYNC_TABLES.map((entity) => ({
    sql: `DROP TABLE IF EXISTS ${quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity])}`,
  })),
  { sql: "DROP TABLE IF EXISTS sync_ops" },
  { sql: "DROP TABLE IF EXISTS sync_meta" },
  { sql: "DROP TABLE IF EXISTS local_pending_ops" },
  { sql: "DROP TABLE IF EXISTS local_sync_meta" },
];

// The catalog declares entities parent-before-child, so puts follow catalog
// order and deletes run in reverse. A new catalog entity joins both phases
// automatically.
const PUT_PHASE: readonly SyncEntityName[] = SYNC_ENTITY_NAMES;
const DELETE_PHASE: readonly SyncEntityName[] = [...SYNC_ENTITY_NAMES].reverse();

type AnySyncEntityRow = SyncEntityRow<SyncEntityName>;
type EntityRowCache = Record<
  SyncEntityName,
  Map<string, AnySyncEntityRow>
>;

function emptyEntityRows(): EntityRowCache {
  return Object.fromEntries(
    SYNC_TABLES.map((entity) => [entity, new Map()]),
  ) as EntityRowCache;
}

function rowsFor<E extends SyncEntityName>(
  cache: EntityRowCache,
  entity: E,
): Map<string, SyncEntityRow<E>> {
  return cache[entity] as unknown as Map<string, SyncEntityRow<E>>;
}

function syncKeyForRow<E extends SyncEntityName>(
  entity: E,
  row: SyncEntityRow<E>,
): string {
  return entitySyncKeyOfChange({
    op: "put",
    entity,
    row,
  } as CanonicalEntityChange);
}

function parseCanonicalRow<E extends SyncEntityName>(
  entity: E,
  row: unknown,
): SyncEntityRow<E> {
  return SYNC_ENTITY_ROW_SCHEMAS[entity].parse(row) as SyncEntityRow<E>;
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

function rowToProject(row: ProjectSyncRow): ProjectWithRole {
  return {
    ...ProjectSchema.parse({
      id: row.id,
      name: row.name,
      description: row.description ?? null,
      status: row.status ?? "active",
      supportNotes: row.supportNotes ?? null,
      isSequential: toBool(row.isSequential),
      isFocused: toBool(row.isFocused),
      orderNum: row.orderNum ?? null,
      archivedAt: row.archivedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
    role: "admin",
  };
}

function rowToSection(row: SectionSyncRow) {
  return SectionSchema.parse({
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description ?? null,
    orderNum: row.orderNum ?? null,
    isCollapsed: toBool(row.isCollapsed),
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function rowToLabel(row: LabelSyncRow) {
  return LabelSchema.parse({
    kind: row.kind ?? "label",
    name: row.name,
    color: row.color ?? null,
    orderNum: row.orderNum ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function isVisibleProjectRow(row: ProjectSyncRow): boolean {
  return row.deletedAt === null && row.status !== "delete";
}

function isVisibleLabelRow(row: LabelSyncRow): boolean {
  return row.deletedAt === null;
}

interface TaskLabelLookup {
  labelRowsByName: ReadonlyMap<string, LabelSyncRow>;
  labelNamesByTask: ReadonlyMap<string, string[]>;
}

function taskLabelLookup(cache: EntityRowCache): TaskLabelLookup {
  const allLabelRowsByName = new Map(
    [...rowsFor(cache, "labels").values()].map((row) => [row.name, row] as const),
  );
  const labelRowsByName = new Map(
    [...allLabelRowsByName.values()]
      .filter(isVisibleLabelRow)
      .map((row) => [row.name, row] as const),
  );
  const labelNamesByTask = new Map<string, string[]>();
  for (const link of rowsFor(cache, "task_labels").values()) {
    const label = allLabelRowsByName.get(link.labelName);
    if (label && !isVisibleLabelRow(label)) continue;
    const taskId = link.taskId;
    const names = labelNamesByTask.get(taskId);
    if (names) names.push(link.labelName);
    else labelNamesByTask.set(taskId, [link.labelName]);
  }
  return { labelRowsByName, labelNamesByTask };
}

function labelsForTask(lookup: TaskLabelLookup, taskId: string) {
  return (lookup.labelNamesByTask.get(taskId) ?? [])
    .map((name) => {
      const row = lookup.labelRowsByName.get(name);
      return row ? rowToLabel(row) : orphanLinkedLabel(name);
    })
    .filter((label): label is NonNullable<typeof label> => !!label);
}

function rowToTask(lookup: TaskLabelLookup, row: TaskSyncRow) {
  return TaskSchema.parse({
    id: row.id,
    title: row.title,
    status: row.status ?? "inbox",
    kind: row.kind ?? "user",
    description: row.description ?? null,
    priority: row.priority ?? null,
    energyLevel: row.energyLevel ?? null,
    isFocusedToday: toBool(row.isFocusedToday),
    dueDate: row.dueDate ?? null,
    startDate: row.startDate ?? null,
    reviewAt: row.reviewAt ?? null,
    completedAt: row.completedAt ?? null,
    archivedAt: row.archivedAt ?? null,
    recurrence: parseJson(row.recurrence),
    trigger: parseJson(row.trigger),
    attachments: parseJson(row.attachments),
    checklist: parseJson(row.checklist),
    projectId: row.projectId ?? null,
    sectionId: row.sectionId ?? null,
    parentTaskId: row.parentTaskId ?? null,
    assigneeId: row.assigneeId ?? null,
    agentLastRunId: row.agentLastRunId ?? null,
    agentLastTouchedAt: row.agentLastTouchedAt ?? null,
    agentReviewedAt: row.agentReviewedAt ?? null,
    blockerReason: row.blockerReason ?? null,
    blockedBy: parseJson(row.blockedBy),
    blocks: parseJson(row.blocks),
    orderNums: parseJson(row.orderNums),
    deletedAt: row.deletedAt ?? null,
    purgedAt: row.purgedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    labels: labelsForTask(lookup, row.id),
  });
}

function rowToComment(row: CommentSyncRow) {
  return CommentWithAuthorSchema.parse({
    id: row.id,
    taskId: row.taskId,
    userId: row.userId,
    agentTaskId: row.agentTaskId ?? null,
    text: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    author: null,
  });
}

function rowToNotification(row: NotificationSyncRow) {
  return NotificationSchema.parse({
    id: row.id,
    kind: row.kind,
    taskId: row.taskId ?? null,
    entityId: row.entityId ?? null,
    actorId: row.actorId ?? null,
    payload: parseJson(row.payload),
    readAt: row.readAt ?? null,
    dismissedAt: row.dismissedAt ?? null,
    createdAt: row.createdAt,
  });
}

function dropBootstrapStageStatements(): LocalSqlStatement[] {
  return SYNC_ENTITY_NAMES.map((entity) => ({
    sql: `DROP TABLE IF EXISTS ${quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity])}`,
  }));
}

function createBootstrapStageStatements(): LocalSqlStatement[] {
  return SYNC_ENTITY_NAMES.flatMap((entity) => {
    const table = quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity]);
    const liveTable = quoteSqlIdentifier(entity);
    const columns = SYNC_ENTITY_COLUMNS[entity]
      .map(({ column }) => quoteSqlIdentifier(column))
      .join(", ");
    const keyColumns = (SYNC_PRIMARY_KEYS[entity] as readonly string[])
      .map((property) =>
        quoteSqlIdentifier(entityColumnForProperty(entity, property)),
      )
      .join(", ");
    const index = quoteSqlIdentifier(`${BOOTSTRAP_STAGE_TABLES[entity]}_key`);
    return [
      {
        sql: `CREATE TABLE ${table} AS SELECT ${columns} FROM ${liveTable} WHERE 0`,
      },
      { sql: `CREATE UNIQUE INDEX ${index} ON ${table} (${keyColumns})` },
    ];
  });
}

function resetBootstrapStageStatements(): LocalSqlStatement[] {
  return [
    ...dropBootstrapStageStatements(),
    ...createBootstrapStageStatements(),
  ];
}

function buildBootstrapStagePutStatement(
  entity: SyncEntityName,
  row: Record<string, unknown>,
): LocalSqlStatement {
  const columns = SYNC_ENTITY_COLUMNS[entity];
  const keyProperties = SYNC_PRIMARY_KEYS[entity] as readonly string[];
  const keyColumns = keyProperties.map((property) =>
    entityColumnForProperty(entity, property),
  );
  const updateColumns = columns.filter(
    ({ property }) => !keyProperties.includes(property),
  );
  const conflictAction =
    updateColumns.length === 0
      ? "DO NOTHING"
      : `DO UPDATE SET ${updateColumns
          .map(
            ({ column }) =>
              `${quoteSqlIdentifier(column)} = excluded.${quoteSqlIdentifier(column)}`,
          )
          .join(", ")}`;
  return {
    sql: `INSERT INTO ${quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity])} (${columns
      .map(({ column }) => quoteSqlIdentifier(column))
      .join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ON CONFLICT(${keyColumns
      .map(quoteSqlIdentifier)
      .join(", ")}) ${conflictAction}`,
    params: columns.map(({ property }) => canonicalSqlValue(row[property])),
  };
}

function buildBootstrapStageDeleteStatement(
  entity: SyncEntityName,
  key: readonly string[],
): LocalSqlStatement {
  const keyColumns = (SYNC_PRIMARY_KEYS[entity] as readonly string[]).map(
    (property) => entityColumnForProperty(entity, property),
  );
  if (key.length !== keyColumns.length) {
    throw new Error(`Invalid ${entity} bootstrap delete key arity`);
  }
  return {
    sql: `DELETE FROM ${quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity])} WHERE ${keyColumns
      .map((column) => `${quoteSqlIdentifier(column)} = ?`)
      .join(" AND ")}`,
    params: [...key],
  };
}

function bootstrapStageChangeStatements(
  changes: readonly CanonicalEntityChange[],
): LocalSqlStatement[] {
  const statements: LocalSqlStatement[] = [];
  for (const entity of DELETE_PHASE) {
    for (const change of changes) {
      if (change.op === "delete" && change.entity === entity) {
        statements.push(
          buildBootstrapStageDeleteStatement(entity, change.key),
        );
      }
    }
  }
  for (const entity of PUT_PHASE) {
    for (const change of changes) {
      if (change.op === "put" && change.entity === entity) {
        statements.push(
          buildBootstrapStagePutStatement(
            entity,
            change.row as Record<string, unknown>,
          ),
        );
      }
    }
  }
  return statements;
}

function publishBootstrapStageStatements(): LocalSqlStatement[] {
  return [
    ...DELETE_PHASE.map((entity) => ({
      sql: `DELETE FROM ${quoteSqlIdentifier(entity)}`,
    })),
    ...PUT_PHASE.map((entity) => {
      const columns = SYNC_ENTITY_COLUMNS[entity]
        .map(({ column }) => quoteSqlIdentifier(column))
        .join(", ");
      return {
        sql: `INSERT INTO ${quoteSqlIdentifier(entity)} (${columns}) SELECT ${columns} FROM ${quoteSqlIdentifier(BOOTSTRAP_STAGE_TABLES[entity])}`,
      };
    }),
  ];
}

function changeStatements(
  changes: readonly CanonicalEntityChange[],
): LocalSqlStatement[] {
  const statements: LocalSqlStatement[] = [];
  for (const entity of DELETE_PHASE) {
    for (const change of changes) {
      if (change.op === "delete" && change.entity === entity) {
        statements.push(buildEntityDeleteStatement(entity, change.key));
      }
    }
  }
  for (const entity of PUT_PHASE) {
    for (const change of changes) {
      if (change.op === "put" && change.entity === entity) {
        statements.push(
          buildEntityPutStatement(entity, change.row as Record<string, unknown>),
        );
      }
    }
  }
  return statements;
}

function pendingEntityChangeFromRow(row: RawPendingRow): PendingEntityChange {
  const stored = StoredEntityStateSchema.parse(JSON.parse(row.payload_json));
  if (
    stored.change.entity !== row.entity ||
    entitySyncKeyOfChange(stored.change) !== row.sync_key
  ) {
    throw new Error("Pending entity change has a mismatched sync key");
  }
  return {
    seq: Number(row.seq),
    syncKey: row.sync_key,
    payloadJson: row.payload_json,
    recordedAt: row.recorded_at,
    change: stored.change,
  };
}

function normalizeNonnegativeInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
  return value;
}

function validatePullPage(input: PullPageApplyInput) {
  const expectedWatermark = normalizeNonnegativeInt(
    input.expectedWatermark,
    "expectedWatermark",
  );
  const generation = SyncGenerationSchema.parse(input.generation);
  const nextSince = normalizeNonnegativeInt(input.nextSince, "nextSince");
  if (nextSince < expectedWatermark) {
    throw new Error("Pull nextSince cannot move the watermark backward");
  }
  const changes = input.changes.map((change) =>
    SequencedEntityChangeSchema.parse(change),
  );
  const entityKeys = new Set<string>();
  let previousSeq = expectedWatermark;
  for (const item of changes) {
    if (item.seq <= previousSeq || item.seq > nextSince) {
      throw new Error("Pull changes must have increasing seq values within the page boundary");
    }
    previousSeq = item.seq;
    const key = entitySyncKeyOfChange(item.change);
    if (entityKeys.has(key)) {
      throw new Error(`Pull page contains duplicate entity key ${key}`);
    }
    entityKeys.add(key);
  }
  return { expectedWatermark, generation, nextSince, changes };
}

class StaleBootstrapTransaction extends Error {}

class SqliteLocalDb implements LocalDb {
  private readonly adapter: LocalSqliteAdapter;
  private opened = false;
  private watermark = 0;
  private generation: SyncGeneration | null = null;
  private bootstrapWatermark: number | null = null;
  private bootstrapGeneration: SyncGeneration | null = null;
  private schemaVersion = LOCAL_DB_SCHEMA_VERSION;
  private bootstrapRequired = true;
  private pendingChanges: PendingEntityChange[] = [];
  private entityRows = emptyEntityRows();
  private listeners = new Set<() => void>();
  private revision = 0;
  // Per-revision memo of the hot list*() reads. Task-list rows call these
  // once per row per render; without the memo every call re-materializes
  // the whole table into fresh objects, and the fresh identities defeat
  // all downstream React memoization. Cleared in emit(), which every
  // entityRows mutation reaches synchronously.
  private listTasksCache: Task[] | null = null;
  private listProjectsCache: ProjectWithRole[] | null = null;
  private listSectionsCache: Section[] | null = null;
  private listLabelsCache: Label[] | null = null;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(adapter: LocalSqliteAdapter) {
    this.adapter = adapter;
  }

  async restore(): Promise<void> {
    await this.serialize(async () => {
      await this.open();
      await this.loadMeta();
      await this.loadPendingChanges();
      await this.refreshEntityRows();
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
          ...dropBootstrapStageStatements(),
          ...SYNC_TABLES.map((table) => ({ sql: `DELETE FROM ${table}` })),
          { sql: "DELETE FROM sync_ops" },
          { sql: "DELETE FROM sync_meta" },
          this.metaStatement(SCHEMA_VERSION_KEY, LOCAL_DB_SCHEMA_VERSION),
          this.metaStatement(WATERMARK_KEY, "0"),
          this.metaStatement(BOOTSTRAP_REQUIRED_KEY, "1"),
        ]);
      });
      this.watermark = 0;
      this.generation = null;
      this.bootstrapWatermark = null;
      this.bootstrapGeneration = null;
      this.schemaVersion = LOCAL_DB_SCHEMA_VERSION;
      this.bootstrapRequired = true;
      this.pendingChanges = [];
      this.entityRows = emptyEntityRows();
      this.emit();
    });
  }

  getWatermark(): number {
    return this.watermark;
  }

  getGeneration(): SyncGeneration | null {
    return this.generation;
  }

  getBootstrapWatermark(): number | null {
    return this.bootstrapWatermark;
  }

  getBootstrapGeneration(): SyncGeneration | null {
    return this.bootstrapGeneration;
  }

  getSchemaVersion(): string {
    return this.schemaVersion;
  }

  isBootstrapRequired(): boolean {
    return this.bootstrapRequired;
  }

  getPendingChanges(limit?: number): PendingEntityChange[] {
    if (limit === undefined) return [...this.pendingChanges];
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new Error("Pending mutation limit must be a non-negative integer");
    }
    return this.pendingChanges.slice(0, limit);
  }

  getEntityRow<E extends SyncEntityName>(
    entity: E,
    key: SyncEntityTypes[E]["key"],
  ): SyncEntityRow<E> | null {
    const syncKey = encodeEntitySyncKey({ entity, key });
    const row = rowsFor(this.entityRows, entity).get(syncKey);
    return row ? ({ ...row } as SyncEntityRow<E>) : null;
  }

  listEntityRows<E extends SyncEntityName>(entity: E): SyncEntityRow<E>[] {
    return [...rowsFor(this.entityRows, entity).entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, row]) => ({ ...row }) as SyncEntityRow<E>);
  }

  async enqueueLocalChanges(
    inputChanges: readonly CanonicalEntityChange[],
    recordedAt = new Date().toISOString(),
  ): Promise<PendingEntityChange[]> {
    if (inputChanges.length === 0) return [];
    if (!recordedAt) throw new Error("recordedAt is required");

    let committedKeys: string[] = [];
    let committedChanges: CanonicalEntityChange[] = [];
    await this.serialize(async () => {
      await this.open();
      committedKeys = await this.adapter.transaction(async () => {
        const request = EntityPushRequestSchema.parse({
          schemaVersion: LOCAL_DB_SCHEMA_VERSION,
          changes: inputChanges,
        });
        const changes = [...request.changes].sort((left, right) =>
          entitySyncKeyOfChange(left).localeCompare(
            entitySyncKeyOfChange(right),
          ),
        );
        const encodedRequest = JSON.stringify({
          schemaVersion: request.schemaVersion,
          changes,
        });
        if (textEncoder.encode(encodedRequest).byteLength > 1_000_000) {
          throw new Error(
            "Local entity change transaction exceeds the Push size limit",
          );
        }

        // A write that leaves the entity byte-identical to the current
        // replica state enqueues nothing. The cache always reflects the
        // newest local state, so an identical put means either the server
        // already has this exact row or an identical op is already pending —
        // re-enqueueing would only bump its seq and turn an in-flight push
        // settle stale. This is what keeps a rewrite-on-refetch bug from
        // becoming an endless push loop.
        const rows = changes
          .map((change) => ({
            change,
            entity: change.entity,
            syncKey: entitySyncKeyOfChange(change),
            payloadJson: JSON.stringify(
              StoredEntityStateSchema.parse({ kind: "entity_state", change }),
            ),
          }))
          .filter(({ change, syncKey, payloadJson }) => {
            const cached = rowsFor(this.entityRows, change.entity).get(syncKey);
            if (change.op === "delete") return cached !== undefined;
            if (!cached) return true;
            return (
              JSON.stringify(
                StoredEntityStateSchema.parse({
                  kind: "entity_state",
                  change: { op: "put", entity: change.entity, row: cached },
                }),
              ) !== payloadJson
            );
          });
        if (rows.length === 0) {
          committedChanges = [];
          return [];
        }
        await this.adapter.exec([
          ...changeStatements(rows.map((row) => row.change)),
          ...rows.map(({ entity, syncKey, payloadJson }) => ({
            sql: `INSERT INTO sync_ops (entity, sync_key, payload_json, recorded_at)
                  VALUES (?, ?, ?, ?)
                  ON CONFLICT(sync_key) DO UPDATE SET
                    seq = excluded.seq,
                    payload_json = excluded.payload_json,
                    recorded_at = excluded.recorded_at`,
            params: [entity, syncKey, payloadJson, recordedAt],
          })),
        ]);
        committedChanges = rows.map((row) => row.change);
        return rows.map((row) => row.syncKey);
      });
      if (committedKeys.length === 0) return;
      await this.reloadPendingChangesFor(committedKeys);
      this.applyEntityChangesToCache(committedChanges);
      this.emit();
    });
    if (committedKeys.length === 0) return [];

    const pendingBySyncKey = new Map(
      this.pendingChanges.map((row) => [row.syncKey, row]),
    );
    const committed = committedKeys.map((syncKey) =>
      pendingBySyncKey.get(syncKey),
    );
    if (committed.some((row) => !row)) {
      throw new Error("Committed pending entity changes could not be reloaded");
    }
    return committed as PendingEntityChange[];
  }

  async settlePushAttempt(
    captured: readonly PendingEntityChangeCapture[],
    isCurrent: () => boolean = () => true,
  ): Promise<LocalDbApplyResult> {
    if (captured.length === 0) {
      throw new Error("Cannot settle an empty Push attempt");
    }
    if (new Set(captured.map((row) => row.syncKey)).size !== captured.length) {
      throw new Error("Captured Push attempt contains duplicate entity keys");
    }

    return this.serialize(async () => {
      await this.open();
      const applied = await this.adapter.transaction(async () => {
        if (!isCurrent()) return false;
        const currentBySyncKey = await this.selectPendingRowsByKey(
          captured.map((row) => row.syncKey),
        );
        for (const capturedRow of captured) {
          const stored = StoredEntityStateSchema.parse(
            JSON.parse(capturedRow.payloadJson),
          );
          if (
            entitySyncKeyOfChange(stored.change) !== capturedRow.syncKey
          ) {
            return false;
          }
          const current = currentBySyncKey.get(capturedRow.syncKey);
          if (
            !current ||
            Number(current.seq) !== capturedRow.seq ||
            current.payload_json !== capturedRow.payloadJson
          ) {
            return false;
          }
        }
        await this.adapter.exec(
          captured.map((row) => ({
            sql: "DELETE FROM sync_ops WHERE seq = ? AND sync_key = ?",
            params: [row.seq, row.syncKey],
          })),
        );
        return true;
      });
      if (!applied) return "stale";
      // The transaction verified each captured row matched the persisted row
      // before deleting it, so the in-memory queue can drop them directly.
      const settledKeys = new Set(captured.map((row) => row.syncKey));
      this.pendingChanges = this.pendingChanges.filter(
        (row) => !settledKeys.has(row.syncKey),
      );
      this.emit();
      return "applied";
    });
  }
  async applyPullPage(input: PullPageApplyInput): Promise<PullPageApplyResult> {
    const page = validatePullPage(input);
    return this.serialize(async () => {
      await this.open();
      const outcome = await this.adapter.transaction(async () => {
        if (input.isCurrent && !input.isCurrent()) return "stale" as const;
        if (await this.hasPendingRows()) return "stale" as const;
        if (await this.readBootstrapRequired()) return "stale" as const;
        if ((await this.readWatermark()) !== page.expectedWatermark) {
          return "stale" as const;
        }
        if ((await this.readGeneration(GENERATION_KEY)) !== page.generation) {
          return "stale" as const;
        }
        if (
          page.changes.length === 0 &&
          page.nextSince === page.expectedWatermark
        ) {
          return "unchanged" as const;
        }
        await this.adapter.exec([
          ...changeStatements(page.changes.map((item) => item.change)),
          this.metaStatement(WATERMARK_KEY, String(page.nextSince)),
        ]);
        return "applied" as const;
      });
      if (outcome !== "applied") return outcome;
      this.watermark = page.nextSince;
      this.applyEntityChangesToCache(page.changes.map((item) => item.change));
      this.emit();
      return "applied";
    });
  }

  async applyBootstrapPullPage(
    input: BootstrapPullPageApplyInput,
  ): Promise<BootstrapPullPageApplyResult> {
    const page = validatePullPage(input);
    return this.serialize(async () => {
      await this.open();
      let outcome: BootstrapPullPageApplyResult;
      try {
        outcome = await this.adapter.transaction(async () => {
          if (input.isCurrent && !input.isCurrent()) return "stale" as const;
          if (await this.hasPendingRows()) return "stale" as const;
          if (!(await this.readBootstrapRequired())) return "stale" as const;

          const storedWatermark = await this.readBootstrapWatermark();
          const storedGeneration =
            storedWatermark === null
              ? null
              : await this.readGeneration(BOOTSTRAP_GENERATION_KEY);
          if (
            (storedWatermark === null && page.expectedWatermark !== 0) ||
            (storedWatermark !== null &&
              (storedWatermark !== page.expectedWatermark ||
                storedGeneration !== page.generation))
          ) {
            return "stale" as const;
          }
          const initialize =
            storedWatermark === null
              ? resetBootstrapStageStatements()
              : [];
          const confirmedEmpty =
            page.changes.length === 0 &&
            page.nextSince === page.expectedWatermark;
          if (confirmedEmpty) {
            await this.adapter.exec([
              ...initialize,
              ...publishBootstrapStageStatements(),
              this.metaStatement(WATERMARK_KEY, String(page.nextSince)),
              this.metaStatement(GENERATION_KEY, page.generation),
              this.metaStatement(BOOTSTRAP_REQUIRED_KEY, "0"),
              {
                sql: "DELETE FROM sync_meta WHERE key = ?",
                params: [BOOTSTRAP_WATERMARK_KEY],
              },
              {
                sql: "DELETE FROM sync_meta WHERE key = ?",
                params: [BOOTSTRAP_GENERATION_KEY],
              },
              ...dropBootstrapStageStatements(),
            ]);
            if (input.isCurrent && !input.isCurrent()) {
              throw new StaleBootstrapTransaction();
            }
            return "published" as const;
          }

          await this.adapter.exec([
            ...initialize,
            ...bootstrapStageChangeStatements(
              page.changes.map((item) => item.change),
            ),
            this.metaStatement(
              BOOTSTRAP_WATERMARK_KEY,
              String(page.nextSince),
            ),
            this.metaStatement(BOOTSTRAP_GENERATION_KEY, page.generation),
          ]);
          if (input.isCurrent && !input.isCurrent()) {
            throw new StaleBootstrapTransaction();
          }
          return "staged" as const;
        });
      } catch (error) {
        if (error instanceof StaleBootstrapTransaction) return "stale";
        throw error;
      }

      if (outcome === "stale") return outcome;
      if (outcome === "staged") {
        this.bootstrapWatermark = page.nextSince;
        this.bootstrapGeneration = page.generation;
        return outcome;
      }
      this.watermark = page.nextSince;
      this.generation = page.generation;
      this.bootstrapWatermark = null;
      this.bootstrapGeneration = null;
      this.bootstrapRequired = false;
      await this.refreshEntityRows();
      this.emit();
      return outcome;
    });
  }

  async restartBootstrap(
    input: BootstrapRestartInput,
  ): Promise<LocalDbApplyResult> {
    const expectedWatermark = normalizeNonnegativeInt(
      input.expectedWatermark,
      "expectedWatermark",
    );
    const expectedGeneration =
      input.expectedGeneration === null
        ? null
        : SyncGenerationSchema.parse(input.expectedGeneration);
    return this.serialize(async () => {
      await this.open();
      let applied: boolean;
      try {
        applied = await this.adapter.transaction(async () => {
          if (input.isCurrent && !input.isCurrent()) return false;
          const bootstrapRequired = await this.readBootstrapRequired();
          const bootstrapWatermark = bootstrapRequired
            ? await this.readBootstrapWatermark()
            : null;
          const currentWatermark = bootstrapRequired
            ? bootstrapWatermark ?? 0
            : await this.readWatermark();
          const currentGeneration = bootstrapRequired
            ? bootstrapWatermark === null
              ? null
              : await this.readGeneration(BOOTSTRAP_GENERATION_KEY)
            : await this.readGeneration(GENERATION_KEY);
          if (
            currentWatermark !== expectedWatermark ||
            currentGeneration !== expectedGeneration
          ) {
            return false;
          }
          await this.adapter.exec([
            ...dropBootstrapStageStatements(),
            {
              sql: "DELETE FROM sync_meta WHERE key = ?",
              params: [BOOTSTRAP_WATERMARK_KEY],
            },
            {
              sql: "DELETE FROM sync_meta WHERE key = ?",
              params: [BOOTSTRAP_GENERATION_KEY],
            },
            this.metaStatement(BOOTSTRAP_REQUIRED_KEY, "1"),
          ]);
          if (input.isCurrent && !input.isCurrent()) {
            throw new StaleBootstrapTransaction();
          }
          return true;
        });
      } catch (error) {
        if (error instanceof StaleBootstrapTransaction) return "stale";
        throw error;
      }
      if (!applied) return "stale";
      this.bootstrapWatermark = null;
      this.bootstrapGeneration = null;
      this.bootstrapRequired = true;
      return "applied";
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getRevision(): number {
    return this.revision;
  }

  listTasks() {
    if (!this.listTasksCache) {
      const lookup = taskLabelLookup(this.entityRows);
      this.listTasksCache = [...rowsFor(this.entityRows, "tasks").values()]
        .filter((row) => row.deletedAt == null)
        .map((row) => rowToTask(lookup, row));
    }
    return this.listTasksCache;
  }

  listProjects() {
    this.listProjectsCache ??= [
      ...rowsFor(this.entityRows, "projects").values(),
    ]
      .filter(isVisibleProjectRow)
      .map(rowToProject);
    return this.listProjectsCache;
  }

  listSections() {
    this.listSectionsCache ??= [
      ...rowsFor(this.entityRows, "sections").values(),
    ].map(rowToSection);
    return this.listSectionsCache;
  }

  listLabels() {
    this.listLabelsCache ??= [...rowsFor(this.entityRows, "labels").values()]
      .filter(isVisibleLabelRow)
      .map(rowToLabel);
    return this.listLabelsCache;
  }

  listCommentsForTask(taskId: string) {
    return [...rowsFor(this.entityRows, "comments").values()]
      .filter((row) => row.taskId === taskId)
      .map(rowToComment);
  }

  listNotifications() {
    return [...rowsFor(this.entityRows, "notifications").values()].map(
      rowToNotification,
    );
  }

  async close(): Promise<void> {
    await this.serialize(async () => {
      await this.adapter.close();
      this.opened = false;
    });
  }

  async unload(): Promise<void> {
    await this.serialize(async () => {
      try {
        if (this.opened) await this.adapter.close();
      } finally {
        // Account isolation cannot depend on a successful adapter shutdown.
        // Forget the old owner's projection even when close rejects, then let
        // that error propagate so callers cannot proceed to another account.
        this.opened = false;
        this.watermark = 0;
        this.generation = null;
        this.bootstrapWatermark = null;
        this.bootstrapGeneration = null;
        this.schemaVersion = LOCAL_DB_SCHEMA_VERSION;
        this.bootstrapRequired = true;
        this.pendingChanges = [];
        this.entityRows = emptyEntityRows();
        this.emit();
      }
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
    const reset = await this.requiresDestructiveCutover();
    if (reset) {
      await this.adapter.exec([{ sql: "PRAGMA foreign_keys = OFF" }]);
      try {
        await this.adapter.transaction(async () => {
          await this.adapter.exec(DROP_ALL_LOCAL_TABLES);
          await this.adapter.exec(PROJECTION_SCHEMA);
          await this.adapter.exec([
            { sql: SYNC_META_TABLE_DDL },
            { sql: SYNC_OPS_TABLE_DDL },
            this.metaStatement(SCHEMA_VERSION_KEY, LOCAL_DB_SCHEMA_VERSION),
            this.metaStatement(WATERMARK_KEY, "0"),
            this.metaStatement(BOOTSTRAP_REQUIRED_KEY, "1"),
          ]);
        });
      } finally {
        await this.adapter.exec([{ sql: "PRAGMA foreign_keys = ON" }]);
      }
    } else {
      await this.adapter.exec(PROJECTION_SCHEMA);
      await this.adapter.exec([
        { sql: SYNC_META_TABLE_DDL },
        { sql: SYNC_OPS_TABLE_DDL },
        this.metaInsertIfMissing(SCHEMA_VERSION_KEY, LOCAL_DB_SCHEMA_VERSION),
        this.metaInsertIfMissing(WATERMARK_KEY, "0"),
        this.metaInsertIfMissing(BOOTSTRAP_REQUIRED_KEY, "1"),
      ]);
    }
    this.opened = true;
  }

  private async requiresDestructiveCutover(): Promise<boolean> {
    const tables = await this.adapter.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const names = new Set(tables.map((row) => row.name));
    if (names.has("local_pending_ops") || names.has("local_sync_meta")) {
      return true;
    }
    const hasProjection = SYNC_TABLES.some((table) => names.has(table));
    const hasSyncMeta = names.has("sync_meta");
    const hasSyncOps = names.has("sync_ops");
    if (!hasSyncMeta && !hasSyncOps) return hasProjection;
    if (!hasSyncMeta || !hasSyncOps) return true;
    if (!(await this.hasCurrentProjectionSchema(names))) return true;
    const metaColumns = await this.adapter.select<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }>("PRAGMA table_info(sync_meta)");
    if (
      metaColumns.length !== 2 ||
      metaColumns[0]?.name !== "key" ||
      metaColumns[0]?.type.toUpperCase() !== "TEXT" ||
      metaColumns[0]?.pk !== 1 ||
      metaColumns[1]?.name !== "value" ||
      metaColumns[1]?.type.toUpperCase() !== "TEXT" ||
      metaColumns[1]?.notnull !== 1
    ) {
      return true;
    }
    const columns = await this.adapter.select<{
      name: string;
      type: string;
      notnull: number;
      pk: number;
    }>("PRAGMA table_info(sync_ops)");
    const expected = ["seq", "entity", "sync_key", "payload_json", "recorded_at"];
    if (
      columns.length !== expected.length ||
      expected.some((name, index) => columns[index]?.name !== name) ||
      columns[0]?.type.toUpperCase() !== "INTEGER" ||
      columns[0]?.pk !== 1 ||
      columns.slice(1).some(
        (column) =>
          column.type.toUpperCase() !== "TEXT" || column.notnull !== 1,
      )
    ) {
      return true;
    }
    const syncOpsSql = await this.adapter.select<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sync_ops' LIMIT 1",
    );
    if (!/seq\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/i.test(syncOpsSql[0]?.sql ?? "")) {
      return true;
    }
    const indexes = await this.adapter.select<{
      name: string;
      unique: number;
    }>("PRAGMA index_list(sync_ops)");
    if (indexes.length !== 1) return true;
    let hasSyncKeyUniqueIndex = false;
    for (const index of indexes) {
      if (index.unique !== 1) continue;
      const indexColumns = await this.adapter.select<{ name: string }>(
        `PRAGMA index_info(${JSON.stringify(index.name)})`,
      );
      if (
        indexColumns.length === 1 &&
        indexColumns[0]?.name === "sync_key"
      ) {
        hasSyncKeyUniqueIndex = true;
        break;
      }
    }
    if (!hasSyncKeyUniqueIndex) return true;
    const pending = await this.adapter.select<{
      entity: string;
      sync_key: string;
      payload_json: string;
    }>("SELECT entity, sync_key, payload_json FROM sync_ops LIMIT 1");
    if (pending[0]) {
      try {
        const stored = StoredEntityStateSchema.parse(
          JSON.parse(pending[0].payload_json),
        );
        if (
          stored.change.entity !== pending[0].entity ||
          entitySyncKeyOfChange(stored.change) !== pending[0].sync_key
        ) {
          return true;
        }
      } catch {
        return true;
      }
    }
    const meta = await this.adapter.select<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      [SCHEMA_VERSION_KEY],
    );
    return !!meta[0] && meta[0].value !== LOCAL_DB_SCHEMA_VERSION;
  }

  private async hasCurrentProjectionSchema(
    tableNames: ReadonlySet<string>,
  ): Promise<boolean> {
    for (const entity of SYNC_ENTITY_NAMES) {
      if (!tableNames.has(entity)) return false;
      const columns = await this.adapter.select<{
        name: string;
        pk: number;
      }>(`PRAGMA table_info(${quoteSqlIdentifier(entity)})`);
      const expectedColumns = SYNC_ENTITY_COLUMNS[entity].map(
        ({ column }) => column,
      );
      if (
        columns.length !== expectedColumns.length ||
        expectedColumns.some((name, index) => columns[index]?.name !== name)
      ) {
        return false;
      }
      const primaryKeyColumns = (SYNC_PRIMARY_KEYS[entity] as readonly string[])
        .map((property) => entityColumnForProperty(entity, property));
      if (
        columns.some((column) => {
          const keyIndex = primaryKeyColumns.indexOf(column.name);
          return column.pk !== (keyIndex < 0 ? 0 : keyIndex + 1);
        })
      ) {
        return false;
      }
    }
    return true;
  }

  private metaStatement(key: string, value: string): LocalSqlStatement {
    return {
      sql: `INSERT INTO sync_meta (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      params: [key, value],
    };
  }

  private metaInsertIfMissing(key: string, value: string): LocalSqlStatement {
    return {
      sql: "INSERT OR IGNORE INTO sync_meta (key, value) VALUES (?, ?)",
      params: [key, value],
    };
  }

  private async loadMeta(): Promise<void> {
    const rows = await this.adapter.select<{ key: string; value: string }>(
      "SELECT key, value FROM sync_meta",
    );
    const meta = new Map(rows.map((row) => [row.key, row.value]));
    const watermark = Number.parseInt(meta.get(WATERMARK_KEY) ?? "0", 10);
    this.watermark =
      Number.isSafeInteger(watermark) && watermark > 0 ? watermark : 0;
    const generation = SyncGenerationSchema.safeParse(meta.get(GENERATION_KEY));
    this.generation = generation.success ? generation.data : null;
    this.schemaVersion = meta.get(SCHEMA_VERSION_KEY) ?? LOCAL_DB_SCHEMA_VERSION;
    this.bootstrapRequired = meta.get(BOOTSTRAP_REQUIRED_KEY) !== "0";
    const bootstrapWatermark = Number.parseInt(
      meta.get(BOOTSTRAP_WATERMARK_KEY) ?? "",
      10,
    );
    this.bootstrapWatermark =
      this.bootstrapRequired &&
      Number.isSafeInteger(bootstrapWatermark) &&
      bootstrapWatermark >= 0
        ? bootstrapWatermark
        : null;
    const bootstrapGeneration = SyncGenerationSchema.safeParse(
      meta.get(BOOTSTRAP_GENERATION_KEY),
    );
    this.bootstrapGeneration =
      this.bootstrapWatermark !== null && bootstrapGeneration.success
        ? bootstrapGeneration.data
        : null;
  }

  private async loadPendingChanges(): Promise<void> {
    const rows = await this.adapter.select<RawPendingRow>(
      `SELECT seq, entity, sync_key, payload_json, recorded_at
       FROM sync_ops ORDER BY seq ASC`,
    );
    this.pendingChanges = rows.map(pendingEntityChangeFromRow);
  }

  private async selectPendingRowsByKey(
    syncKeys: readonly string[],
  ): Promise<Map<string, RawPendingRow>> {
    const rows = new Map<string, RawPendingRow>();
    // Chunk to stay under conservative SQLite bound-parameter limits.
    for (let offset = 0; offset < syncKeys.length; offset += 500) {
      const chunk = syncKeys.slice(offset, offset + 500);
      const selected = await this.adapter.select<RawPendingRow>(
        `SELECT seq, entity, sync_key, payload_json, recorded_at
         FROM sync_ops WHERE sync_key IN (${chunk.map(() => "?").join(", ")})`,
        chunk,
      );
      for (const row of selected) rows.set(row.sync_key, row);
    }
    return rows;
  }

  // Merges freshly committed rows into the in-memory queue without re-reading
  // and re-parsing the whole outbox. Upserted keys always move to the newest
  // seq, so dropping stale entries and appending in seq order keeps the queue
  // sorted.
  private async reloadPendingChangesFor(
    syncKeys: readonly string[],
  ): Promise<void> {
    if (syncKeys.length === 0) return;
    const rows = await this.selectPendingRowsByKey(syncKeys);
    const keySet = new Set(syncKeys);
    const retained = this.pendingChanges.filter(
      (row) => !keySet.has(row.syncKey),
    );
    const loaded = [...rows.values()]
      .map(pendingEntityChangeFromRow)
      .sort((left, right) => left.seq - right.seq);
    this.pendingChanges = [...retained, ...loaded];
  }

  private async refreshEntityRows(
    entities: readonly SyncEntityName[] = SYNC_TABLES,
  ): Promise<void> {
    const next = { ...this.entityRows } as EntityRowCache;
    for (const entity of entities) {
      const selected = await this.adapter.select<Record<string, unknown>>(
        `SELECT ${CANONICAL_SELECT_LISTS[entity]} FROM ${quoteSqlIdentifier(entity)}`,
      );
      const loaded = new Map<string, AnySyncEntityRow>();
      for (const raw of selected) {
        const row = parseCanonicalRow(entity, raw);
        loaded.set(syncKeyForRow(entity, row), row as AnySyncEntityRow);
      }
      next[entity] = loaded;
    }
    this.entityRows = next;
  }

  private applyEntityChangesToCache(
    changes: readonly CanonicalEntityChange[],
  ): void {
    for (const change of changes) {
      const syncKey = entitySyncKeyOfChange(change);
      const cache = rowsFor(this.entityRows, change.entity);
      if (change.op === "delete") {
        cache.delete(syncKey);
      } else {
        cache.set(syncKey, { ...change.row } as never);
      }
    }
  }

  private async hasPendingRows(): Promise<boolean> {
    const rows = await this.adapter.select<{ present: number }>(
      "SELECT 1 AS present FROM sync_ops LIMIT 1",
    );
    return rows.length > 0;
  }

  private async readWatermark(): Promise<number> {
    const rows = await this.adapter.select<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      [WATERMARK_KEY],
    );
    const value = Number.parseInt(rows[0]?.value ?? "0", 10);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  private async readGeneration(key: string): Promise<SyncGeneration | null> {
    const rows = await this.adapter.select<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      [key],
    );
    const parsed = SyncGenerationSchema.safeParse(rows[0]?.value);
    return parsed.success ? parsed.data : null;
  }

  private async readBootstrapWatermark(): Promise<number | null> {
    const rows = await this.adapter.select<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      [BOOTSTRAP_WATERMARK_KEY],
    );
    if (!rows[0]) return null;
    const value = Number.parseInt(rows[0].value, 10);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  private async readBootstrapRequired(): Promise<boolean> {
    const rows = await this.adapter.select<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ? LIMIT 1",
      [BOOTSTRAP_REQUIRED_KEY],
    );
    return rows[0]?.value !== "0";
  }

  private emit(): void {
    this.revision += 1;
    this.listTasksCache = null;
    this.listProjectsCache = null;
    this.listSectionsCache = null;
    this.listLabelsCache = null;
    for (const listener of this.listeners) listener();
  }
}

export function createSqliteLocalDb(params: {
  adapter: LocalSqliteAdapter;
}): LocalDb {
  return new SqliteLocalDb(params.adapter);
}

export const createLocalDb = createSqliteLocalDb;
