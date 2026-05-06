import { eq } from "drizzle-orm";
import { drizzle as d1Drizzle } from "drizzle-orm/d1";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as control from "../db/control/schema";
import * as userSchema from "../db/user/schema";
import { type CfApiEnv, queryD1 } from "./cf-api";

export class UserNotProvisionedError extends Error {
  constructor(public userId: string) {
    super(`user ${userId} has no provisioned database`);
    this.name = "UserNotProvisionedError";
  }
}

// Routes a request to the authenticated user's D1 by looking up the
// userId → database_id mapping in the control plane, then constructing
// a Drizzle client whose transport is D1's REST API. No static binding
// needed; the database_id alone is enough to address any D1 in the
// account via the same CF_API_TOKEN.
export async function getUserDb(
  userId: string,
  controlDb: D1Database,
  cf: CfApiEnv,
) {
  const ctrl = d1Drizzle(controlDb, { schema: control });
  const [row] = await ctrl
    .select({ databaseId: control.userDatabases.databaseId })
    .from(control.userDatabases)
    .where(eq(control.userDatabases.userId, userId))
    .limit(1);

  if (!row) throw new UserNotProvisionedError(userId);
  const databaseId = row.databaseId;

  return proxyDrizzle(
    async (sql, params, method) => {
      const { rows } = await queryD1(cf, databaseId, sql, params);
      if (method === "get") return { rows: rows[0] ?? [] };
      return { rows };
    },
    { schema: userSchema },
  );
}
