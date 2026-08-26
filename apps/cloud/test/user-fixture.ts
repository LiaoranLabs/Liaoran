import { env } from "cloudflare:test";

import { provisionUser } from "../src/lib/provision";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import type { UserDataManager } from "../src/lib/user-data-manager";
import * as agentService from "../src/services/agent";

export interface TestUser {
  userId: string;
  userData: UserDataManager;
  db: UserDb;
}


export async function provisionTestUser(name = "Test User"): Promise<TestUser> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name,
  });
  const db = await getUserDb(userId, userData);
  return { userId, userData, db };
}

export async function getProvisionedLiaoran(db: UserDb) {
  const [liaoran] = await agentService.listAgents(db, { persona: "liaoran" });
  if (!liaoran) throw new Error("Liaoran was not provisioned");
  return liaoran;
}
