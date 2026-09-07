import {
  EntityPullResponseSchema,
  EntityPushResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
  type CanonicalEntityChange,
  type LabelSyncRow,
  type ProjectSyncRow,
  type TaskLabelSyncRow,
  type TaskSyncRow,
} from "@liaoran/shared";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ensureSyncMetadata } from "../src/sync/metadata";
import {
  EntityStateTooLargeError,
  pruneEntityTombstones,
  pullEntityChanges,
  readTombstonesPrunedThrough,
  type EntitySqlOperation,
} from "../src/sync/user-data";
import { queryTenant, tenantStore, withTestAdmin } from "./postgres-helpers";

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
    trigger: null,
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
    stub.entityBatch(operations, userId);
  return { entityBatch, fetch, push, stub, userId };
}

describe("latest-state entity sync", () => {
  it("globally replaces one entity state and Pull returns only the latest fact", async () => {
    const { fetch, push, stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();

    const created = await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { name: "Initial" }),
      },
    ]);
    expect(created.status).toBe(200);
    expect(
      EntityPushResponseSchema.parse(await created.json()).head,
    ).toBeGreaterThan(0);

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

    const count = await queryTenant(
      userId,
      "SELECT COUNT(*) AS count FROM sync_ops WHERE sync_key = $1",
      [`projects/${projectId}`],
    );
    expect(count.rows).toEqual([[1]]);
    const payload = await queryTenant(
      userId,
      "SELECT payload_json FROM sync_ops WHERE sync_key = $1",
      [`projects/${projectId}`],
    );
    expect(JSON.parse(payload.rows[0]?.[0] as string)).toEqual(
      secondBody.changes[0]?.change,
    );
  });

  it("streams the published canonical state without Pull-time hydration", async () => {
    const { fetch, push, stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    const baseline = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(baseline).toMatchObject({ mode: "diff", head: 0, changes: [] });
    await push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(projectId, { name: "Published state" }),
      },
    ]);

    // Only protected writers are allowed in production. This deliberate test
    // bypass proves Pull consumes the immutable published payload instead of
    // issuing an N+1 lookup against the mutable relational projection.
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec(
        "UPDATE projects SET name = $1 WHERE id = $2",
        "Unpublished relational state",
        projectId,
      );
    });

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${baseline.head}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(1);
    expect(pulled.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Published state" },
    });
  });

  it("stores a physical Delete tombstone while the business row is absent", async () => {
    const { fetch, push, stub, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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

    const stored = await queryTenant(
      userId,
      "SELECT COUNT(*) FROM projects WHERE id = $1",
      [projectId],
    );
    expect(stored.rows).toEqual([[0]]);
    const payload = await queryTenant(
      userId,
      "SELECT payload_json FROM sync_ops WHERE sync_key = $1",
      [`projects/${projectId}`],
    );
    expect(JSON.parse(payload.rows[0]?.[0] as string)).toEqual({
      op: "delete",
      entity: "projects",
      key: [projectId],
    });
  });

  it("treats a soft delete as a full Put and clears nullable columns", async () => {
    const { fetch, push, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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
    const { fetch, push, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    const response = await push([
      { op: "delete", entity: "projects", key: [projectId] },
    ]);
    expect(response.status).toBe(200);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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
    const { fetch, userId } = userDataFixture();
    const response = await fetch("/sync/pull?since=0&schemaVersion=5");
    expect(response.status).toBe(426);
    expect(await response.json()).toEqual({
      mode: "upgrade_required",
      requiredSchemaVersion: LOCAL_DB_SCHEMA_VERSION,
    });
  });

  it("rejects a future cursor before publishing preserved baseline rows", async () => {
    const { fetch, stub, userId } = userDataFixture();
    const projectId = "preserved-project";
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec(
        "INSERT INTO projects (id, name) VALUES ($1, $2)",
        projectId,
        "Preserved before entity sync",
      );
    });

    const future = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=1&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(future).toEqual({
      mode: "bootstrap_required",
      generation: expect.stringMatching(/^[0-9a-f]{32}$/),
      head: 0,
    });
    expect(
      (await queryTenant(userId, "SELECT COUNT(*) FROM sync_ops")).rows,
    ).toEqual([[0]]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(*) FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[0]]);

    const recovered = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(recovered.mode).toBe("diff");
    if (recovered.mode !== "diff") throw new Error("expected diff");
    expect(recovered.changes).toHaveLength(1);
    expect(recovered.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Preserved before entity sync" },
    });
  });

  it("returns a new lazy generation after sync storage resets even at the old head", async () => {
    const { fetch, stub, userId } = userDataFixture();
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec(
        "INSERT INTO projects (id, name) VALUES ($1, $2)",
        "old-project",
        "Old project",
      );
    });

    const oldPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(oldPage.mode).toBe("diff");
    if (oldPage.mode !== "diff") throw new Error("expected diff");
    expect(oldPage.head).toBe(1);

    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec("DELETE FROM sync_ops");
      await withTestAdmin((client) =>
        client.query("SELECT setval('sync_ops_seq_seq', 1, false)"),
      );
      await store.sql.exec(
        "DELETE FROM sync_meta WHERE key IN ('sync_generation', 'entity_baseline_state')",
      );
      await store.sql.exec("DELETE FROM projects");
      await store.sql.exec(
        "INSERT INTO projects (id, name) VALUES ($1, $2)",
        "replacement-project",
        "Replacement project",
      );
    });

    // Another replica advances the replacement generation to the exact numeric
    // head the old replica persisted.
    const replacementPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(replacementPage.mode).toBe("diff");
    if (replacementPage.mode !== "diff") throw new Error("expected diff");
    expect(replacementPage.head).toBe(oldPage.head);
    expect(replacementPage.generation).not.toBe(oldPage.generation);

    const staleReplicaPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${oldPage.head}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(staleReplicaPage).toEqual({
      mode: "diff",
      generation: replacementPage.generation,
      head: oldPage.head,
      nextSince: oldPage.head,
      changes: [],
    });
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'sync_generation'",
        )
      ).rows,
    ).toEqual([[replacementPage.generation]]);
  });

  it("stores and streams a historical canonical row above one megabyte", async () => {
    const { fetch, stub, userId } = userDataFixture();
    const projectId = "oversized-historical-project";
    const description = "x".repeat(1_050_000);
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec(
        "INSERT INTO projects (id, name, description) VALUES ($1, $2, $3)",
        projectId,
        "Oversized historical project",
        description,
      );
    });

    const response = await fetch(
      `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
    );
    expect(response.status).toBe(200);
    const page = EntityPullResponseSchema.parse(await response.json());
    expect(page.mode).toBe("diff");
    if (page.mode !== "diff") throw new Error("expected diff");
    expect(page.changes).toHaveLength(1);
    expect(page.nextSince).toBe(page.head);
    const change = page.changes[0]!.change;
    expect(change.op).toBe("put");
    if (change.op !== "put" || change.entity !== "projects") {
      throw new Error("expected project Put");
    }
    expect(change.row.description).toBe(description);

    const stored = await queryTenant(
      userId,
      "SELECT payload_json FROM sync_ops WHERE sync_key = $1",
      [`projects/${projectId}`],
    );
    const payloadJson = stored.rows[0]?.[0];
    expect(typeof payloadJson).toBe("string");
    expect(JSON.parse(payloadJson as string)).toEqual(change);
    expect(
      new TextEncoder().encode(payloadJson as string).byteLength,
    ).toBeGreaterThan(1_000_000);

    const confirmation = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${page.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(confirmation).toEqual({
      mode: "diff",
      generation: page.generation,
      head: page.head,
      nextSince: page.head,
      changes: [],
    });
  });

  it("bounds baseline work by canonical payload bytes without skipping rows", async () => {
    const { fetch, stub, userId } = userDataFixture();
    const ids = ["byte-page-000", "byte-page-001", "byte-page-002"];
    const description = "x".repeat(600_000);
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      for (const id of ids) {
        await store.sql.exec(
          "INSERT INTO projects (id, name, description) VALUES ($1, $2, $3)",
          id,
          `Byte page ${id}`,
          description,
        );
      }
    });

    let since = 0;
    let generation: string | undefined;
    const pulledIds: string[] = [];
    for (const expectedId of ids) {
      const page = EntityPullResponseSchema.parse(
        await (
          await fetch(
            `/sync/pull?since=${since}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
          )
        ).json(),
      );
      expect(page.mode).toBe("diff");
      if (page.mode !== "diff") throw new Error("expected diff");
      generation ??= page.generation;
      expect(page.generation).toBe(generation);
      expect(page.changes).toHaveLength(1);
      const change = page.changes[0]!.change;
      expect(change).toMatchObject({
        op: "put",
        entity: "projects",
        row: { id: expectedId },
      });
      if (change.op !== "put" || change.entity !== "projects") {
        throw new Error("expected project Put");
      }
      pulledIds.push(change.row.id);
      since = page.nextSince;
    }
    expect(pulledIds).toEqual(ids);

    const confirmation = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${since}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(confirmation).toEqual({
      mode: "diff",
      generation,
      head: since,
      nextSince: since,
      changes: [],
    });
    expect(
      (await queryTenant(userId, "SELECT COUNT(*) FROM sync_ops")).rows,
    ).toEqual([[ids.length]]);
  });

  it("keeps an oversized historical row and its baseline cursor unpublished", async () => {
    const { stub, userId } = userDataFixture();
    const projectId = "too-large-historical-project";
    const description = "\\".repeat(750_000);
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      await store.sql.exec(
        "INSERT INTO projects (id, name, description) VALUES ($1, $2, $3)",
        projectId,
        "Too large after JSON encoding",
        description,
      );

      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(
          pullEntityChanges({ storage: store, since: 0 }),
        ).rejects.toMatchObject({
          name: "EntityStateTooLargeError",
          message: expect.stringMatching(/projects.*maximum is 1500000 bytes/),
        });
      }
    });

    expect(
      (await queryTenant(userId, "SELECT COUNT(*) FROM sync_ops")).rows,
    ).toEqual([[0]]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(*) FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[0]]);
  });

  it("backfills preserved business rows through bounded keyset Pull batches", async () => {
    const { fetch, stub, userId } = userDataFixture();
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      for (let index = 0; index < 501; index += 1) {
        const id = `preserved-${String(index).padStart(4, "0")}`;
        await store.sql.exec(
          "INSERT INTO projects (id, name) VALUES ($1, $2)",
          id,
          `Preserved ${index}`,
        );
      }
    });

    const firstPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(firstPage.mode).toBe("diff");
    if (firstPage.mode !== "diff") throw new Error("expected diff");
    expect(firstPage.changes).toHaveLength(500);
    expect(firstPage.nextSince).toBe(firstPage.head);

    const futureDuringBackfill = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${firstPage.head + 1}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(futureDuringBackfill).toEqual({
      mode: "bootstrap_required",
      generation: firstPage.generation,
      head: firstPage.head,
    });
    expect(
      (await queryTenant(userId, "SELECT COUNT(*) FROM sync_ops")).rows,
    ).toEqual([[500]]);

    const secondPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${firstPage.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(secondPage.mode).toBe("diff");
    if (secondPage.mode !== "diff") throw new Error("expected diff");
    expect(secondPage.changes).toHaveLength(1);
    expect(secondPage.nextSince).toBe(secondPage.head);

    const confirmation = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${secondPage.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(confirmation).toEqual({
      mode: "diff",
      generation: secondPage.generation,
      head: secondPage.head,
      nextSince: secondPage.head,
      changes: [],
    });
    const ids = [...firstPage.changes, ...secondPage.changes].map((item) =>
      item.change.op === "put" ? item.change.row.id : item.change.key[0],
    );
    expect(new Set(ids).size).toBe(501);
    expect(ids[0]).toBe("preserved-0000");
    expect(ids.at(-1)).toBe("preserved-0500");
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[JSON.stringify({ status: "complete" })]]);
  });

  it("requires an empty confirmation Pull after an exact 500-row baseline batch", async () => {
    const { fetch, stub, userId } = userDataFixture();
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      for (let index = 0; index < 500; index += 1) {
        await store.sql.exec(
          "INSERT INTO labels (name) VALUES ($1)",
          `exact-${String(index).padStart(4, "0")}`,
        );
      }
    });

    const page = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(page.mode).toBe("diff");
    if (page.mode !== "diff") throw new Error("expected diff");
    expect(page.changes).toHaveLength(500);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([
      [
        JSON.stringify({
          status: "backfill",
          entity: "labels",
          after: ["exact-0499"],
        }),
      ],
    ]);

    const confirmation = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${page.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(confirmation).toEqual({
      mode: "diff",
      generation: page.generation,
      head: page.head,
      nextSince: page.head,
      changes: [],
    });
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[JSON.stringify({ status: "complete" })]]);
  });

  it("resumes baseline backfill across a composite primary-key boundary", async () => {
    const { fetch, stub, userId } = userDataFixture();
    await ensureSyncMetadata(tenantStore(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      const store = tenantStore(userId);

      for (let index = 0; index < 501; index += 1) {
        await store.sql.exec(
          "INSERT INTO task_labels (task_id, label_name) VALUES ($1, $2)",
          "preserved-task",
          `label-${String(index).padStart(4, "0")}`,
        );
      }
    });

    const firstPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(firstPage.mode).toBe("diff");
    if (firstPage.mode !== "diff") throw new Error("expected diff");
    expect(firstPage.changes).toHaveLength(500);
    expect(firstPage.changes.every(({ change }) => change.op === "put")).toBe(
      true,
    );

    const secondPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${firstPage.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(secondPage.mode).toBe("diff");
    if (secondPage.mode !== "diff") throw new Error("expected diff");
    expect(secondPage.changes).toHaveLength(1);

    const keys = [...firstPage.changes, ...secondPage.changes].map((item) => {
      expect(item.change).toMatchObject({
        op: "put",
        entity: "task_labels",
      });
      if (item.change.op !== "put" || item.change.entity !== "task_labels") {
        throw new Error("expected task_labels Put");
      }
      return [item.change.row.taskId, item.change.row.labelName];
    });
    expect(keys).toHaveLength(501);
    expect(keys[0]).toEqual(["preserved-task", "label-0000"]);
    expect(keys.at(-1)).toEqual(["preserved-task", "label-0500"]);
    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(501);

    const confirmation = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${secondPage.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(confirmation).toEqual({
      mode: "diff",
      generation: secondPage.generation,
      head: secondPage.head,
      nextSince: secondPage.head,
      changes: [],
    });
    expect(
      (
        await queryTenant(
          userId,
          "SELECT value FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[JSON.stringify({ status: "complete" })]]);
  });

  it("extends a Pull page across the shared recorded_at transaction boundary", async () => {
    const { fetch, push, userId } = userDataFixture();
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
      ...labelNames.map((name): CanonicalEntityChange => ({
        op: "put",
        entity: "labels",
        row: labelRow(name),
      })),
      ...labelNames.map((name): CanonicalEntityChange => ({
        op: "put",
        entity: "task_labels",
        row: taskLabelRow(taskId, name),
      })),
    ];
    const response = await push(changes);
    expect(response.status).toBe(200);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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

  it("tears one shared transaction footprint at the hard Pull row limit", async () => {
    const { entityBatch, fetch, stub, userId } = userDataFixture();
    const taskId = crypto.randomUUID();
    const initial = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(initial).toMatchObject({ mode: "diff", head: 0, changes: [] });

    await entityBatch([
      {
        entity: "task_labels",
        statement: `WITH RECURSIVE numbers(value) AS (
                      SELECT 0
                      UNION ALL
                      SELECT value + 1 FROM numbers WHERE value < 2000
                    )
                    INSERT INTO task_labels (task_id, label_name)
                    SELECT $1, 'hard-boundary-' || lpad(value::text, 4, '0') FROM numbers
                    RETURNING task_id, label_name`,
        values: [taskId],
      },
    ]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(DISTINCT recorded_at) FROM sync_ops",
        )
      ).rows,
    ).toEqual([[1]]);

    const firstPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(firstPage.mode).toBe("diff");
    if (firstPage.mode !== "diff") throw new Error("expected diff");
    expect(firstPage.changes).toHaveLength(2_000);
    expect(firstPage.nextSince).toBeLessThan(firstPage.head);

    const secondPage = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=${firstPage.nextSince}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(secondPage.mode).toBe("diff");
    if (secondPage.mode !== "diff") throw new Error("expected diff");
    expect(secondPage.changes).toHaveLength(1);
    expect(secondPage.nextSince).toBe(secondPage.head);

    const keys = [...firstPage.changes, ...secondPage.changes].map((item) => {
      expect(item.change).toMatchObject({
        op: "put",
        entity: "task_labels",
      });
      if (item.change.op !== "put" || item.change.entity !== "task_labels") {
        throw new Error("expected task_labels Put");
      }
      return [item.change.row.taskId, item.change.row.labelName];
    });
    expect(keys).toHaveLength(2_001);
    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(2_001);
  });

  it("rejects an invalid direct change before applying any sibling", async () => {
    const { fetch, push, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toHaveLength(0);
  });

  it("applies each entity independently without command-layer side effects", async () => {
    const { push, stub, userId } = userDataFixture();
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

    const count = await queryTenant(
      userId,
      "SELECT COUNT(*) AS count FROM task_labels WHERE task_id = $1",
      [taskId],
    );
    expect(count.rows).toEqual([[0]]);
  });

  it("publishes explicit server entity transactions through the same latest-state index", async () => {
    const { entityBatch, fetch, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    await entityBatch([
      {
        entity: "projects",
        statement:
          "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
        values: [projectId, "Server writer"],
      },
    ]);

    const first = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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
          "UPDATE /* guard comment */ projects SET name = $1 WHERE id = $2 RETURNING id",
        values: ["Server writer updated", projectId],
      },
    ]);
    const second = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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
          "UPDATE projects SET deleted_at = $1 WHERE id = $2 RETURNING id",
        values: [deletedAt, projectId],
      },
    ]);
    const softDeleted = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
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
  });

  it("rolls back an invalid protected-writer row without allocating a sequence", async () => {
    const { push, stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    const created = EntityPushResponseSchema.parse(
      await (
        await push([
          {
            op: "put",
            entity: "projects",
            row: projectRow(projectId, { name: "Canonical before writer" }),
          },
        ])
      ).json(),
    );

    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch(
          [
            {
              entity: "projects",
              statement:
                "UPDATE projects SET is_focused = 2 WHERE id = $1 RETURNING id",
              values: [projectId],
            },
          ],
          userId,
        ),
      ).rejects.toThrow();
    });

    expect(
      (
        await queryTenant(
          userId,
          "SELECT is_focused FROM projects WHERE id = $1",
          [projectId],
        )
      ).rows,
    ).toEqual([[null]]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(*), COALESCE(MAX(seq), 0) FROM sync_ops",
        )
      ).rows,
    ).toEqual([[1, created.head]]);
  });

  it("rolls back a protected write whose encoded canonical state is too large", async () => {
    const { fetch, stub, userId } = userDataFixture();
    const smallProjectId = "a-small-protected-project";
    const oversizedProjectId = "z-too-large-protected-project";
    const description = "\\".repeat(750_000);
    const initial = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(initial).toMatchObject({ mode: "diff", head: 0, changes: [] });

    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch(
          [
            {
              entity: "projects",
              statement:
                "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
              values: [smallProjectId, "Written before oversized state"],
            },
            {
              entity: "projects",
              statement:
                "INSERT INTO projects (id, name, description) VALUES ($1, $2, $3) RETURNING id",
              values: [oversizedProjectId, "Must roll back", description],
            },
          ],
          userId,
        ),
      ).rejects.toBeInstanceOf(EntityStateTooLargeError);
    });

    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(*) FROM projects WHERE id IN ($1, $2)",
          [smallProjectId, oversizedProjectId],
        )
      ).rows,
    ).toEqual([[0]]);
    expect(
      (
        await queryTenant(
          userId,
          "SELECT COUNT(*), COALESCE(MAX(seq), 0) FROM sync_ops",
        )
      ).rows,
    ).toEqual([[0, 0]]);
  });

  it("keeps identical replays at their sequence and moves changed facts forward", async () => {
    const { fetch, push, stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    const initial = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(initial).toMatchObject({ mode: "diff", head: 0, changes: [] });
    const put = {
      op: "put" as const,
      entity: "projects" as const,
      row: projectRow(projectId, { name: "Idempotent" }),
    };

    const firstPut = EntityPushResponseSchema.parse(
      await (await push([put])).json(),
    );
    // An identical replay mints no new sequence: an at-least-once retry or
    // no-op client write must not inflate the head (and poke every replica).
    const replayedPut = EntityPushResponseSchema.parse(
      await (await push([put])).json(),
    );
    expect(replayedPut.head).toBe(firstPut.head);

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
    expect(replayedDelete.head).toBe(firstDelete.head);

    const recreated = {
      ...put,
      row: projectRow(projectId, { name: "Recreated" }),
    };
    const recreatedResponse = EntityPushResponseSchema.parse(
      await (await push([recreated])).json(),
    );
    expect(recreatedResponse.head).toBeGreaterThan(replayedDelete.head);
    const stored = await queryTenant(
      userId,
      "SELECT payload_json FROM sync_ops WHERE sync_key = $1",
      [`projects/${projectId}`],
    );
    expect(JSON.parse(stored.rows[0]?.[0] as string)).toEqual(recreated);

    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled.mode).toBe("diff");
    if (pulled.mode !== "diff") throw new Error("expected diff");
    expect(pulled.changes).toEqual([
      { seq: recreatedResponse.head, change: recreated },
    ]);
  });

  it("does not publish when an explicit entity statement affects no rows", async () => {
    const { entityBatch, fetch, push, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(baseline.mode).toBe("diff");

    await entityBatch([
      {
        entity: "projects",
        statement: "UPDATE projects SET name = $1 WHERE id = $2 RETURNING id",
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
    const { entityBatch, fetch, push, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );

    await entityBatch([
      {
        entity: "task_labels",
        statement:
          "UPDATE task_labels SET label_name = $1 WHERE task_id = $2 AND label_name = $3 RETURNING task_id, label_name",
        values: ["after", taskId, "before"],
        previousKeyFromReturned: [{ column: "task_id" }, { value: "before" }],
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
    const { stub, userId } = userDataFixture();
    const schemaObjects = await queryTenant(
      userId,
      `SELECT 'trigger' AS type, trigger_name AS name
       FROM information_schema.triggers WHERE trigger_schema = 'public'
       UNION ALL SELECT 'table', table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'sync_touched_entities'
       ORDER BY type, name`,
    );
    expect(schemaObjects.rows).toEqual([]);
  });

  it("rejects untracked SQL writes to synchronized tables", async () => {
    const { stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        queryTenant(userId, "INSERT INTO projects (id, name) VALUES ($1, $2)", [
          projectId,
          "must fail",
        ]),
      ).rejects.toThrow(/explicit entity transaction/);
    });

    const selected = await queryTenant(
      userId,
      "SELECT COUNT(*) FROM projects WHERE id = $1",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
  });

  it("rolls back every entity statement when an explicit batch fails", async () => {
    const { fetch, stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch(
          [
            {
              entity: "projects",
              statement:
                "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
              values: [projectId, "must roll back"],
            },
            {
              entity: "projects",
              statement:
                "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id",
              values: [projectId, "duplicate key"],
            },
          ],
          userId,
        ),
      ).rejects.toThrow();
    });

    const selected = await queryTenant(
      userId,
      "SELECT COUNT(*) FROM projects WHERE id = $1",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
    const pulled = EntityPullResponseSchema.parse(
      await (
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    expect(pulled).toMatchObject({ mode: "diff", head: 0, changes: [] });
  });

  it("rejects multi-statement and fake-RETURNING entity SQL", async () => {
    const { stub, userId } = userDataFixture();
    const projectId = crypto.randomUUID();
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.entityBatch(
          [
            {
              entity: "projects",
              statement:
                "INSERT INTO projects (id, name) VALUES ($1, $2) RETURNING id; UPDATE projects SET name = $3 WHERE id = $4 RETURNING id",
              values: [projectId, "first", "second", projectId],
            },
          ],
          userId,
        ),
      ).rejects.toThrow(/single data statement/);
      await expect(
        instance.entityBatch(
          [
            {
              entity: "projects",
              statement:
                'UPDATE "projects" SET name = "returning" WHERE id = $1',
              values: [projectId],
            },
          ],
          userId,
        ),
      ).rejects.toThrow(/RETURNING primary keys/);
    });

    const selected = await queryTenant(
      userId,
      "SELECT COUNT(*) FROM projects WHERE id = $1",
      [projectId],
    );
    expect(selected.rows).toEqual([[0]]);
  });

  it("publishes only refs returned by a bulk entity statement", async () => {
    const { entityBatch, fetch, push, userId } = userDataFixture();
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
        await fetch(
          `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
        )
      ).json(),
    );
    const batchIds = ids.slice(0, 3);
    await entityBatch([
      {
        entity: "projects",
        statement: `UPDATE projects SET support_notes = 'batch'
                    WHERE id IN ($1, $2, $3)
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

describe("tombstone GC", () => {
  // Comfortably past the 45-day tombstone horizon RELATIVE TO WHEN THE
  // TEST RUNS — a hardcoded calendar date here rotted into a time bomb
  // (ops are inserted at real now; once the wall clock passed the
  // hardcoded date minus the horizon, nothing was "aged" anymore).
  const FUTURE = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);

  async function seedPutAndDelete(fixture: ReturnType<typeof userDataFixture>) {
    const keepId = crypto.randomUUID();
    const goneId = crypto.randomUUID();
    await fixture.push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(keepId, { name: "Keep" }),
      },
      {
        op: "put",
        entity: "projects",
        row: projectRow(goneId, { name: "Gone" }),
      },
    ]);
    await fixture.push([{ op: "delete", entity: "projects", key: [goneId] }]);
    return { keepId, goneId };
  }

  it("prunes only aged delete ops, advances the line, and preserves the head", async () => {
    const fixture = userDataFixture();
    const { keepId, goneId } = await seedPutAndDelete(fixture);
    // Advance the head past the tombstone — the head row itself is
    // deliberately never pruned (covered by the next test).
    await fixture.push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(crypto.randomUUID(), { name: "Head" }),
      },
    ]);

    const result = await runInDurableObject(
      fixture.stub,
      async (_instance, state) => {
        const store = tenantStore(fixture.userId);

        const before = {
          head: 0,
          pruned: null as null | Awaited<
            ReturnType<typeof pruneEntityTombstones>
          >,
        };
        before.pruned = await pruneEntityTombstones(store.sql, {
          now: FUTURE,
        });
        return {
          pruned: before.pruned,
          prunedThrough: await readTombstonesPrunedThrough(store.sql),
          keys: [
            ...(await store.sql.exec<{ sync_key: string }>(
              "SELECT sync_key FROM sync_ops ORDER BY seq",
            )),
          ].map((row) => row.sync_key),
        };
      },
    );

    // The delete tombstone is gone; the live put row survives untouched.
    expect(result.pruned.pruned).toBe(1);
    expect(result.prunedThrough).toBe(result.pruned.prunedThrough);
    expect(result.keys).toContain(`projects/${keepId}`);
    expect(result.keys).not.toContain(`projects/${goneId}`);

    // A from-zero replay reconstructs state without the deleted project.
    const pull = await fixture.fetch(
      `/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
    );
    const body = EntityPullResponseSchema.parse(await pull.json());
    expect(body.mode).toBe("diff");
    if (body.mode !== "diff") throw new Error("expected diff");
    const ids = body.changes.map(({ change }) =>
      change.op === "put" ? (change.row as { id?: string }).id : change.key[0],
    );
    expect(ids).toContain(keepId);
    expect(ids).not.toContain(goneId);
  });

  it("never prunes fresh tombstones or the head row", async () => {
    const fixture = userDataFixture();
    await seedPutAndDelete(fixture);

    const result = await runInDurableObject(
      fixture.stub,
      async (_instance, state) => {
        const store = tenantStore(fixture.userId);

        // Within the horizon: nothing is old enough.
        const fresh = await pruneEntityTombstones(store.sql, {
          now: new Date(NOW),
        });
        // Head-row guard: even far in the future, a tombstone sitting at
        // MAX(seq) stays so the head never regresses.
        const headRow = [
          ...(await store.sql.exec<{ seq: number; payload_json: string }>(
            "SELECT seq, payload_json FROM sync_ops ORDER BY seq DESC LIMIT 1",
          )),
        ][0];
        const later = await pruneEntityTombstones(store.sql, { now: FUTURE });
        const headAfter = [
          ...(await store.sql.exec<{ seq: number }>(
            "SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_ops",
          )),
        ][0];
        return { fresh, headRow, later, headAfter };
      },
    );

    expect(result.fresh.pruned).toBe(0);
    // The delete op IS the newest row here — the guard must keep it.
    expect(JSON.parse(result.headRow.payload_json).op).toBe("delete");
    expect(result.later.pruned).toBe(0);
    expect(result.headAfter.seq).toBe(result.headRow.seq);
  });

  it("forces bootstrap for cursors below the pruned line but not at zero or beyond it", async () => {
    const fixture = userDataFixture();
    const { goneId } = await seedPutAndDelete(fixture);
    // Push one more change AFTER the tombstone so pruning the tombstone
    // never touches the head row.
    const afterId = crypto.randomUUID();
    await fixture.push([
      {
        op: "put",
        entity: "projects",
        row: projectRow(afterId, { name: "After" }),
      },
    ]);

    const { prunedThrough, head } = await runInDurableObject(
      fixture.stub,
      async (_instance, state) => {
        const store = tenantStore(fixture.userId);

        const pruned = await pruneEntityTombstones(store.sql, {
          now: FUTURE,
        });
        const headRow = [
          ...(await store.sql.exec<{ head: number }>(
            "SELECT COALESCE(MAX(seq), 0) AS head FROM sync_ops",
          )),
        ][0];
        return { prunedThrough: pruned.prunedThrough, head: headRow.head };
      },
    );
    expect(prunedThrough).toBeGreaterThan(0);
    expect(head).toBeGreaterThan(prunedThrough);

    const pullAt = async (since: number) => {
      const response = await fixture.fetch(
        `/sync/pull?since=${since}&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
      );
      return EntityPullResponseSchema.parse(await response.json());
    };

    // Stale incremental cursor: could have missed the pruned tombstone.
    expect((await pullAt(prunedThrough - 1)).mode).toBe("bootstrap_required");
    // Fresh replay from zero is always allowed.
    expect((await pullAt(0)).mode).toBe("diff");
    // At or past the line, incremental pull proceeds normally.
    expect((await pullAt(prunedThrough)).mode).toBe("diff");
    expect((await pullAt(head)).mode).toBe("diff");
    void goneId;
  });
});
