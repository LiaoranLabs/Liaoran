import { z } from "zod";
import {
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_PRIMARY_KEYS,
  type SyncEntityName,
  type SyncEntityRow,
} from "./entity-schema.ts";

export {
  SYNC_ENTITY_COLUMNS,
  SYNC_ENTITY_NAMES,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_ENTITY_TABLES,
  SYNC_PRIMARY_KEYS,
} from "./entity-schema.ts";
export type { SyncEntityName } from "./entity-schema.ts";

const EntityKeyPartSchema = z.string().min(1).max(255);

// Synchronized row types come directly from the canonical Drizzle schema.
// The sync protocol never restates relational columns or soft-delete rules.
export type ProjectSyncRow = SyncEntityRow<"projects">;
export type SectionSyncRow = SyncEntityRow<"sections">;
export type TaskSyncRow = SyncEntityRow<"tasks">;
export type LabelSyncRow = SyncEntityRow<"labels">;
export type TaskLabelSyncRow = SyncEntityRow<"task_labels">;
export type CommentSyncRow = SyncEntityRow<"comments">;
export type NotificationSyncRow = SyncEntityRow<"notifications">;

export const SyncEntityNameSchema = z.enum(SYNC_ENTITY_NAMES);
type SyncKeyValues<T extends readonly string[]> = {
  [K in keyof T]: string;
};
export type SyncEntityTypes = {
  [E in SyncEntityName]: {
    key: SyncKeyValues<(typeof SYNC_PRIMARY_KEYS)[E]>;
    row: SyncEntityRow<E>;
  };
};

export type SyncEntityRef = {
  [E in SyncEntityName]: { entity: E; key: SyncEntityTypes[E]["key"] };
}[SyncEntityName];

export const SyncEntityRefSchema = z
  .object({
    entity: SyncEntityNameSchema,
    key: z.array(EntityKeyPartSchema).min(1).max(2),
  })
  .strict()
  .superRefine((entityRef, context) => {
    const expected = SYNC_PRIMARY_KEYS[entityRef.entity].length;
    if (entityRef.key.length !== expected) {
      context.addIssue({
        code: "custom",
        path: ["key"],
        message: `${entityRef.entity} requires ${expected} key part(s)`,
      });
    }
  }) as unknown as z.ZodType<SyncEntityRef>;

export type EntityPut = {
  [E in SyncEntityName]: {
    op: "put";
    entity: E;
    row: SyncEntityTypes[E]["row"];
  };
}[SyncEntityName];
export type EntityDelete = {
  [E in SyncEntityName]: {
    op: "delete";
    entity: E;
    key: SyncEntityTypes[E]["key"];
  };
}[SyncEntityName];
export type CanonicalEntityChange = EntityPut | EntityDelete;

export const EntityPutSchema = z
  .object({
    op: z.literal("put"),
    entity: SyncEntityNameSchema,
    row: z.unknown(),
  })
  .strict()
  .transform((put, context): EntityPut => {
    const result = SYNC_ENTITY_ROW_SCHEMAS[put.entity].safeParse(put.row);
    if (!result.success) {
      for (const issue of result.error.issues) {
        context.addIssue({
          code: "custom",
          path: ["row", ...issue.path],
          message: issue.message,
        });
      }
      return z.NEVER;
    }
    return { op: "put", entity: put.entity, row: result.data } as EntityPut;
  });

export const EntityDeleteSchema = z
  .object({
    op: z.literal("delete"),
    entity: SyncEntityNameSchema,
    key: z.array(EntityKeyPartSchema).min(1).max(2),
  })
  .strict()
  .superRefine((deleted, context) => {
    const result = SyncEntityRefSchema.safeParse({
      entity: deleted.entity,
      key: deleted.key,
    });
    if (!result.success) {
      context.addIssue({
        code: "custom",
        path: ["key"],
        message: result.error.issues[0]?.message ?? "Invalid entity key",
      });
    }
  })
  .transform((deleted): EntityDelete => deleted as EntityDelete);

// There are exactly two downstream entity facts. Soft deletion is a Put
// because the relational row still exists with its deletedAt/archivedAt state.
export const CanonicalEntityChangeSchema = z.union([
  EntityPutSchema,
  EntityDeleteSchema,
]);

