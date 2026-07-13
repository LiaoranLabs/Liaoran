import { env, runInDurableObject } from "cloudflare:test";
import {
  EntityBootstrapResponseSchema,
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
  type CanonicalEntityChange,
  type LabelSyncRow,
  type ProjectSyncRow,
  type TaskLabelSyncRow,
  type TaskSyncRow,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import type { EntitySqlOperation } from "../src/sync/user-data";

const NOW = "2026-07-13T00:00:00.000Z";

function projectRow(
  id: string,
  overrides: Partial<ProjectSyncRow> = {},
): ProjectSyncRow {
  return {
    id,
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

function taskRow(
  id: string,
  overrides: Partial<TaskSyncRow> = {},
): TaskSyncRow {
  return {
    id,
    title: "Task",
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    timeEstimate: null,
    isFocusedToday: null,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId: null,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function labelRow(name: string): LabelSyncRow {
  return {
    name,
    kind: "label",
    color: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function taskLabelRow(taskId: string, labelName: string): TaskLabelSyncRow {
  return { taskId, labelName };
}

function userDataFixture() {
  const userId = crypto.randomUUID();
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  const fetch = (path: string, init: RequestInit = {}) =>
    stub.fetch(
      new Request(`http://user-data${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          "x-liaoran-user-id": userId,
          ...init.headers,
        },
      }),
    );
  const push = (changes: readonly CanonicalEntityChange[] | unknown[]) =>
    fetch("/sync/push", {
      method: "POST",
      body: JSON.stringify({
        schemaVersion: LOCAL_DB_SCHEMA_VERSION,
        changes,
      }),
    });
  const entityBatch = (operations: readonly EntitySqlOperation[]) =>
    stub.entityBatch(operations);
  return { entityBatch, fetch, push, stub, userId };
}

describe("latest-state entity sync", () => {
  it("globally replaces one entity state and Pull returns only the latest fact", async () => {
    const { fetch, push, stub } = userDataFixture();
    const projectId = crypto.randomUUID();

    const created = await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { name: "Initial" }),
      },
    ]);
    expect(created.status).toBe(200);
    expect(EntityPushResponseSchema.parse(await created.json()).head).toBeGreaterThan(0);

    const firstPull = await fetch(
      `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
    );
    const firstBody = EntityPullResponseSchema.parse(await firstPull.json());
    expect(firstBody.mode).toBe("diff");
    if (firstBody.mode !== "diff") throw new Error("expected diff");
    expect(firstBody.changes).toHaveLength(1);
    expect(firstBody.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Initial" },
    });

    const patched = await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, {
          name: "Initial",
          description: "Canonical",
          updatedAt: "2026-07-13T00:01:00.000Z",
        }),
      },
    ]);
    expect(patched.status).toBe(200);

    const secondPull = await fetch(
      `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
    );
    const secondBody = EntityPullResponseSchema.parse(await secondPull.json());
    expect(secondBody.mode).toBe("diff");
    if (secondBody.mode !== "diff") throw new Error("expected diff");
    expect(secondBody.changes).toHaveLength(1);
    expect(secondBody.changes[0]?.seq).toBeGreaterThan(firstBody.head);
    expect(secondBody.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: {
        id: projectId,
        name: "Initial",
        description: "Canonical",
      },
    });

    const query = stub as unknown as {
      query(sql: string, params?: unknown[]): Promise<{ rows: unknown[][] }>;
    };
    const count = await query.query(
      "SELECT COUNT(*) AS count FROM sync_ops WHERE sync_key = ?",
      [JSON.stringify(["entity", "projects", projectId])],
    );
    expect(count.rows).toEqual([[1]]);
  });

  it("stores a physical Delete tombstone while typed bootstrap omits it", async () => {
    const { fetch, push } = userDataFixture();
    const projectId = crypto.randomUUID();
    await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { name: "Disposable" }),
      },
    ]);
    await push([
      {
        op: "delete",
        entity: "projects",
        key: [projectId],
      },
    ]);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(1);
    expect(pulled.changes[0]?.change).toEqual({
      op: "delete",
      entity: "projects",
      key: [projectId],
    });

    const bootstrapped = EntityBootstrapResponseSchema.parse(
      await (
        await fetch(
          `/sync/bootstrap?schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(bootstrapped.rows.projects).toEqual([]);
    expect(bootstrapped.head).toBe(pulled.head);
  });

  it("treats a soft delete as a full Put and clears nullable columns", async () => {
    const { fetch, push } = userDataFixture();
    const projectId = crypto.randomUUID();
    await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { description: "remove me" }),
      },
    ]);

    const deletedAt = "2026-07-13T00:02:00.000Z";
    const response = await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { description: null, deletedAt }),
      },
    ]);
    expect(response.status).toBe(200);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(1);
    expect(pulled.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, description: null, deletedAt },
    });
  });

  it("publishes Delete even when the physical row is already absent", async () => {
    const { fetch, push } = userDataFixture();
    const projectId = crypto.randomUUID();
    const response = await push([
      { op: "delete", entity: "projects", key: [projectId] },
    ]);
    expect(response.status).toBe(200);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toEqual([
      expect.objectContaining({
        change: { op: "delete", entity: "projects", key: [projectId] },
      }),
    ]);
  });

  it("returns upgrade_required before opening a sync transaction", async () => {
    const { fetch } = userDataFixture();
    const response = await fetch("/sync/pull?since=0&schemaVersion=5");
    expect(response.status).toBe(426);
    expect(await response.json()).toEqual({
      mode: "upgrade_required",
      requiredSchemaVersion: LOCAL_DB_SCHEMA_VERSION,
    });
  });

  it("extends a Pull page across the shared recorded_at transaction boundary", async () => {
    const { fetch, push } = userDataFixture();
    const taskId = crypto.randomUUID();
    const labelNames = Array.from(
      { length: 260 },
      (_, index) => `boundary-${index}`,
    );
    const changes: CanonicalEntityChange[] = [
      {
        op: "put",
        entity: "tasks",
        row: taskRow(taskId, { title: "One atomic footprint" }),
      },
      ...labelNames.map(
        (name): CanonicalEntityChange => ({
          op: "put",
          entity: "labels",
          row: labelRow(name),
        }),
      ),
      ...labelNames.map(
        (name): CanonicalEntityChange => ({
          op: "put",
          entity: "task_labels",
          row: taskLabelRow(taskId, name),
        }),
      ),
    ];
    const response = await push(changes);
    expect(response.status).toBe(200);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    // 260 labels + 260 relationships + the task. The normal page size is
    // 500, so observing the complete footprint proves recorded_at was read
    // and used to extend the page boundary.
    expect(pulled.changes).toHaveLength(521);
    expect(pulled.nextSince).toBe(pulled.head);
  });

  it("rejects an invalid direct change before applying any sibling", async () => {
    const { fetch, push } = userDataFixture();
    const createdId = crypto.randomUUID();
    const response = await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(createdId, { name: "Must roll back" }),
      },
      {
        op: "put",
        entity: "projects",
        row: { id: crypto.randomUUID(), name: "Incomplete row" },
      },
    ]);
    expect(response.status).toBe(400);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(0);
  });

  it("applies each entity independently without command-layer side effects", async () => {
    const { push, stub } = userDataFixture();
    const taskId = crypto.randomUUID();
    const task = taskRow(taskId, { title: "Stable put" });
    await push([
      { op: "put", entity: "tasks", row: task },
      { op: "put", entity: "labels", row: labelRow("initial") },
      {
        op: "put",
        entity: "task_labels",
        row: taskLabelRow(taskId, "initial"),
      },
    ]);
    await push([
      {
        op: "delete",
        entity: "task_labels",
        key: [taskId, "initial"],
      },
    ]);

    await push([{ op: "put", entity: "tasks", row: task }]);

    const query = stub as unknown as {
      query(sql: string, params?: unknown[]): Promise<{ rows: unknown[][] }>;
    };
    const count = await query.query(
      "SELECT COUNT(*) AS count FROM task_labels WHERE task_id = ?",
      [taskId],
    );
    expect(count.rows).toEqual([[0]]);
  });

  it("publishes explicit server entity transactions through the same latest-state index", async () => {
    const { entityBatch, fetch } = userDataFixture();
    const projectId = crypto.randomUUID();
    await entityBatch([
      {
        entity: "projects",
        statement:
          "INSERT INTO projects (id, name) VALUES (?, ?) RETURNING id",
        values: [projectId, "Server writer"],
      },
    ]);

    const first = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(first.mode).toBe("diff");
    if (first.mode !== "diff") throw new Error("expected diff");
    expect(first.changes).toHaveLength(1);
    expect(first.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Server writer" },
    });

    await entityBatch([
      {
        entity: "projects",
        statement:
          "UPDATE /* guard comment */ projects SET name = ? WHERE id = ? RETURNING id",
        values: ["Server writer updated", projectId],
      },
    ]);
    const second = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(second.mode).toBe("diff");
    if (second.mode !== "diff") throw new Error("expected diff");
    expect(second.changes).toHaveLength(1);
    expect(second.changes[0]?.seq).toBeGreaterThan(first.head);
    expect(second.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Server writer updated" },
    });

    const deletedAt = new Date().toISOString();
    await entityBatch([
      {
        entity: "projects",
        statement:
          "UPDATE projects SET deleted_at = ? WHERE id = ? RETURNING id",
        values: [deletedAt, projectId],
      },
    ]);
    const softDeleted = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(softDeleted.mode).toBe("diff");
    if (softDeleted.mode !== "diff") throw new Error("expected diff");
    expect(softDeleted.changes).toHaveLength(1);
    expect(softDeleted.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, deletedAt },
    });

    const bootstrap = EntityBootstrapResponseSchema.parse(
      await (
        await fetch(`/sync/bootstrap?schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(bootstrap.rows.projects).toContainEqual(
      expect.objectContaining({ id: projectId, deletedAt }),
    );
  });

  it("moves repeated direct Put and Delete facts to fresh sequences", async () => {
    const { push } = userDataFixture();
    const projectId = crypto.randomUUID();
    const put = {
      op: "put" as const,
      entity: "projects" as const,
      row: projectRow(projectId, { name: "Idempotent" }),
    };

    const firstPut = EntityPushResponseSchema.parse(
      await (await push([put])).json(),
    );
    const replayedPut = EntityPushResponseSchema.parse(
      await (await push([put])).json(),
    );
    expect(replayedPut.head).toBeGreaterThan(firstPut.head);

    const deletion = {
      op: "delete" as const,
      entity: "projects" as const,
      key: [projectId],
    };
    const firstDelete = EntityPushResponseSchema.parse(
      await (await push([deletion])).json(),
    );
    expect(firstDelete.head).toBeGreaterThan(firstPut.head);
    const replayedDelete = EntityPushResponseSchema.parse(
      await (await push([deletion])).json(),
    );
    expect(replayedDelete.head).toBeGreaterThan(firstDelete.head);
  });

  it("does not publish when an explicit entity statement affects no rows", async () => {
    const { entityBatch, fetch, push } = userDataFixture();
    const projectId = crypto.randomUUID();
    await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { name: "Unchanged" }),
      },
    ]);
    const baseline = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(baseline.mode).toBe("diff");

    await entityBatch([
      {
        entity: "projects",
        statement: "UPDATE projects SET name = ? WHERE id = ? RETURNING id",
        values: ["missing", crypto.randomUUID()],
      },
    ]);
    const after = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${baseline.head}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(after.mode).toBe("diff");
    if (after.mode !== "diff") throw new Error("expected diff");
    expect(after.head).toBe(baseline.head);
    expect(after.changes).toEqual([]);
  });

  it("records both old and new composite keys for an explicit key rename", async () => {
    const { entityBatch, fetch, push } = userDataFixture();
    const taskId = crypto.randomUUID();
    await push([
      {
        op: "put",
        entity: "task_labels",
        row: taskLabelRow(taskId, "before"),
      },
    ]);
    const baseline = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );

    await entityBatch([
      {
        entity: "task_labels",
        statement:
          "UPDATE task_labels SET label_name = ? WHERE task_id = ? AND label_name = ? RETURNING task_id, label_name",
        values: ["after", taskId, "before"],
        previousKeyFromReturned: [
          { column: "task_id" },
          { value: "before" },
        ],
      },
    ]);
    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${baseline.head}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes.map(({ change }) => change)).toEqual(
      expect.arrayContaining([
        { op: "delete", entity: "task_labels", key: [taskId, "before"] },
        {
          op: "put",
          entity: "task_labels",
          row: { taskId, labelName: "after" },
        },
      ]),
    );
    expect(pulled.changes).toHaveLength(2);
  });

  it("has no trigger or touch-buffer schema objects", async () => {
    const { stub } = userDataFixture();
    const query = stub as unknown as {
      query(sql: string, params?: unknown[]): Promise<{ rows: unknown[][] }>;
    };
    const schemaObjects = await query.query(
      `SELECT type, name FROM sqlite_master
       WHERE type = 'trigger' OR name = 'sync_touched_entities'
       ORDER BY type, name`,
    );
    expect(schemaObjects.rows).toEqual([]);
  });

  it("rejects untracked SQL writes to synchronized tables", async () => {
    const { stub } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.query("INSERT INTO projects (id, name) VALUES (?, ?)", [
          projectId,
          "must fail",
        ]),
      ).rejects.toThrow(/explicit entity transaction/);
    });

    const selected = await stub.query(
      "SELECT COUNT(*) FROM projects WHERE id = ?",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
  });

  it("rolls back every entity statement when an explicit batch fails", async () => {
    const { fetch, stub } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch([
          {
            entity: "projects",
            statement:
              "INSERT INTO projects (id, name) VALUES (?, ?) RETURNING id",
            values: [projectId, "must roll back"],
          },
          {
            entity: "projects",
            statement:
              "INSERT INTO projects (id, name) VALUES (?, ?) RETURNING id",
            values: [projectId, "duplicate key"],
          },
        ]),
      ).rejects.toThrow();
    });

    const selected = await stub.query(
      "SELECT COUNT(*) FROM projects WHERE id = ?",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    expect(pulled).toMatchObject({ mode: "diff", head: 0, changes: [] });
  });

  it("rejects multi-statement and fake-RETURNING entity SQL", async () => {
    const { stub } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch([
          {
            entity: "projects",
            statement:
              "INSERT INTO projects (id, name) VALUES (?, ?) RETURNING id; UPDATE projects SET name = ? WHERE id = ? RETURNING id",
            values: [projectId, "first", "second", projectId],
          },
        ]),
      ).rejects.toThrow(/one SQL statement/);
      await expect(
        instance.entityBatch([
          {
            entity: "projects",
            statement:
              'UPDATE "projects" SET name = "returning" WHERE id = ?',
            values: [projectId],
          },
        ]),
      ).rejects.toThrow(/RETURNING primary keys/);
    });

    const selected = await stub.query(
      "SELECT COUNT(*) FROM projects WHERE id = ?",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
  });

  it("publishes only refs returned by a bulk entity statement", async () => {
    const { entityBatch, fetch, push } = userDataFixture();
    const ids = Array.from({ length: 40 }, () => crypto.randomUUID());
    await push(
      ids.map((id, index) => ({
        op: "put" as const,
        entity: "projects" as const,
        row: projectRow(id, { name: `Project ${index}` }),
      })),
    );
    const baseline = EntityPullResponseSchema.parse(
      await (
        await fetch(`/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`)
      ).json(),
    );
    const batchIds = ids.slice(0, 3);
    await entityBatch([
      {
        entity: "projects",
        statement: `UPDATE projects SET support_notes = 'batch'
                    WHERE id IN (?, ?, ?)
                    RETURNING id`,
        values: batchIds,
      },
    ]);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${baseline.head}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(3);
    expect(
      pulled.changes.map(({ change }) =>
        change.op === "put" ? change.row.id : change.key[0],
      ),
    ).toEqual(expect.arrayContaining(batchIds));
  });
});
