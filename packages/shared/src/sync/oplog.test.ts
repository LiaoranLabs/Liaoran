import assert from "node:assert/strict";
import test from "node:test";
import {
  CanonicalEntityChangeSchema,
  EntityPullDiffResponseSchema,
  EntityPushRequestSchema,
  EntityPushResponseSchema,
  StoredEntityStateSchema,
  SYNC_ENTITY_ROW_SCHEMAS,
  SYNC_META_TABLE_DDL,
  SYNC_OPS_TABLE_DDL,
  decodeEntitySyncKey,
  encodeEntitySyncKey,
  entitySyncKeyOfChange,
  type ProjectSyncRow,
  type SyncEntityRef,
} from "./oplog.ts";

const PROJECT_ID = "20000000-0000-4000-8000-000000000002";
const TASK_ID = "30000000-0000-4000-8000-000000000003";
const NOW = "2026-07-13T00:00:00.000Z";
const GENERATION = "0123456789abcdef0123456789abcdef";

function projectRow(overrides: Partial<ProjectSyncRow> = {}): ProjectSyncRow {
  return {
    id: PROJECT_ID,
    name: "Project",
    description: null,
    backgroundUrl: null,
    pmAgentId: null,
    archivedAt: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

test("strict relational row schemas preserve the complete canonical row", () => {
  const row = projectRow({ isFocused: 1, orderNum: 12 });
  assert.deepEqual(SYNC_ENTITY_ROW_SCHEMAS.projects.parse(row), row);
  assert.equal(
    SYNC_ENTITY_ROW_SCHEMAS.projects.safeParse({ ...row, role: "admin" })
      .success,
    false,
  );
  assert.equal(
    SYNC_ENTITY_ROW_SCHEMAS.projects.safeParse({ ...row, isFocused: true })
      .success,
    false,
  );
  // NOT NULL columns must be present — their absence is corruption, not
  // schema evolution.
  const { name: _name, ...missingRequired } = row;
  assert.equal(
    SYNC_ENTITY_ROW_SCHEMAS.projects.safeParse(missingRequired).success,
    false,
  );
});

test("rows persisted before an additive migration read absent nullable columns as null", () => {
  // Regression: sync_ops rows serialized before the trigger_spec
  // migration have no `trigger` key at all; pulls must not reject them.
  const row = projectRow();
  const { description: _description, ...preMigration } = row;
  assert.deepEqual(
    SYNC_ENTITY_ROW_SCHEMAS.projects.parse(preMigration),
    row,
  );
});

test("canonical changes correlate entity names, rows, and delete keys", () => {
  const put = {
    op: "put",
    entity: "projects",
    row: projectRow(),
  } as const;
  assert.deepEqual(CanonicalEntityChangeSchema.parse(put), put);
  assert.equal(
    CanonicalEntityChangeSchema.safeParse({
      op: "put",
      entity: "labels",
      row: projectRow(),
    }).success,
    false,
  );
  assert.equal(
    CanonicalEntityChangeSchema.safeParse({
      op: "delete",
      entity: "task_labels",
      key: [TASK_ID],
    }).success,
    false,
  );
  assert.deepEqual(
    StoredEntityStateSchema.parse({ kind: "entity_state", change: put }),
    { kind: "entity_state", change: put },
  );
});

test("soft deletion is a put and no third entity operation exists", () => {
  const softDelete = {
    op: "put",
    entity: "projects",
    row: projectRow({ status: "delete", deletedAt: NOW }),
  } as const;
  assert.deepEqual(CanonicalEntityChangeSchema.parse(softDelete), softDelete);
  assert.equal(
    CanonicalEntityChangeSchema.safeParse({
      op: "soft_delete",
      entity: "projects",
      key: [PROJECT_ID],
    }).success,
    false,
  );
  assert.equal(
    CanonicalEntityChangeSchema.safeParse({
      op: "update",
      entity: "projects",
      row: projectRow(),
    }).success,
    false,
  );
});

test("entity sync keys are entity-prefixed paths and collision-safe", () => {
  // `${entity}/${...keyParts}`: globally unique on its own; the sync_ops
  // entity column is a denormalized copy for per-entity listing only.
  const change = {
    op: "put",
    entity: "projects",
    row: projectRow(),
  } as const;
  assert.equal(entitySyncKeyOfChange(change), `projects/${PROJECT_ID}`);

  // The separator may appear only in the last (unrestricted, user-provided)
  // key part, so splitting from the left with the entity's known arity stays
  // unambiguous.
  const link: SyncEntityRef = {
    entity: "task_labels",
    key: [TASK_ID, "a/b"],
  };
  const linkKey = encodeEntitySyncKey(link);
  assert.equal(linkKey, `task_labels/${TASK_ID}/a/b`);
  assert.deepEqual(decodeEntitySyncKey(linkKey), link);
  assert.deepEqual(decodeEntitySyncKey("labels/a/b"), {
    entity: "labels",
    key: ["a/b"],
  });

  // A separator in a non-final part would make the joined form ambiguous, so
  // encoding rejects it outright.
  assert.throws(
    () => encodeEntitySyncKey({ entity: "task_labels", key: ["a/b", "c"] }),
    /must not contain/,
  );
});

test("Push accepts only direct entity changes", () => {
  const request = {
    schemaVersion: "6",
    changes: [
      {
        op: "put",
        entity: "projects",
        row: projectRow(),
      },
    ],
  } as const;
  assert.deepEqual(EntityPushRequestSchema.parse(request), request);
  assert.equal(
    EntityPushRequestSchema.safeParse({
      ...request,
      protocolVersion: 2,
    }).success,
    false,
  );
  assert.equal(
    EntityPushRequestSchema.safeParse({
      schemaVersion: "6",
      mutations: [
        {
          name: "project.create",
          args: { id: PROJECT_ID, name: "Project" },
        },
      ],
    }).success,
    false,
  );
  assert.equal(
    EntityPushRequestSchema.safeParse({
      schemaVersion: "6",
      changes: [
        request.changes[0],
        { op: "delete", entity: "projects", key: [PROJECT_ID] },
      ],
    }).success,
    false,
  );
});

test("Push acknowledgement has no mutation outcomes or opIds", () => {
  assert.deepEqual(EntityPushResponseSchema.parse({ head: 42 }), { head: 42 });
  assert.equal(
    EntityPushResponseSchema.safeParse({
      head: 42,
      outcomes: [{ opId: PROJECT_ID, status: "applied" }],
    }).success,
    false,
  );
});

test("Pull accepts sequence gaps and exposes an explicit page boundary", () => {
  const response = {
    mode: "diff",
    generation: GENERATION,
    head: 12,
    nextSince: 12,
    changes: [
      {
        seq: 12,
        change: {
          op: "delete",
          entity: "projects",
          key: [PROJECT_ID],
        },
      },
    ],
  } as const;
  assert.deepEqual(EntityPullDiffResponseSchema.parse(response), response);
  assert.equal(
    EntityPullDiffResponseSchema.safeParse({
      ...response,
      nextSince: 13,
    }).success,
    false,
  );
  assert.equal(
    EntityPullDiffResponseSchema.safeParse({
      ...response,
      generation: undefined,
    }).success,
    false,
  );
  assert.equal(
    EntityPullDiffResponseSchema.safeParse({
      ...response,
      generation: GENERATION.toUpperCase(),
    }).success,
    false,
  );
});

test("an empty Pull page is the baseline confirmation envelope", () => {
  const response = {
    mode: "diff",
    generation: GENERATION,
    head: 42,
    nextSince: 42,
    changes: [],
  } as const;
  assert.deepEqual(EntityPullDiffResponseSchema.parse(response), response);
  assert.equal(
    EntityPullDiffResponseSchema.safeParse({
      mode: "snapshot",
      schemaVersion: "6",
      head: 42,
      rows: {},
    }).success,
    false,
  );
});

test("shared storage DDL has only the required sync access paths", () => {
  assert.match(SYNC_META_TABLE_DDL, /key TEXT PRIMARY KEY/);
  assert.match(SYNC_OPS_TABLE_DDL, /seq INTEGER PRIMARY KEY AUTOINCREMENT/);
  assert.match(SYNC_OPS_TABLE_DDL, /entity TEXT NOT NULL/);
  assert.match(SYNC_OPS_TABLE_DDL, /sync_key TEXT NOT NULL UNIQUE/);
  assert.match(SYNC_OPS_TABLE_DDL, /recorded_at TEXT NOT NULL/);
  assert.doesNotMatch(SYNC_OPS_TABLE_DDL, /CREATE INDEX/i);
});
