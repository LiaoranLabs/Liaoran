import { describe, expect, it, vi } from "vitest";
import { syncBootstrap } from "../src/sync/bootstrap";
import { readEntityChangePage } from "../src/sync/delta-read";
import {
  pruneSyncHistory,
  readOrCreateSyncGeneration,
} from "../src/sync/state";
import { tenantStore } from "./postgres-helpers";
import {
  fixture,
  insert,
  update,
  remove,
  project,
} from "./sync-test-helpers";

describe("streaming sync bootstrap and bounded deltas", () => {
  it("requires the current protocol version on bootstrap, deltas and mutations", async () => {
    const f = fixture();
    for (const schemaHash of [null, "9"]) {
      for (const path of ["bootstrap", "deltas", "mutate"]) {
        const url = new URL(`http://user-data/sync/${path}`);
        if (schemaHash !== null)
          url.searchParams.set("schemaHash", schemaHash);
        const response = await f.stub.fetch(
          new Request(url, {
            method: path === "mutate" ? "POST" : "GET",
            headers: { "x-liaoran-user-id": f.userId },
            ...(path === "mutate"
              ? {
                  body: JSON.stringify(
                    f.request([
                      insert("projects", project("must-not-write")),
                    ]),
                  ),
                }
              : {}),
          }),
        );
        expect(response.status).toBe(426);
        expect(await response.json()).toMatchObject({
          mode: "upgrade_required",
          requiredSchemaVersion: "10",
        });
      }
    }
    expect((await f.bootstrap()).rows).toEqual([]);
  });
  it("bootstraps existing rows without backfilling a second baseline log", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await storage.sql.exec(
      "INSERT INTO projects (id, name) VALUES ('imported','existing')",
    );
    const snapshot = await f.bootstrap();
    expect(snapshot.metadata).toMatchObject({
      lastSyncId: "0",
      schemaHash: "10",
    });
    expect(snapshot.rows).toEqual([
      expect.objectContaining({
        __class: "projects",
        id: "imported",
        name: "existing",
      }),
    ]);
    expect((await f.deltas()).actions).toEqual([]);
  });

  it("streams over 500 rows and synthetic Unicode composite IDs without losing rows", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await storage.transaction(async () => {
      await storage.sql.exec(
        "INSERT INTO projects (id, name) SELECT 'p-' || lpad(i::text, 4, '0'), 'project' FROM generate_series(1,510) AS i",
      );
      await storage.sql.exec(
        "INSERT INTO task_labels (task_id, label_name) VALUES ('task/📁', 'a/b'), ('task/📁', '😀'), ('task-2','中文')",
      );
    });
    const snapshot = await f.bootstrap();
    expect(
      snapshot.rows.filter((row) => row.__class === "projects"),
    ).toHaveLength(510);
    expect(
      new Set(snapshot.rows.map((row) => row.__class + "/" + row.id)).size,
    ).toBe(513);
    expect(
      snapshot.rows
        .filter((row) => row.__class === "task_labels")
        .map((row) => row.id),
    ).toEqual(
      expect.arrayContaining([
        JSON.stringify(["task/📁", "a/b"]),
        JSON.stringify(["task/📁", "😀"]),
        JSON.stringify(["task-2", "中文"]),
      ]),
    );
    expect(snapshot.end.rowCount).toBe(513);
  });

  it("combines a concurrent snapshot with full canonical U/D/I deltas", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await storage.sql.exec(
      "INSERT INTO projects (id, name, description) SELECT 'p-' || lpad(i::text, 4, '0'), 'original', 'kept' FROM generate_series(1,510) AS i",
    );
    await f.accepted([insert("projects", project("seed"))]);
    const stream = syncBootstrap(storage);
    const header = JSON.parse((await stream.next()).value! as string)
      ._metadata_ as { lastSyncId: string; generation: string };
    const firstRow = JSON.parse((await stream.next()).value! as string);
    await f.accepted([
      update("projects", "p-0509", { name: "concurrent edit" }),
      remove("projects", ["p-0510"]),
      insert("projects", project("p-new")),
    ]);
    const installed = new Map<string, Record<string, unknown>>([
      [firstRow.id, firstRow],
    ]);
    for await (const line of stream) {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (row.__class === "projects") installed.set(row.id as string, row);
    }
    const delta = await f.deltas(header.lastSyncId, header.generation);
    for (const action of delta.actions) {
      if (action.action === "D") installed.delete(action.modelId);
      else installed.set(action.modelId, action.data);
    }
    expect(installed.size).toBe(511);
    expect(installed.get("p-0509")).toMatchObject({
      name: "concurrent edit",
      description: "kept",
      status: "active",
    });
    expect(installed.has("p-0510")).toBe(false);
    expect(installed.has("p-new")).toBe(true);
  });

  it("does not install a snapshot whose catch-up history was pruned mid-stream", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await f.accepted([insert("projects", project("p"))]);
    const stream = syncBootstrap(storage);
    await stream.next();
    await f.accepted([update("projects", "p", { name: "v2" })]);
    await f.accepted([update("projects", "p", { name: "v3" })]);
    await storage.transaction(async () => {
      await storage.sql.exec(
        "UPDATE sync_entity_changes SET recorded_at = '2020-01-01T00:00:00Z'",
      );
      await pruneSyncHistory(storage.sql, {
        now: new Date("2026-09-08T00:00:00Z"),
      });
    });
    await expect(
      (async () => {
        for await (const _line of stream) {
          /* drain */
        }
      })(),
    ).rejects.toThrow("Bootstrap history changed");
  });

  it("bounds payloads before buffering and reports hasMore when bytes, not rows, end a delta", async () => {
    const f = fixture(),
      storage = tenantStore(f.userId);
    await f.accepted([
      insert(
        "projects",
        project("a", { description: "a".repeat(600_000) }),
      ),
    ]);
    await f.accepted([
      insert(
        "projects",
        project("b", { description: "b".repeat(600_000) }),
      ),
    ]);
    const scan = vi.spyOn(storage.sql, "exec");
    const page = await storage.transaction(() =>
      readEntityChangePage(storage.sql, {
        since: 0,
        maxRows: 500,
        maxBytes: 1_000_000,
      }),
    );
    expect(page.rows).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(scan.mock.calls[0]?.[0]).toContain(
      "octet_length(document::text)",
    );
    expect(scan.mock.calls[1]?.[1]).toEqual([page.rows[0]!.position]);
    scan.mockRestore();
    const first = await f.deltas();
    expect(first.actions).toHaveLength(1);
    expect(first.hasMore).toBe(true);
    const second = await f.deltas(first.lastSyncId);
    expect(second.actions).toHaveLength(1);
    expect(second.hasMore).toBe(false);
    expect(second.actions[0]?.modelId).toBe("b");
    expect((await f.bootstrap()).rows).toHaveLength(2);
  });

  it("permits one valid oversized-page row so readers can always progress", async () => {
    const f = fixture();
    await f.stub.entityBatch(
      [
        {
          entity: "projects",
          statement:
            "INSERT INTO projects (id, name, description) VALUES ($1,$2,$3) RETURNING id",
          values: ["large", "large", "x".repeat(1_200_000)],
        },
      ],
      f.userId,
    );
    const delta = await f.deltas();
    expect(delta.actions).toHaveLength(1);
    expect((delta.actions[0]?.data.description as string).length).toBe(
      1_200_000,
    );
    expect((await f.bootstrap()).rows).toHaveLength(1);
  });

  it("rejects unsafe numeric cursors and missing generations", async () => {
    const f = fixture();
    const generation = await readOrCreateSyncGeneration(
      tenantStore(f.userId).sql,
    );
    expect(
      (
        await f.fetch(
          `deltas?after=9007199254740992&generation=${generation}`,
        )
      ).status,
    ).toBe(400);
    expect((await f.fetch("deltas?after=0")).status).toBe(400);
  });
});
