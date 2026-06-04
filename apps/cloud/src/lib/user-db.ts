import { eq } from "drizzle-orm";
import { drizzle as d1Drizzle } from "drizzle-orm/d1";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as control from "../db/control/schema";
import * as userSchema from "../db/user/schema";
import type { D1Manager } from "./d1-manager";
import { ensureUserDbCurrent } from "./user-migrations";

/**
 * Drizzle client typed against the per-user schema. Every service /
 * lib helper that touches a user DB takes this as its first argument.
 * Inferred from the proxyDrizzle factory so binding it to a typed
 * schema means consumers get autocomplete + compile-time errors when
 * the schema changes — replaces the old `type Db = any` everywhere.
 */
export type UserDb = ReturnType<
  typeof proxyDrizzle<typeof userSchema>
>;

export class UserNotProvisionedError extends Error {
  constructor(public userId: string) {
    super(`user ${userId} has no provisioned database`);
    this.name = "UserNotProvisionedError";
  }
}

// Module-level cache of user DBs known to be migration-current within
// this worker isolate. Survives across requests; cold-start cost is one
// schema-version check per user per isolate.
//
// ISOLATE-WIDE INVARIANT: this Set holds idempotent process-wide
// knowledge ("the schema for this databaseId is at the latest version")
// — it MUST NOT be keyed by anything request-scoped (userId, request
// id, session). The only key is `databaseId`, and `ensureUserDbCurrent`
// is idempotent at the SQL level (`INSERT OR IGNORE` against the
// `_migrations` table), so a second isolate hitting the same DB just
// re-confirms what's already there. Re-keying this off the request
// would create the "Cannot perform I/O on behalf of a different
// request" footgun the Workers runtime warns about.
const migratedDbs = new Set<string>();
const migratingDbs = new Map<string, Promise<void>>();

async function ensureMigratedOnce(
  d1: D1Manager,
  databaseId: string,
): Promise<void> {
  if (migratedDbs.has(databaseId)) return;
  const existing = migratingDbs.get(databaseId);
  if (existing) {
    await existing;
    return;
  }
  const migration = ensureUserDbCurrent(d1, databaseId)
    .then(() => {
      migratedDbs.add(databaseId);
    })
    .finally(() => {
      migratingDbs.delete(databaseId);
    });
  migratingDbs.set(databaseId, migration);
  await migration;
}

function createUserDbForDatabaseId(d1: D1Manager, databaseId: string): UserDb {
  return proxyDrizzle(
    async (sql, params, method) => {
      const { rows } = await d1.query(databaseId, sql, params);
      if (method === "get") return { rows: rows[0] ?? [] };
      return { rows };
    },
    { schema: userSchema },
  );
}

export async function getUserDbByDatabaseId(
  d1: D1Manager,
  databaseId: string,
): Promise<UserDb> {
  await ensureMigratedOnce(d1, databaseId);
  return createUserDbForDatabaseId(d1, databaseId);
}

export async function getUserDbBinding(
  userId: string,
  controlDb: D1Database,
  d1: D1Manager,
): Promise<{ databaseId: string; db: UserDb }> {
  const ctrl = d1Drizzle(controlDb, { schema: control });
  const [row] = await ctrl
    .select({ databaseId: control.userDatabases.databaseId })
    .from(control.userDatabases)
    .where(eq(control.userDatabases.userId, userId))
    .limit(1);

  if (!row) throw new UserNotProvisionedError(userId);
  return {
    databaseId: row.databaseId,
    db: await getUserDbByDatabaseId(d1, row.databaseId),
  };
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
  return (await getUserDbBinding(userId, controlDb, d1)).db;
}
