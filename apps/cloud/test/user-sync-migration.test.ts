import { env, runInDurableObject } from "cloudflare:test";
import {
  EntityPullResponseSchema,
  LOCAL_DB_SCHEMA_VERSION,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";
import { ensureUserSqlCurrent } from "../src/lib/user-migrations";

const OLD_GENERATION = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

describe("canonical sync payload migration", () => {
  it("preserves business rows while replacing compact sync state", async () => {
    const userId = crypto.randomUUID();
    const projectId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await stub.query("SELECT 1");

    await runInDurableObject(stub, async (_instance, state) => {
      const sql = state.storage.sql;
      sql.exec(
        "INSERT INTO projects (id, name) VALUES (?, ?)",
        projectId,
        "Preserved through payload cutover",
      );
      sql.exec(
        `INSERT INTO sync_ops (sync_key, payload_json, recorded_at)
         VALUES (?, ?, ?)`,
        JSON.stringify(["entity", "projects", projectId]),
        JSON.stringify({ entity: "projects", key: [projectId] }),
        "2026-07-14T00:00:00.000Z",
      );
      sql.exec(
        "UPDATE sync_meta SET value = ? WHERE key = 'sync_generation'",
        OLD_GENERATION,
      );
      sql.exec(
        `INSERT INTO sync_meta (key, value) VALUES ('entity_baseline_state', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        JSON.stringify({ status: "complete" }),
      );
      sql.exec(
        "DELETE FROM _migrations WHERE id = '0006_canonical_sync_payload'",
      );

      ensureUserSqlCurrent(sql);
    });

    expect(
      (await stub.query("SELECT name FROM projects WHERE id = ?", [projectId]))
        .rows,
    ).toEqual([["Preserved through payload cutover"]]);
    expect((await stub.query("SELECT COUNT(*) FROM sync_ops")).rows).toEqual([
      [0],
    ]);
    expect(
      (
        await stub.query(
          "SELECT COUNT(*) FROM sync_meta WHERE key = 'entity_baseline_state'",
        )
      ).rows,
    ).toEqual([[0]]);
    expect(
      (
        await stub.query(
          "SELECT value FROM sync_meta WHERE key = 'schema_version'",
        )
      ).rows,
    ).toEqual([[LOCAL_DB_SCHEMA_VERSION]]);
    const generation = (
      await stub.query(
        "SELECT value FROM sync_meta WHERE key = 'sync_generation'",
      )
    ).rows[0]?.[0];
    expect(generation).toMatch(/^[0-9a-f]{32}$/);
    expect(generation).not.toBe(OLD_GENERATION);

    const headers = {
      "content-type": "application/json",
      "x-liaoran-user-id": userId,
    };
    const future = EntityPullResponseSchema.parse(
      await (
        await stub.fetch(
          new Request(
            `http://user-data/sync/pull?since=1&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
            { headers },
          ),
        )
      ).json(),
    );
    expect(future).toEqual({
      mode: "bootstrap_required",
      generation,
      head: 0,
    });

    const baseline = EntityPullResponseSchema.parse(
      await (
        await stub.fetch(
          new Request(
            `http://user-data/sync/pull?since=0&schemaVersion=${LOCAL_DB_SCHEMA_VERSION}`,
            { headers },
          ),
        )
      ).json(),
    );
    expect(baseline.mode).toBe("diff");
    if (baseline.mode !== "diff") throw new Error("expected diff");
    expect(baseline.generation).toBe(generation);
    expect(baseline.changes).toHaveLength(1);
    expect(baseline.changes[0]?.change).toMatchObject({
      op: "put",
      entity: "projects",
      row: { id: projectId, name: "Preserved through payload cutover" },
    });
    const payload = await stub.query(
      "SELECT payload_json FROM sync_ops WHERE sync_key = ?",
      [JSON.stringify(["entity", "projects", projectId])],
    );
    expect(JSON.parse(payload.rows[0]?.[0] as string)).toEqual(
      baseline.changes[0]?.change,
    );
  });
});