export const SequencedEntityChangeSchema = z
  .object({
    seq: z.number().int().positive(),
    change: CanonicalEntityChangeSchema,
  })
  .strict();
export type SequencedEntityChange = z.infer<
  typeof SequencedEntityChangeSchema
>;

export const StoredEntityStateSchema = z
  .object({ kind: z.literal("entity_state"), change: CanonicalEntityChangeSchema })
  .strict();
export type StoredEntityState = z.infer<typeof StoredEntityStateSchema>;

export const EntityPushRequestSchema = z
  .object({
    schemaVersion: z.string().min(1).max(64),
    changes: z.array(CanonicalEntityChangeSchema).min(1).max(10_000),
  })
  .strict()
  .refine(
    (request) =>
      new Set(request.changes.map(encodeCanonicalEntityChangeSyncKey)).size ===
      request.changes.length,
    "Push changes must have unique entity keys",
  );
export type EntityPushRequest = z.infer<typeof EntityPushRequestSchema>;
export const EntityPushResponseSchema = z
  .object({ head: z.number().int().nonnegative() })
  .strict();
export type EntityPushResponse = z.infer<typeof EntityPushResponseSchema>;

export const SyncUpgradeRequiredSchema = z
  .object({
    mode: z.literal("upgrade_required"),
    requiredSchemaVersion: z.string().min(1).max(64),
  })
  .strict();
export type SyncUpgradeRequired = z.infer<typeof SyncUpgradeRequiredSchema>;
export const EntityPushResultSchema = z.union([
  EntityPushResponseSchema,
  SyncUpgradeRequiredSchema,
]);
export type EntityPushResult = z.infer<typeof EntityPushResultSchema>;

export const EntityPullDiffResponseSchema = z
  .object({
    mode: z.literal("diff"),
    head: z.number().int().nonnegative(),
    nextSince: z.number().int().nonnegative(),
    changes: z.array(SequencedEntityChangeSchema),
  })
  .strict()
  .superRefine((response, context) => {
    if (response.nextSince > response.head) {
      context.addIssue({
        code: "custom",
        path: ["nextSince"],
        message: "nextSince exceeds head",
      });
    }
    let previousSeq = 0;
    const entityKeys = new Set<string>();
    for (const [index, item] of response.changes.entries()) {
      if (item.seq <= previousSeq || item.seq > response.head) {
        context.addIssue({
          code: "custom",
          path: ["changes", index, "seq"],
          message: "Change sequences must be strictly increasing and at most head",
        });
      }
      previousSeq = item.seq;
      const key = encodeCanonicalEntityChangeSyncKey(item.change);
      if (entityKeys.has(key)) {
        context.addIssue({
          code: "custom",
          path: ["changes", index],
          message: "Pull pages cannot contain duplicate entity keys",
        });
      }
      entityKeys.add(key);
    }
    const expectedNextSince =
      response.changes.at(-1)?.seq ?? response.head;
    if (response.nextSince !== expectedNextSince) {
      context.addIssue({
        code: "custom",
        path: ["nextSince"],
        message: "nextSince must equal the final change seq or head",
      });
    }
  });
export type EntityPullDiffResponse = z.infer<
  typeof EntityPullDiffResponseSchema
>;
export const EntityPullBootstrapRequiredResponseSchema = z
  .object({
    mode: z.literal("bootstrap_required"),
    head: z.number().int().nonnegative(),
  })
  .strict();
export type EntityPullBootstrapRequiredResponse = z.infer<
  typeof EntityPullBootstrapRequiredResponseSchema
>;
export const EntityPullResponseSchema = z.discriminatedUnion("mode", [
  EntityPullDiffResponseSchema,
  EntityPullBootstrapRequiredResponseSchema,
]);
export type EntityPullResponse = z.infer<typeof EntityPullResponseSchema>;
export const EntityPullResultSchema = z.union([
  EntityPullResponseSchema,
  SyncUpgradeRequiredSchema,
]);
export type EntityPullResult = z.infer<typeof EntityPullResultSchema>;

