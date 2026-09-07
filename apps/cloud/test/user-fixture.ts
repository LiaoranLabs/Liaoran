import { env } from "cloudflare:test";

import { provisionUser } from "../src/lib/provision";

import { getTenantDb, type DatabaseEnv, type TenantDb } from "../src/db";
import * as agentService from "../src/services/agent";

export interface TestUser {
  userId: string;
  userData: DatabaseEnv;
  db: TenantDb;
}

export async function provisionTestUser(name = "Test User"): Promise<TestUser> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name,
  });
  const db = await getTenantDb(userId, userData);
  return { userId, userData, db };
}

export async function getProvisionedLiaoran(db: TenantDb) {
  const [liaoran] = await agentService.listAgents(db, { persona: "liaoran" });
  if (!liaoran) throw new Error("Liaoran was not provisioned");
  return liaoran;
}
