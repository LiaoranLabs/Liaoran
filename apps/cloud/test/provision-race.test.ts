import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import * as schema from "../src/db/schema/tenant";
import { ensureLoginProvisioned, provisionUser } from "../src/lib/provision";
import { deriveStableEntityId } from "../src/lib/stable-entity-id";

import { getTenantDb } from "../src/db";
import { listAgents } from "../src/services/agent";
import * as taskService from "../src/services/task";

describe("default agent provisioning", () => {
  it("leaves seeded accounts alone at login", async () => {
    const userId = crypto.randomUUID();
    const userData = env;
    const input = {
      userId,
      email: `${userId}@test.local`,
      name: "Steady User",
    };
    await provisionUser(userData, input);
    const db = await getTenantDb(userId, userData);
    const task = await taskService.createTask(db, { title: "Keep me" });

    await ensureLoginProvisioned(userData, input);

    const tasks = await taskService.listTasks(db);
    expect(tasks.map((task) => task.id)).toEqual([task.id]);
  });

  it("converges concurrent interactive provisioning on one Liaoran", async () => {
    const userId = crypto.randomUUID();
    const userData = env;
    const input = {
      userId,
      email: `${userId}@test.local`,
      name: "Concurrent Provisioning",
      onboardingLocale: "en" as const,
    };

    await Promise.all(
      Array.from({ length: 8 }, () => provisionUser(userData, input)),
    );

    const db = await getTenantDb(userId, userData);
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
