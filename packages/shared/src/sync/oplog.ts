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

// A server generation identifies one lifetime of the sync_ops sequence. It is
// intentionally independent of schemaVersion: restoring/resetting sync_ops is
// a data-lineage change, not a protocol upgrade.
export const SyncGenerationSchema = z
  .string()
  .regex(
    /^[0-9a-f]{32}$/,
    "Sync generation must be 32 lowercase hex characters",
  );
export type SyncGeneration = z.infer<typeof SyncGenerationSchema>;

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
      new Set(request.changes.map(entitySyncKeyOfChange)).size ===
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
    generation: SyncGenerationSchema,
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
      const key = entitySyncKeyOfChange(item.change);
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
    generation: SyncGenerationSchema,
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

// Sync keys are `${entity}/${...keyParts}` joined with this separator. The
// entity prefix keeps the key globally unique on its own (entity names are
// fixed identifiers without "/"), and every key part except the last must not
// contain the separator, so composite keys split unambiguously from the left
// while the unrestricted user-provided part (a label name) stays last. The
// sync_ops `entity` column is a denormalized copy for per-entity listing,
// not part of the row identity.
export const SYNC_KEY_SEPARATOR = "/";

// Key encoding runs on every hot sync path (push prefixing, pull application,
// server publication), so it validates ref shape directly instead of paying a
// full Zod row validation. Boundary schemas remain the structural gate.
export function encodeEntitySyncKey(ref: {
  entity: SyncEntityName;
  key: readonly string[];
}): string {
  const expected = SYNC_PRIMARY_KEYS[ref.entity] as readonly string[] | undefined;
  if (!expected) throw new Error(`Unknown sync entity ${String(ref.entity)}`);
  if (ref.key.length !== expected.length) {
    throw new Error(`${ref.entity} requires ${expected.length} key part(s)`);
  }
  for (const [index, part] of ref.key.entries()) {
    if (typeof part !== "string" || part.length === 0 || part.length > 255) {
      throw new Error(`${ref.entity} sync key parts must be 1-255 character strings`);
    }
    if (index < ref.key.length - 1 && part.includes(SYNC_KEY_SEPARATOR)) {
      throw new Error(
        `${ref.entity} sync key part ${index} must not contain "${SYNC_KEY_SEPARATOR}"`,
      );
    }
  }
  return [ref.entity, ...ref.key].join(SYNC_KEY_SEPARATOR);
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

export function entitySyncKeyOfChange(
  change: CanonicalEntityChange,
): string {
  return encodeEntitySyncKey(entityRefFromCanonicalChange(change));
}

export function decodeEntitySyncKey(syncKey: string): SyncEntityRef {
  const prefixEnd = syncKey.indexOf(SYNC_KEY_SEPARATOR);
  if (prefixEnd < 0) throw new Error("sync key is missing its entity prefix");
  const entity = SyncEntityNameSchema.parse(syncKey.slice(0, prefixEnd));
  const arity = SYNC_PRIMARY_KEYS[entity].length;
  const key: string[] = [];
  let rest = syncKey.slice(prefixEnd + SYNC_KEY_SEPARATOR.length);
  for (let index = 0; index < arity - 1; index += 1) {
    const separator = rest.indexOf(SYNC_KEY_SEPARATOR);
    if (separator < 0) {
      throw new Error(`${entity} sync key has too few parts`);
    }
    key.push(rest.slice(0, separator));
    rest = rest.slice(separator + SYNC_KEY_SEPARATOR.length);
  }
  key.push(rest);
  return SyncEntityRefSchema.parse({ entity, key });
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
  "  entity TEXT NOT NULL,",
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
