import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema/tenant";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { getAgent, listAgents } from "../src/services/agent";
import { getUserNameAndBotStatus } from "../src/services/comment";

async function createProvisionedTenantDb() {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Human Agent",
  });
  const db = await getTenantDb(userId, userData);
  return { db, userId };
}

describe("agent actors", () => {
  it("keeps human actors in agents without making them runnable AI agents", async () => {
    const { db, userId } = await createProvisionedTenantDb();
    const aiAgentId = crypto.randomUUID();
    await db.insert(schema.agents).values({
      id: aiAgentId,
      name: "Planner",
      avatarUrl: "agent.png",
      botConfig: JSON.stringify({ persona: "developer" }),
    });

    const allAgents = await listAgents(db, { includeHumans: true });
    const runnableAgents = await listAgents(db);

    expect(allAgents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: userId,
          name: "Human Agent",
          botConfig: null,
        }),
        expect.objectContaining({
          id: aiAgentId,
          name: "Planner",
          botConfig: expect.objectContaining({ persona: "developer" }),
        }),
      ]),
    );
    expect(runnableAgents).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: userId })]),
    );
    expect(runnableAgents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: aiAgentId,
        }),
      ]),
    );
    await expect(getUserNameAndBotStatus(db, userId)).resolves.toEqual({
      name: "Human Agent",
      isBot: 0,
    });
    await expect(getUserNameAndBotStatus(db, aiAgentId)).resolves.toEqual({
      name: "Planner",
      isBot: 1,
    });
  });

  it("scrubs historical provider/model keys on read", async () => {
    // updateAgent (and its lazy write-side scrub) was removed with the
    // agent-management routes — parseBotConfig's read-side strip is the
    // surviving invariant for rows that still carry legacy keys.
    const { db } = await createProvisionedTenantDb();
    const agentId = crypto.randomUUID();
    await db.insert(schema.agents).values({
      id: agentId,
      name: "Historical Agent",
      botConfig: JSON.stringify({
        persona: "custom",
        systemPrompt: "Help",
        tools: [],
        provider: "openai",
        model: "gpt-test",
        ollamaBaseUrl: "http://user-selected.invalid:11434",
      }),
    });

    const loaded = await getAgent(db, agentId);
    expect(loaded?.botConfig).not.toHaveProperty("provider");
    expect(loaded?.botConfig).not.toHaveProperty("model");
    expect(loaded?.botConfig).not.toHaveProperty("ollamaBaseUrl");
    expect(loaded?.botConfig).toMatchObject({ persona: "custom" });
  });
});