export type EntityBootstrapRows = {
  [E in SyncEntityName]: SyncEntityTypes[E]["row"][];
};
const EntityBootstrapRowsShape = Object.fromEntries(
  SYNC_ENTITY_NAMES.map((entity) => [
    entity,
    z.array(SYNC_ENTITY_ROW_SCHEMAS[entity]),
  ]),
) as {
  [E in SyncEntityName]: z.ZodArray<(typeof SYNC_ENTITY_ROW_SCHEMAS)[E]>;
};
export const EntityBootstrapRowsSchema = z
  .object(EntityBootstrapRowsShape)
  .strict() as z.ZodType<EntityBootstrapRows>;
export const EntityBootstrapResponseSchema = z
  .object({
    mode: z.literal("snapshot"),
    schemaVersion: z.string().min(1).max(64),
    head: z.number().int().nonnegative(),
    rows: EntityBootstrapRowsSchema,
  })
  .strict();
export type EntityBootstrapResponse = z.infer<
  typeof EntityBootstrapResponseSchema
>;
export const EntityBootstrapResultSchema = z.union([
  EntityBootstrapResponseSchema,
  SyncUpgradeRequiredSchema,
]);
export type EntityBootstrapResult = z.infer<
  typeof EntityBootstrapResultSchema
>;

// Key encoding runs on every hot sync path (push prefixing, pull application,
// server publication), so it validates ref shape directly instead of paying a
// full Zod row validation. Boundary schemas remain the structural gate.
export function encodeEntityRefSyncKey(ref: {
  entity: SyncEntityName;
  key: readonly string[];
}): string {
  const expected = SYNC_PRIMARY_KEYS[ref.entity] as readonly string[] | undefined;
  if (!expected) throw new Error(`Unknown sync entity ${String(ref.entity)}`);
  if (ref.key.length !== expected.length) {
    throw new Error(`${ref.entity} requires ${expected.length} key part(s)`);
  }
  for (const part of ref.key) {
    if (typeof part !== "string" || part.length === 0 || part.length > 255) {
      throw new Error(`${ref.entity} sync key parts must be 1-255 character strings`);
    }
  }
  return JSON.stringify(["entity", ref.entity, ...ref.key]);
}

export function entityRefFromCanonicalChange(
  change: CanonicalEntityChange,
): SyncEntityRef {
  if (change.op === "delete") {
    return { entity: change.entity, key: [...change.key] } as SyncEntityRef;
  }
  const row = change.row as Record<string, unknown>;
  const key = SYNC_PRIMARY_KEYS[change.entity].map((property) => {
    const value = row[property];
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${change.entity}.${property} is not a valid sync key`);
    }
    return value;
  });
  return { entity: change.entity, key } as SyncEntityRef;
}

export function encodeCanonicalEntityChangeSyncKey(
  change: CanonicalEntityChange,
): string {
  return encodeEntityRefSyncKey(entityRefFromCanonicalChange(change));
}

export function decodeEntitySyncKey(syncKey: string): SyncEntityRef {
  const parsed = z
    .tuple([
      z.literal("entity"),
      SyncEntityNameSchema,
      EntityKeyPartSchema,
    ])
    .rest(EntityKeyPartSchema)
    .parse(JSON.parse(syncKey));
  return SyncEntityRefSchema.parse({
    entity: parsed[1],
    key: parsed.slice(2),
  });
}

export const SYNC_META_TABLE_DDL = [
  "CREATE TABLE IF NOT EXISTS sync_meta (",
  "  key TEXT PRIMARY KEY,",
  "  value TEXT NOT NULL",
  ");",
].join("\n");
export const SYNC_OPS_TABLE_DDL = [
  "CREATE TABLE IF NOT EXISTS sync_ops (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  sync_key TEXT NOT NULL UNIQUE,",
  "  payload_json TEXT NOT NULL,",
  "  recorded_at TEXT NOT NULL",
  ");",
].join("\n");
export const SYNC_STORAGE_DDL = [
  SYNC_META_TABLE_DDL,
  SYNC_OPS_TABLE_DDL,
].join("\n");

export const SYNC_UPGRADE_REQUIRED_ERROR = "upgrade_required";
export const SYNC_UPGRADE_REQUIRED_STATUS = 426;
