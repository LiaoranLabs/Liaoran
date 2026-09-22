import { SYNC_PROTOCOL_VERSION } from "@liaoran/shared";
import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { syncRouter } from "../src/routes/sync";
import { queryTenant } from "./postgres-helpers";
import { fetchSync, fixture, insert, project } from "./sync-test-helpers";

describe("syncRouter", () => {
  it.each([
    ["bootstrap", "GET"],
    ["deltas", "GET"],
    ["mutate", "POST"],
  ])(
    "requires protocol-10 clients to upgrade before %s",
    async (path, method) => {
      const response = await fetchSync(
        crypto.randomUUID(),
        `${path}?schemaHash=10`,
        { method },
      );
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        mode: "upgrade_required",
        requiredSchemaVersion: SYNC_PROTOCOL_VERSION,
      });
    },
  );

  it("commits authenticated mutations in PostgreSQL and returns their receipt", async () => {
    const f = fixture();
    const receipt = await f.accepted([insert("projects", project("p"))]);
    expect(receipt.success).toBe(true);
    expect(receipt.lastSyncId).toBe("1");
    expect(
      (await queryTenant(f.userId, "SELECT id FROM projects")).rows,
    ).toEqual([["p"]]);
  });

  it("rejects oversized and malformed bodies without recording a mutation", async () => {
    const f = fixture();
    const oversized = await f.fetch("mutate", {
      method: "POST",
      body: "x".repeat(1_000_001),
    });
    expect(oversized.status).toBe(413);
    const invalid = await f.fetch("mutate", { method: "POST", body: "{" });
    expect(invalid.status).toBe(400);
    const missing = await f.fetch("mutate", { method: "POST" });
    expect(missing.status).toBe(400);
    expect(
      (await queryTenant(f.userId, "SELECT COUNT(*) FROM sync_batch_receipts"))
        .rows,
    ).toEqual([[0]]);
  });

  it("bounds streamed mutations even without a content-length header", async () => {
    let cancelled = false;
    const response = await fetchSync(crypto.randomUUID(), "mutate", {
      method: "POST",
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(600_000));
        },
        cancel() {
          cancelled = true;
        },
      }),
    });
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
  });

  it("reads deltas from the authenticated tenant, ignoring client-selected ownership", async () => {
    const a = fixture();
    const b = fixture();
    const receipt = await a.accepted([
      insert("projects", project("same", { name: "A" })),
    ]);
    await b.accepted([insert("projects", project("same", { name: "B" }))]);
    const response = await a.fetch(
      `deltas?after=0&generation=${receipt.generation}&userId=${b.userId}`,
      { headers: { "x-liaoran-user-id": b.userId } },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      lastSyncId: receipt.lastSyncId,
      generation: receipt.generation,
      actions: [{ data: { id: "same", name: "A" } }],
    });
  });

  it("streams only the authenticated tenant's bootstrap", async () => {
    const a = fixture();
    const b = fixture();
    await a.accepted([insert("projects", project("a"))]);
    await b.accepted([insert("projects", project("b"))]);
    const response = await a.fetch(`bootstrap?userId=${b.userId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/x-ndjson",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).toContain('"id":"a"');
    expect(body).not.toContain('"id":"b"');
    expect(JSON.parse(body.trim().split("\n").at(-1)!)).toEqual({
      type: "end",
      rowCount: 1,
    });
  });

  it("requires valid authentication and the current protocol before creating metadata", async () => {
    const userId = crypto.randomUUID();
    const unauthorized = await fetchSync(userId, "bootstrap", {
      headers: { authorization: "Bearer invalid", "x-liaoran-user-id": userId },
    });
    expect(unauthorized.status).toBe(401);
    const upgrade = await fetchSync(userId, "bootstrap?schemaHash=old");
    expect(upgrade.status).toBe(426);
    expect(await upgrade.json()).toEqual({
      mode: "upgrade_required",
      requiredSchemaVersion: SYNC_PROTOCOL_VERSION,
    });
    expect(
      (await queryTenant(userId, "SELECT generation FROM sync_tenant_state"))
        .rows,
    ).toEqual([]);
  });

  it("rejects missing authentication and does not expose the old dump route", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const ctx = createExecutionContext();
    expect(
      (await app.request("/api/sync/bootstrap", {}, env, ctx)).status,
    ).toBe(401);
    expect(
      (await app.request("/api/sync/bootstrap/dump", {}, env, ctx)).status,
    ).toBe(404);
    await waitOnExecutionContext(ctx);
  });
});
