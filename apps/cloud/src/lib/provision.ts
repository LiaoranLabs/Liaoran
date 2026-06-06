import { drizzle } from "drizzle-orm/d1";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import * as control from "../db/control/schema";
import * as userSchema from "../db/user/schema";
import * as agentService from "../services/agent";
import { createDefaultFreeEntitlement } from "./billing/entitlements";
import type { D1Manager } from "./d1-manager";
import { log } from "./log";
import { DEFAULT_PERSONAS } from "./personas";
import { ensureUserDbCurrent } from "./user-migrations";

export type ProvisionInput = {
  userId: string;
  email: string;
  name: string;
};

export type ProvisionResult = {
  userId: string;
  databaseId: string;
  databaseName: string;
};

// Provisions a brand-new per-user D1 for an authenticated user.
// In step 5 this becomes a Better-Auth signup hook; for now it's a
// standalone admin endpoint that also creates the user row so the
// FK from user_databases → user holds.
export async function provisionUser(
  controlDb: D1Database,
  d1: D1Manager,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const databaseName = `liaoran-user-${input.userId}`;
  const db = drizzle(controlDb, { schema: control });
  const now = new Date();

  await db
    .insert(control.user)
    .values({
      id: input.userId,
      email: input.email,
      name: input.name,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();

  await createDefaultFreeEntitlement(controlDb, input.userId, now);

  const { databaseId } = await d1.create(databaseName);

  // Apply the user-schema via the migration runner so the new DB has
  // a populated _migrations row from the start (matches the contract
  // getUserDb expects; no bootstrap path needed for fresh provisions).
  await ensureUserDbCurrent(d1, databaseId);

  // onConflictDoNothing so two concurrent first requests for the same new
  // user (an SPA fires several protected calls at once on first load) don't
  // collide on the userId primary key and 500 the loser. The loser's
  // freshly-created D1 is then orphaned — with-auth re-reads the winning row
  // via getUserDb, so the request still succeeds — which is a cost leak to
  // reclaim once provisioning moves behind a serialized signup hook.
  await db
    .insert(control.userDatabases)
    .values({
      userId: input.userId,
      databaseId,
      databaseName,
      createdAt: now,
    })
    .onConflictDoNothing();

  // Seed a Liaoran agent so a brand-new user has a teammate ready to
  // chat the moment they land in the app — matches the "team of one"
  // framing where the Clarify/triage flow assumes a Liaoran exists.
  // Best-effort: if seeding fails the rest of provisioning still
  // succeeds and the user can hit Settings → Agents → Add to recover.
  try {
    const userDb = proxyDrizzle(
      async (sql, params, method) => {
        const { rows } = await d1.query(databaseId, sql, params);
        if (method === "get") return { rows: rows[0] ?? [] };
        return { rows };
      },
      { schema: userSchema },
    );
    const liaoran = DEFAULT_PERSONAS.liaoran;
    if (liaoran) {
      await agentService.createAgent(userDb, {
        name: liaoran.persona,
        persona: "liaoran",
        systemPrompt: liaoran.systemPrompt,
        tools: liaoran.tools,
      });
    }
  } catch (err) {
    log.warn("provisionUser", "Liaoran agent seed failed", {
      userId: input.userId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return { userId: input.userId, databaseId, databaseName };
}
