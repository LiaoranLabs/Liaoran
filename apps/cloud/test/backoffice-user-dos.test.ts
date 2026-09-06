import { env } from "cloudflare:test";
import { userStore } from "./postgres-helpers";
import { eq } from "drizzle-orm";
import { drizzle } from "../src/lib/control-db";
import { describe, expect, it } from "vitest";
import * as control from "../src/db/control/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { backfillUserDoIds } from "../src/lib/backoffice/user-dos";
import { provisionUser } from "../src/lib/provision";

async function provisionUserId(): Promise<string> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.HYPERDRIVE, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `DO ${userId.slice(0, 8)}`,
  });
  return userId;
}

describe("user DO debug tool", () => {
  it("reports tables, migrations, and row counts from /debug/status", async () => {
    const userId = await provisionUserId();
    const stub = env.UserData.get(env.UserData.idFromName(userId));

    await userStore(stub).sql.exec(
      "INSERT INTO projects (id, name) VALUES ('a', 'A'), ('b', 'B')",
    );

    const res = await stub.fetch("http://user-data/debug/status");
    expect(res.status).toBe(200);
    const status = (await res.json()) as {
      ok: boolean;
      tables: string[];
      rowCounts: Record<string, number>;
    };
    expect(status.ok).toBe(true);
    expect(status.tables).toContain("projects");
    expect(status.rowCounts.projects).toBe(2);
  });

  it("persists do_id at provision and backfills legacy null rows", async () => {
    const userId = await provisionUserId();
    const db = drizzle(env.HYPERDRIVE, { schema: control });
    const expectedDoId = env.UserData.idFromName(userId).toString();

    const [provisioned] = await db
      .select({ doId: control.user.doId })
      .from(control.user)
      .where(eq(control.user.id, userId));
    expect(provisioned?.doId).toBe(expectedDoId);

    // Simulate a legacy row created before the column existed.
    await db
      .update(control.user)
      .set({ doId: null })
      .where(eq(control.user.id, userId));

    const result = await backfillUserDoIds({
      controlDb: env.HYPERDRIVE,
      userData: env.UserData,
      limit: 1000,
    });
    expect(result.updated).toBeGreaterThanOrEqual(1);
    expect(result.remaining).toBe(0);

    const [refilled] = await db
      .select({ doId: control.user.doId })
      .from(control.user)
      .where(eq(control.user.id, userId));
    expect(refilled?.doId).toBe(expectedDoId);
  });
});
