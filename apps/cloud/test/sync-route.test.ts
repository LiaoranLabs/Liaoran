import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { syncRouter } from "../src/routes/sync";

vi.mock("../src/lib/auth", () => ({
  getAuthedUser: vi.fn(async () => ({ id: "user-sync-route" })),
}));

function createEnv() {
  const calls: Request[] = [];
  const stub = {
    fetch: vi.fn(async (request: Request) => {
      calls.push(request);
      return Response.json({
        ok: true,
        proxied: new URL(request.url).pathname,
      });
    }),
  };
  const namespace = {
    idFromName: vi.fn((name: string) => `id:${name}`),
    get: vi.fn(() => stub),
  };
  return {
    calls,
    env: { UserData: namespace } as unknown as Env,
    namespace,
    stub,
  };
}

describe("syncRouter", () => {
  it("proxies authenticated push to the user's UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env, namespace } = createEnv();

    const res = await app.request(
      "/api/sync/push",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ schemaVersion: "6", changes: [] }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(namespace.idFromName).toHaveBeenCalledWith("user-sync-route");
    expect(calls[0]?.headers.get("x-liaoran-user-id")).toBe(
      "user-sync-route",
    );
    expect(new URL(calls[0]?.url ?? "").pathname).toBe("/sync/push");
  });

  it("rejects an oversized push before forwarding it to UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/push",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(1_000_001),
      },
      env,
    );

    expect(res.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("proxies pull with since to the user's UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/pull?since=7&schemaVersion=6",
      {},
      env,
    );

    expect(res.status).toBe(200);
    const url = new URL(calls[0]?.url ?? "");
    expect(url.pathname).toBe("/sync/pull");
    expect(url.searchParams.get("since")).toBe("7");
    expect(url.searchParams.get("schemaVersion")).toBe("6");
    expect(calls[0]?.headers.get("x-liaoran-user-id")).toBe(
      "user-sync-route",
    );
  });

  it("proxies bootstrap to the user's UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/bootstrap?schemaVersion=6",
      {},
      env,
    );

    expect(res.status).toBe(200);
    const url = new URL(calls[0]?.url ?? "");
    expect(url.pathname).toBe("/sync/bootstrap");
    expect(url.searchParams.get("schemaVersion")).toBe("6");
    expect(calls[0]?.headers.get("x-liaoran-user-id")).toBe(
      "user-sync-route",
    );
  });

  it("does not expose the removed SQL bootstrap dump route", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/bootstrap/dump?key=sync%3Abootstrap%3Adump%3A0%3Aabc",
      {},
      env,
    );

    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});
