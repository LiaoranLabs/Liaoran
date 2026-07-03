import { env, runInDurableObject } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";
import * as control from "../src/db/control/schema";
import { getUserDataManager } from "../src/lib/user-data-manager";
import {
  backfillUserDoIds,
  deleteUserDataObject,
  listUserDataObjects,
} from "../src/lib/backoffice/user-dos";
import { provisionUser } from "../src/lib/provision";

async function provisionUserId(): Promise<string> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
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

    // Seed a deterministic schema directly so the assertion holds
    // regardless of the migration-runner state.
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS debug_probe (id TEXT PRIMARY KEY)",
      );
      state.storage.sql.exec("INSERT INTO debug_probe (id) VALUES ('a'), ('b')");
    });

    const res = await stub.fetch("http://user-data/debug/status");
    expect(res.status).toBe(200);
    const status = (await res.json()) as {
      ok: boolean;
      tables: string[];
      rowCounts: Record<string, number>;
    };
    expect(status.ok).toBe(true);
    expect(status.tables).toContain("debug_probe");
    expect(status.rowCounts.debug_probe).toBe(2);
  });

  it("enumerates provisioned user DOs from the control DB and honors the limit", async () => {
    const userId = await provisionUserId();
    await provisionUserId();

    const all = await listUserDataObjects({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      limit: 1000,
    });
    const item = all.items.find((entry) => entry.userId === userId);
    expect(item).toBeDefined();
    expect(item?.email).toBe(`${userId}@test.local`);
    expect(item?.doId).toBe(
      env.UserData.idFromName(userId).toString(),
    );
    expect(item?.doId).toMatch(/^[0-9a-f]{64}$/);
    expect((item?.status as { ok: boolean }).ok).toBe(true);

    const limited = await listUserDataObjects({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      limit: 1,
    });
    expect(limited.scannedUsers).toBe(1);
    expect(limited.items).toHaveLength(1);
  });

  it("persists do_id at provision and backfills legacy null rows", async () => {
    const userId = await provisionUserId();
    const db = drizzle(env.liaoran_control, { schema: control });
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
      controlDb: env.liaoran_control,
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

  it("refuses to delete a DO owned by a live user, deletes orphans", async () => {
    const userId = await provisionUserId();
    const ownedDoId = env.UserData.idFromName(userId).toString();

    // Owned DO: server must refuse.
    const refused = await deleteUserDataObject({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      doId: ownedDoId,
    });
    expect(refused.deleted).toBe(false);

    // Orphan DO: seed storage on an id no user owns, then delete it.
    const orphanId = env.UserData.newUniqueId().toString();
    const stub = env.UserData.get(env.UserData.idFromString(orphanId));
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec("CREATE TABLE probe (id TEXT)");
      state.storage.sql.exec("INSERT INTO probe (id) VALUES ('x')");
    });

    const deleted = await deleteUserDataObject({
      controlDb: env.liaoran_control,
      userData: env.UserData,
      doId: orphanId,
    });
    expect(deleted.deleted).toBe(true);

    // Storage is gone.
    const status = await stub.fetch("http://user-data/debug/status");
    const body = (await status.json()) as { tables: string[] };
    expect(body.tables).not.toContain("probe");
  });
});
