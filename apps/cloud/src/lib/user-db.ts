import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as userSchema from "../db/user/schema";
import type { UserDataManager } from "./user-data-manager";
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

// Module-level cache of user DBs known to be migration-current within
// this worker isolate. Survives across requests; cold-start cost is one
// schema-version check per user per isolate.
//
// ISOLATE-WIDE INVARIANT: this Set holds idempotent process-wide
// knowledge ("the schema for this UserData id is at the latest version")
// — it MUST NOT be keyed by anything request-scoped (userId, request
// id, session). The only key is `userDataId`, and `ensureUserDbCurrent`
// is idempotent at the SQL level (`INSERT OR IGNORE` against the
// `_migrations` table), so a second isolate hitting the same DB just
// re-confirms what's already there. Re-keying this off the request
// would create the "Cannot perform I/O on behalf of a different
// request" footgun the Workers runtime warns about.
const migratedDbs = new Set<string>();
const migratingDbs = new Map<string, Promise<void>>();

async function ensureMigratedOnce(
  userData: UserDataManager,
  userDataId: string,
): Promise<void> {
  if (migratedDbs.has(userDataId)) return;
  const existing = migratingDbs.get(userDataId);
  if (existing) {
    await existing;
    return;
  }
  const migration = ensureUserDbCurrent(userData, userDataId)
    .then(() => {
      migratedDbs.add(userDataId);
    })
    .finally(() => {
      migratingDbs.delete(userDataId);
    });
  migratingDbs.set(userDataId, migration);
  await migration;
}

function createUserDbForUserDataId(
  userData: UserDataManager,
  userDataId: string,
): UserDb {
  return proxyDrizzle(
    async (sql, params, method) => {
      const { rows } = await userData.query(userDataId, sql, params);
      if (method === "get") return { rows: rows[0] ?? [] };
      return { rows };
    },
    { schema: userSchema },
  );
}

export async function getUserDbByUserDataId(
  userData: UserDataManager,
  userDataId: string,
): Promise<UserDb> {
  await ensureMigratedOnce(userData, userDataId);
  return createUserDbForUserDataId(userData, userDataId);
}

// Routes a request to the authenticated user's UserData DO SQLite.
// The storage key is the stable user id; access tokens and control-plane
// metadata never choose a different user-data store.
export async function getUserDb(
  userId: string,
  userData: UserDataManager,
) {
  return getUserDbByUserDataId(userData, userId);
}
