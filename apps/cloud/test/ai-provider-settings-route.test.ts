import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/with-auth", () => ({
  withAuthedTenantDb: async (
    _context: unknown,
    callback: (user: { id: string }, db: unknown) => Promise<Response>,
  ) => callback({ id: "provider-policy-user" }, {}),
}));

import { aiRouter } from "../src/routes/ai";

const routeEnv = {
  AI_PROVIDER: JSON.stringify({
    normal: {
      provider: "openrouter",
      model: "server-model",
      baseUrl: "https://server-provider.example/v1",
      apiKey: "server-key",
    },
  }),
} as unknown as Env;

const managedError = {
  error: "AI providers are configured by the deployment",
  code: "provider_config_managed",
};

describe("server-managed provider routes", () => {
  it("does not expose legacy UserData provider settings", async () => {
    const response = await aiRouter.request(
      "https://example.test/provider-settings",
      {},
      routeEnv,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({});
  });

  it.each(["PUT", "DELETE"])(
    "rejects %s provider-setting mutations",
    async (method) => {
      const response = await aiRouter.request(
        "https://example.test/provider-settings/openrouter",
        {
          method,
          headers: { "content-type": "application/json" },
          body:
            method === "PUT"
              ? JSON.stringify({
                  baseUrl: "https://user-selected.example/v1",
                  apiKey: "user-key",
                })
              : undefined,
        },
        routeEnv,
      );

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual(managedError);
    },
  );

  it("rejects catalog access for a provider other than AI_PROVIDER", async () => {
    const response = await aiRouter.request(
      "https://example.test/providers/openai/models",
      {},
      routeEnv,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(managedError);
  });

  it("returns service unavailable when server provider config is incomplete", async () => {
    const response = await aiRouter.request(
      "https://example.test/providers/openrouter/models",
      {},
      {
        ...routeEnv,
        AI_PROVIDER: JSON.stringify({
          normal: {
            provider: "openrouter",
            model: "server-model",
          },
        }),
      } as Env,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error:
        "AI_PROVIDER is not fully configured on the server. Contact the deployment administrator.",
      code: "provider_not_configured",
    });
  });
});
