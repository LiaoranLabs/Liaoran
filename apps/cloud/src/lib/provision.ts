import { drizzle } from "drizzle-orm/d1";
// biome-ignore lint/correctness/noUnknownImport: bundled as text via wrangler rules
import userInitialSchema from "../../migrations/user/0000_complete_shatterstar.sql";
import * as control from "../db/control/schema";
import { type CfApiEnv, createD1, executeOnD1 } from "./cf-api";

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
  cf: CfApiEnv,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const databaseName = `liaoran-user-${input.userId}`;
  const db = drizzle(controlDb, { schema: control });
  const now = new Date();

  // Idempotency on the user row: if the same userId is provisioned twice,
  // step 5's signup hook should be the only writer to `user`. For the
  // spike, OR IGNORE the duplicate so re-runs don't fail.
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

  // Create the per-user D1 via the Cloudflare REST API.
  const { databaseId } = await createD1(cf, databaseName);

  // Apply the user-schema initial migration. Step 4 turns this into a
  // proper migration runner walking migrations/user/ and tracking state
  // in a _migrations table inside the user DB.
  await executeOnD1(cf, databaseId, userInitialSchema);

  // Record the mapping in the control plane so step 3's per-user
  // request routing can resolve userId → database_id.
  await db.insert(control.userDatabases).values({
    userId: input.userId,
    databaseId,
    databaseName,
    createdAt: now,
  });

  return { userId: input.userId, databaseId, databaseName };
}
