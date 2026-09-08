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
  SYNC_PRIMARY_KEYS,
} from "./entity-schema.ts";
export type { SyncEntityName } from "./entity-schema.ts";

const EntityKeyPartSchema = z.string().min(1).max(255);

export const SyncGenerationSchema = z
  .string()
  .regex(
    /^[0-9a-f]{32}$/,
    "Sync generation must be 32 lowercase hex characters",
  );
export type SyncGeneration = z.infer<typeof SyncGenerationSchema>;

export type ProjectSyncRow = SyncEntityRow<"projects">;
export type SectionSyncRow = SyncEntityRow<"sections">;
export type TaskSyncRow = SyncEntityRow<"tasks">;
export type LabelSyncRow = SyncEntityRow<"labels">;
export type TaskLabelSyncRow = SyncEntityRow<"task_labels">;
export type CommentSyncRow = SyncEntityRow<"comments">;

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
  .strictObject({
    entity: SyncEntityNameSchema,
    key: z.array(EntityKeyPartSchema).min(1).max(2),
  })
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
  .strictObject({
    op: z.literal("put"),
    entity: SyncEntityNameSchema,
    row: z.unknown(),
  })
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
  .strictObject({
    op: z.literal("delete"),
    entity: SyncEntityNameSchema,
    key: z.array(EntityKeyPartSchema).min(1).max(2),
  })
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

export const CanonicalEntityChangeSchema = z.union([
  EntityPutSchema,
  EntityDeleteSchema,
]);

export const SYNC_KEY_SEPARATOR = "/";

export function encodeEntitySyncKey(ref: {
  entity: SyncEntityName;
  key: readonly string[];
}): string {
  const expected = SYNC_PRIMARY_KEYS[ref.entity] as
    readonly string[] | undefined;
  if (!expected)
    throw new Error(`Unknown sync entity ${String(ref.entity)}`);
  if (ref.key.length !== expected.length) {
    throw new Error(
      `${ref.entity} requires ${expected.length} key part(s)`,
    );
  }
  for (const [index, part] of ref.key.entries()) {
    if (
      typeof part !== "string" ||
      part.length === 0 ||
      part.length > 255
    ) {
      throw new Error(
        `${ref.entity} sync key parts must be 1-255 character strings`,
      );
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
      throw new Error(
        `${change.entity}.${property} is not a valid sync key`,
      );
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
  if (prefixEnd < 0)
    throw new Error("sync key is missing its entity prefix");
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

export const SYNC_UPGRADE_REQUIRED_ERROR = "upgrade_required";
export const SYNC_UPGRADE_REQUIRED_STATUS = 426;
