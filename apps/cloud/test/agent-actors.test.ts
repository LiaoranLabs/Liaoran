import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/user/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb } from "../src/lib/user-db";
import { provisionUser } from "../src/lib/provision";
import {
  listAgents,
  updateAgent,
} from "../src/services/agent";
import {
  getUserBotStatus,
  getUserNameAndBotStatus,
} from "../src/services/comment";

async function createProvisionedUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Human Agent",
  });
  const db = await getUserDb(userId, userData);
  return { db, userId };
}

describe("agent actors", () => {
  it("keeps human actors in agents without making them runnable AI agents", async () => {
    const { db, userId } = await createProvisionedUserDb();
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
    await expect(getUserBotStatus(db, userId)).resolves.toEqual({ isBot: 0 });
    await expect(getUserBotStatus(db, aiAgentId)).resolves.toEqual({ isBot: 1 });
    await expect(getUserNameAndBotStatus(db, userId)).resolves.toEqual({
      name: "Human Agent",
      isBot: 0,
    });
    await expect(getUserNameAndBotStatus(db, aiAgentId)).resolves.toEqual({
      name: "Planner",
      isBot: 1,
    });
  });

  it("scrubs historical provider/model keys on every agent update", async () => {
    const { db } = await createProvisionedUserDb();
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

    const updated = await updateAgent(db, agentId, {
      name: "Updated Agent",
    });

    expect(updated?.botConfig).not.toHaveProperty("provider");
    expect(updated?.botConfig).not.toHaveProperty("model");
    expect(updated?.botConfig).not.toHaveProperty("ollamaBaseUrl");
    const stored = (await db.select().from(schema.agents)).find(
      (agent) => agent.id === agentId,
    );
    const rawConfig = JSON.parse(stored?.botConfig ?? "null") as Record<
      string,
      unknown
    >;
    expect(rawConfig).not.toHaveProperty("provider");
    expect(rawConfig).not.toHaveProperty("model");
    expect(rawConfig).not.toHaveProperty("ollamaBaseUrl");
    expect(rawConfig).toMatchObject({ persona: "custom" });
  });
});
