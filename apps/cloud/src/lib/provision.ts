import { drizzle } from "drizzle-orm/d1";
import * as control from "../db/control/schema";
import type { D1Manager } from "./d1-manager";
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

  const { databaseId } = await d1.create(databaseName);

  // Apply the user-schema via the migration runner so the new DB has
  // a populated _migrations row from the start (matches the contract
  // getUserDb expects; no bootstrap path needed for fresh provisions).
  await ensureUserDbCurrent(d1, databaseId);

  await db.insert(control.userDatabases).values({
    userId: input.userId,
    databaseId,
    databaseName,
    createdAt: now,
  });

  return { userId: input.userId, databaseId, databaseName };
}
