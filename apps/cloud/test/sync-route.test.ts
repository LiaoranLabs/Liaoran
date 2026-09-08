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
  it("proxies authenticated mutations to the user's UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env, namespace } = createEnv();

    const res = await app.request(
      "/api/sync/mutate?schemaHash=10",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          batchId: "atomic-group",
          transactions: [],
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    expect(namespace.idFromName).toHaveBeenCalledWith("user-sync-route");
    expect(calls[0]?.headers.get("x-liaoran-user-id")).toBe("user-sync-route");
    expect(new URL(calls[0]?.url ?? "").pathname).toBe("/sync/mutate");
    expect(new URL(calls[0]!.url).searchParams.get("schemaHash")).toBe("10");
  });

  it("rejects an oversized mutation before forwarding it to UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/mutate",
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

  it("proxies deltas with after and generation to the user's UserData", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/deltas?after=7&schemaHash=10&generation=abc",
      {},
      env,
    );

    expect(res.status).toBe(200);
    const url = new URL(calls[0]?.url ?? "");
    expect(url.pathname).toBe("/sync/deltas");
    expect(url.searchParams.get("after")).toBe("7");
    expect(url.searchParams.get("schemaHash")).toBe("10");
    expect(url.searchParams.get("generation")).toBe("abc");
    expect(calls[0]?.headers.get("x-liaoran-user-id")).toBe("user-sync-route");
  });

  it("proxies bootstrap without exposing a client-selected tenant", async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/sync", syncRouter);
    const { calls, env } = createEnv();

    const res = await app.request(
      "/api/sync/bootstrap?schemaHash=10&userId=other-user",
      {},
      env,
    );

    expect(res.status).toBe(200);
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/sync/bootstrap");
    expect(url.searchParams.get("schemaHash")).toBe("10");
    expect(url.searchParams.has("cursor")).toBe(false);
    expect(url.searchParams.has("userId")).toBe(false);
    expect(calls[0]!.headers.get("x-liaoran-user-id")).toBe("user-sync-route");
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
