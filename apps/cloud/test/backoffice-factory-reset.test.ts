import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { wipeUserDataObject } from "../src/lib/backoffice/user-dos";
import { ensureLoginProvisioned, provisionUser } from "../src/lib/provision";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb } from "../src/lib/user-db";
import * as agentService from "../src/services/agent";
import * as taskService from "../src/services/task";

describe("backoffice wipe → factory reset on next sign-in", () => {
  it("reseeds a wiped account at the next login", async () => {
    const userId = crypto.randomUUID();
    const email = `${userId}@test.local`;
    const userData = getUserDataManager(env);
    await provisionUser(env.liaoran_control, userData, {
      userId,
      email,
      name: "Reset User",
    });
    const db = await getUserDb(userId, userData);
    await taskService.createTask(db, { title: "Doomed task" });

    const wiped = await wipeUserDataObject({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      userId,
    });
    expect(wiped).toEqual({ wiped: true });

    // Next sign-in: the empty store is the signal; factory seeds return.
    await ensureLoginProvisioned(env.liaoran_control, userData, {
      userId,
      email,
      name: "Reset User",
    });
    const freshDb = await getUserDb(userId, userData);
    expect(await taskService.listTasks(freshDb)).toHaveLength(0);
    const liaoran = await agentService.listAgents(freshDb, {
      persona: "liaoran",
    });
    expect(liaoran).toHaveLength(1);
  });

  it("leaves seeded accounts alone at login", async () => {
    const userId = crypto.randomUUID();
    const email = `${userId}@test.local`;
    const userData = getUserDataManager(env);
    await provisionUser(env.liaoran_control, userData, {
      userId,
      email,
      name: "Steady User",
    });
    const db = await getUserDb(userId, userData);
    const task = await taskService.createTask(db, { title: "Keep me" });

    await ensureLoginProvisioned(env.liaoran_control, userData, {
      userId,
      email,
      name: "Steady User",
    });
    const tasks = await taskService.listTasks(db);
    expect(tasks.map((t: { id: string }) => t.id)).toEqual([task.id]);
  });

  it("refuses to wipe unknown users", async () => {
    const wiped = await wipeUserDataObject({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      userId: crypto.randomUUID(),
    });
    expect(wiped).toEqual({ wiped: false, reason: "unknown user" });
  });
});
