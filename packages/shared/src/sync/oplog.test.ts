import assert from "node:assert/strict";
import test from "node:test";
import {
  CanonicalEntityChangeSchema,
  SYNC_ENTITY_ROW_SCHEMAS,
  decodeEntitySyncKey,
  encodeEntitySyncKey,
  entitySyncKeyOfChange,
  type ProjectSyncRow,
  type SyncEntityRef,
} from "./oplog.ts";

const PROJECT_ID = "20000000-0000-4000-8000-000000000002";
const TASK_ID = "30000000-0000-4000-8000-000000000003";
const NOW = "2026-07-13T00:00:00.000Z";

function projectRow(
  overrides: Partial<ProjectSyncRow> = {},
): ProjectSyncRow {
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
  // Older persisted rows may omit newly added nullable columns.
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
});

test("soft deletion is a put and no third entity operation exists", () => {
  const softDelete = {
    op: "put",
    entity: "projects",
    row: projectRow({ status: "delete", deletedAt: NOW }),
  } as const;
  assert.deepEqual(
    CanonicalEntityChangeSchema.parse(softDelete),
    softDelete,
  );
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
  // Business entity references include the model name to avoid collisions.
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
