import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/with-auth", () => ({
  withAuthedUserDb: async (
    _context: unknown,
    callback: (user: { id: string }, db: unknown) => Promise<Response>,
  ) => callback({ id: "agent-policy-user" }, {}),
}));

vi.mock("../src/services/agent", () => ({
  createAgent: vi.fn(),
  getAgent: vi.fn(),
  updateAgent: vi.fn(),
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
    {
      method: "POST",
      path: "/",
      body: {
        name: "Attacker-selected Agent",
        persona: "developer",
        provider: "openai",
        model: "attacker-model",
        ollamaBaseUrl: "http://attacker.invalid:11434",
      },
      service: "createAgent" as const,
    },
    {
      method: "PATCH",
      path: "/agent-1",
      body: {
        provider: "openai",
        model: "attacker-model",
        ollamaBaseUrl: "http://attacker.invalid:11434",
      },
      service: "updateAgent" as const,
    },
  ])(
    "rejects provider fields before $method agent persistence",
    async ({ method, path, body, service }) => {
      const response = await agentsRouter.request(
        `https://example.test${path}`,
        {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        {} as Env,
      );

      expect(response.status).toBe(400);
      expect(agentService[service]).not.toHaveBeenCalled();
    },
  );
});
