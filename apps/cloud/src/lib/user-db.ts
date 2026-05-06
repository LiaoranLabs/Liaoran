import { eq } from "drizzle-orm";
import { drizzle as d1Drizzle } from "drizzle-orm/d1";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as control from "../db/control/schema";
import * as userSchema from "../db/user/schema";
import type { D1Manager } from "./d1-manager";
import { ensureUserDbCurrent } from "./user-migrations";

export class UserNotProvisionedError extends Error {
  constructor(public userId: string) {
    super(`user ${userId} has no provisioned database`);
    this.name = "UserNotProvisionedError";
  }
}

// Module-level cache of user DBs known to be migration-current within
// this worker isolate. Survives across requests; cold-start cost is one
// schema-version check per user per isolate.
const migratedDbs = new Set<string>();

async function ensureMigratedOnce(
  d1: D1Manager,
  databaseId: string,
): Promise<void> {
  if (migratedDbs.has(databaseId)) return;
  await ensureUserDbCurrent(d1, databaseId);
  migratedDbs.add(databaseId);
}

// Routes a request to the authenticated user's D1 by looking up the
// userId → database_id mapping in the control plane, then constructing
// a Drizzle client whose transport is the injected D1Manager. The
// manager hides whether the underlying DB is a real Cloudflare D1 or
// a LocalD1Vault Durable Object — same Drizzle surface either way.
// Migration runner fires once per isolate per database to bring the
// DB to the latest schema.
export async function getUserDb(
  userId: string,
  controlDb: D1Database,
  d1: D1Manager,
) {
  const ctrl = d1Drizzle(controlDb, { schema: control });
  const [row] = await ctrl
    .select({ databaseId: control.userDatabases.databaseId })
    .from(control.userDatabases)
    .where(eq(control.userDatabases.userId, userId))
    .limit(1);

  if (!row) throw new UserNotProvisionedError(userId);
  const databaseId = row.databaseId;

  await ensureMigratedOnce(d1, databaseId);

  return proxyDrizzle(
    async (sql, params, method) => {
      const { rows } = await d1.query(databaseId, sql, params);
      if (method === "get") return { rows: rows[0] ?? [] };
      return { rows };
    },
    { schema: userSchema },
  );
}
