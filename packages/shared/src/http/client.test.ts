import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHttpClient } from "./client.ts";

describe("createHttpClient", () => {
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
