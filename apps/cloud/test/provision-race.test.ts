import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/user/schema";
import { provisionUser } from "../src/lib/provision";
import { deriveStableEntityId } from "../src/lib/stable-entity-id";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb } from "../src/lib/user-db";
import { listAgents } from "../src/services/agent";

describe("default agent provisioning", () => {
  it("converges concurrent interactive provisioning on one Liaoran", async () => {
    const userId = crypto.randomUUID();
    const userData = getUserDataManager(env);
    const input = {
      userId,
      email: `${userId}@test.local`,
      name: "Concurrent Provisioning",
      onboardingLocale: "en" as const,
    };

    await Promise.all(
      Array.from({ length: 8 }, () =>
        provisionUser(env.liaoran_control, userData, input),
      ),
    );

    const db = await getUserDb(userId, userData);
    const agents = await listAgents(db, { persona: "liaoran" });
    const expectedId = await deriveStableEntityId(
      "default-agent",
      userId,
      "liaoran",
    );

    expect(agents).toHaveLength(1);
    expect(agents[0]?.id).toBe(expectedId);

    const tasks = await db.select().from(schema.tasks);
    expect(tasks).toHaveLength(2);
    expect(tasks.filter((task) => task.assigneeId === expectedId)).toHaveLength(
      1,
    );
  });
});
