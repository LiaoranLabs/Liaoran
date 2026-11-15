import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHttpClient } from "./client.ts";

describe("createHttpClient", () => {
  it("keeps the captured space when configuration and auth retry headers change", async () => {
    const headers = new Headers({ "X-Liaoran-Space": "org-a" });
    const requests: Array<string | null> = [];
    let token = "expired";
    const client = createHttpClient({
      baseUrl: "https://api.test",
      headers,
      requestInterceptor: (init) => ({
        ...init,
        headers: {
          ...init.headers,
          "X-Liaoran-Space": "org-b",
          Authorization: token,
        },
      }),
      on401: () => {
        token = "fresh";
        return true;
      },
      fetchImpl: async (_input, init) => {
        requests.push(new Headers(init?.headers).get("X-Liaoran-Space"));
        return Response.json({}, { status: token === "expired" ? 401 : 200 });
      },
    });
    headers.set("X-Liaoran-Space", "org-c");
    await client.post("/sync/mutate", {});
    assert.deepEqual(requests, ["org-a", "org-a"]);
  });

  it("rejects writes after a role downgrade during authentication refresh", async () => {
    let readOnly = false;
    let requests = 0;
    const client = createHttpClient({
      baseUrl: "https://api.test",
      readOnly: () => readOnly,
      on401: () => {
        readOnly = true;
        return true;
      },
      fetchImpl: async () => {
        requests++;
        return Response.json({}, { status: 401 });
      },
    });
    await assert.rejects(client.patch("/tasks/task", { title: "change" }), {
      status: 403,
    });
    assert.equal(requests, 1);
  });

  it("allows reads and blocks every mutation in a viewer space", async () => {
    const requests: string[] = [];
    const client = createHttpClient({
      baseUrl: "https://api.test",
      readOnly: true,
      fetchImpl: async (_input, init) => {
        requests.push(init?.method ?? "GET");
        return Response.json({});
      },
    });
    await client.get("/tasks");
    for (const send of [client.post, client.patch, client.put, client.delete])
      await assert.rejects(send("/tasks", {}), { status: 403 });
    assert.deepEqual(requests, ["GET"]);
  });

  it("sends requests with signals that do not implement throwIfAborted", async () => {
    const controller = new AbortController();
    Object.defineProperty(controller.signal, "throwIfAborted", {
      value: undefined,
    });
    const client = createHttpClient({
      baseUrl: "https://api.test",
      fetchImpl: async (_input, init) => {
        assert.equal(init?.signal, controller.signal);
        return new Response('{"id":"verified-user"}');
      },
    });
    assert.deepEqual(await client.get("/users/me", controller.signal), {
      id: "verified-user",
    });
    controller.abort();
    await assert.rejects(client.get("/users/me", controller.signal), {
      name: "AbortError",
    });
  });

  it("never retries an old owner's JSON mutation after stop interrupts a delayed 401 refresh", async () => {
    let releaseRefresh!: () => void;
    let startRefresh!: () => void;
    const started = new Promise<void>((resolve) => {
      startRefresh = resolve;
    });
    const refresh = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const controller = new AbortController();
    let owner = "A";
    const requests: string[] = [];
    const client = createHttpClient({
      baseUrl: "https://api.test",
      requestInterceptor: (init) => ({
        ...init,
        headers: { ...init.headers, Authorization: owner },
      }),
      on401: async (signal) => {
        assert.equal(signal, controller.signal);
        startRefresh();
        await refresh;
        return true;
      },
      fetchImpl: async (_input, init) => {
        requests.push(new Headers(init?.headers).get("Authorization")!);
        return new Response("{}", {
          status: requests.length === 1 ? 401 : 200,
        });
      },
    });
    const oldMutation = client.post(
      "/sync/mutate",
      { privateData: "owner A" },
      controller.signal,
    );
    await started;
    controller.abort(new Error("sync stopped"));
    owner = "B";
    releaseRefresh();
    await assert.rejects(oldMutation, /sync stopped/);
    assert.deepEqual(requests, ["A"]);
  });

  it("forwards cancellation through every HTTP method", async () => {
    const controller = new AbortController();
    const methods: string[] = [];
    const client = createHttpClient({
      baseUrl: "https://api.test",
      fetchImpl: async (_input, init) => {
        assert.equal(init?.signal, controller.signal);
        methods.push(init?.method ?? "GET");
        return new Response("{}");
      },
    });
    await client.get("/data", controller.signal);
    await client.getText!("/data", controller.signal);
    await client.post("/data", {}, controller.signal);
    await client.patch("/data", {}, controller.signal);
    await client.put("/data", {}, controller.signal);
    await client.delete("/data", {}, controller.signal);
    assert.deepEqual(methods, ["GET", "GET", "POST", "PATCH", "PUT", "DELETE"]);
  });

  it("returns an unread streaming response through the normal auth retry pipeline", async () => {
    const encoder = new TextEncoder();
    const calls: string[] = [];
    const controller = new AbortController();
    let token = "expired";
    let cancelledUnauthorized = false;
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>(
      {
        start(output) {
          streamController = output;
        },
      },
      { highWaterMark: 0 },
    );
    const response = new Response(body, {
      headers: { "Content-Type": "application/x-ndjson" },
    });
    const client = createHttpClient({
      baseUrl: "https://api.test",
      requestInterceptor: (init) => ({
        ...init,
        headers: { ...init.headers, Authorization: token },
      }),
      on401: async () => {
        token = "fresh";
        return true;
      },
      fetchImpl: async (_input, init) => {
        assert.equal(init?.signal, controller.signal);
        calls.push(new Headers(init?.headers).get("Authorization")!);
        return token === "expired"
          ? new Response(
              new ReadableStream({
                cancel() {
                  cancelledUnauthorized = true;
                },
              }),
              { status: 401 },
            )
          : response;
      },
    });
    const result = await client.getStream!(
      "/sync/bootstrap",
      controller.signal,
    );
    assert.equal(result, response);
    assert.equal(result.bodyUsed, false);
    assert.equal(cancelledUnauthorized, true);
    assert.deepEqual(calls, ["expired", "fresh"]);
    const reader = result.body!.getReader();
    const read = reader.read();
    streamController.enqueue(encoder.encode('{"model":"tasks"}\n'));
    assert.equal(
      new TextDecoder().decode((await read).value),
      '{"model":"tasks"}\n',
    );
    await reader.cancel();
  });

  it("does not fetch when a streaming request is aborted inside an async interceptor", async () => {
    const controller = new AbortController();
    let fetched = false;
    const client = createHttpClient({
      baseUrl: "https://api.test",
      requestInterceptor: async (init) => {
        controller.abort(new Error("account changed"));
        return init;
      },
      fetchImpl: async () => {
        fetched = true;
        return new Response();
      },
    });
    await assert.rejects(
      client.getStream!("/sync/bootstrap", controller.signal),
      /account changed/,
    );
    assert.equal(fetched, false);
  });

  it("passes streaming cancellation to authentication refresh and does not retry after stop", async () => {
    const controller = new AbortController();
    let requests = 0;
    const client = createHttpClient({
      baseUrl: "https://api.test",
      fetchImpl: async () => {
        requests += 1;
        return new Response("{}", { status: 401 });
      },
      on401: async (signal) => {
        assert.equal(signal, controller.signal);
        controller.abort(new Error("sync stopped during refresh"));
        return true;
      },
    });
    await assert.rejects(
      client.getStream!("/sync/bootstrap", controller.signal),
      /sync stopped during refresh/,
    );
    assert.equal(requests, 1);
  });

  it("refreshes auth once and retries the original request after a 401", async () => {
    const calls: Array<{ authorization: string | null; path: string }> = [];
    let token = "expired";
    const client = createHttpClient({
      baseUrl: "https://api.test",
      fetchImpl: async (input, init) => {
        calls.push({
          authorization: new Headers(init?.headers).get("Authorization"),
          path: String(input),
        });
        if (token === "expired") {
          return new Response(JSON.stringify({ error: "expired" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
      requestInterceptor: (init) => ({
        ...init,
        headers: {
          ...init.headers,
          Authorization: `Bearer ${token}`,
        },
      }),
      on401: async () => {
        token = "fresh";
        return true;
      },
    });

    const result = await client.get<{ ok: true }>("/tasks");

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls, [
      {
        authorization: "Bearer expired",
        path: "https://api.test/tasks",
      },
      {
        authorization: "Bearer fresh",
        path: "https://api.test/tasks",
      },
    ]);
  });

  it("sends a JSON body with DELETE when data is provided", async () => {
    let captured: RequestInit | undefined;
    const client = createHttpClient({
      baseUrl: "https://api.test",
      fetchImpl: async (_input, init) => {
        captured = init;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    await client.delete<{ ok: true }>(
      "/backoffice/users/u1/entitlement-override",
      {
        reason: "support correction",
      },
    );

    assert.equal(captured?.method, "DELETE");
    assert.equal(
      captured?.body,
      JSON.stringify({ reason: "support correction" }),
    );
  });
});
