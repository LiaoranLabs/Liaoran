import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/with-auth", () => ({
  withAuthedTenantDb: async (
    _context: unknown,
    callback: (user: { id: string }, db: unknown) => Promise<Response>,
  ) => callback({ id: "agent-policy-user" }, {}),
}));

vi.mock("../src/services/agent", () => ({
  getAgent: vi.fn(),
}));

vi.mock("../src/services/agent-task", () => ({
  findOpenChatForAgent: vi.fn(),
}));

import { agentsRouter } from "../src/routes/agents";
import * as agentService from "../src/services/agent";
import * as agentTaskService from "../src/services/agent-task";

describe("agent route provider policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects reopening an existing chat when AI_PROVIDER is unavailable", async () => {
    vi.mocked(agentService.getAgent).mockResolvedValue({
      id: "agent-1",
      name: "Agent",
      avatarUrl: null,
      botConfig: {
        persona: "developer",
        provider: "openai",
        model: "historical-model",
      },
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    vi.mocked(agentTaskService.findOpenChatForAgent).mockResolvedValue({
      id: "existing-chat",
    } as never);

    const response = await agentsRouter.request(
      "https://example.test/agent-1/chats",
      { method: "POST" },
      {} as Env,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error:
        "AI_PROVIDER is not fully configured on the server. Contact the deployment administrator.",
      code: "provider_not_configured",
    });
    expect(agentTaskService.findOpenChatForAgent).not.toHaveBeenCalled();
  });

  it.each([
    { method: "POST", path: "/" },
    { method: "PATCH", path: "/agent-1" },
    { method: "DELETE", path: "/agent-1" },
  ])(
    "has no $method agent-management route (single-secretary cleanup)",
    async ({ method, path }) => {
      // Create/update/delete were removed outright — attacker-supplied
      // provider/model fields can't reach persistence because nothing
      // is listening. The read-side strip (parseBotConfig) is covered
      // by agent-actors.test.ts.
      const response = await agentsRouter.request(
        `https://example.test${path}`,
        { method },
        {} as Env,
      );
      expect(response.status).toBe(404);
    },
  );
});
