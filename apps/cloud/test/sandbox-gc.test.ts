import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

const purgeCalls: string[] = [];
let purgeImpl: () => Promise<void> = async () => {};

import { sweepUserSandboxes } from "../src/agent/sandbox/gc";
import {
  SANDBOX_IDLE_TTL_MS,
  getSandboxRow,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import type { TenantDb } from "../src/db";
import { sandboxes } from "../src/db/schema/tenant";
import { provisionTestUser } from "./user-fixture";

const key = (p: string) => `wb-gc-${p}`;
let db: TenantDb;
let userId: string;

beforeEach(async () => {
  ({ db, userId } = await provisionTestUser("Sandbox GC"));
});

async function backdate(sandboxKey: string, ms: number): Promise<void> {
  await db
    .update(sandboxes)
    .set({ lastUsedAt: new Date(Date.now() - ms).toISOString() })
    .where(eq(sandboxes.sandboxKey, sandboxKey));
}

const gcEnv = () =>
  ({
    Sandbox: {
      getByName: (sandboxKey: string) => ({
        purge: async () => {
          purgeCalls.push(sandboxKey);
          await purgeImpl();
        },
      }),
    },
    BACKUP_BUCKET: { delete: async () => {} },
  }) as unknown as Pick<Env, "Sandbox" | "BACKUP_BUCKET">;

describe("sweepUserSandboxes (lazy GC)", () => {
  it("purges idle snapshotless rows, keeps fresh ones", async () => {
    purgeCalls.length = 0;
    purgeImpl = async () => {};

    await touchSandbox(db, key("idle"));
    await touchSandbox(db, key("fresh"));
    await backdate(key("idle"), SANDBOX_IDLE_TTL_MS + 60_000);

    await sweepUserSandboxes(gcEnv(), db, userId);
    expect(purgeCalls).toContain(key("idle"));
    expect(purgeCalls).not.toContain(key("fresh"));
    expect(await getSandboxRow(db, key("idle"))).toBeNull();
    expect(await getSandboxRow(db, key("fresh"))).not.toBeNull();
  });

  it("deletes the registry row even when the sandbox purge throws", async () => {
    purgeCalls.length = 0;
    purgeImpl = async () => {
      throw new Error("container gone");
    };

    // The sweep throttles per user (10 min) — a second same-user call
    // would no-op, so use a fresh user for the second scenario.
    const other = await provisionTestUser("Sandbox GC 2");
    await touchSandbox(other.db, key("broken"));
    await other.db
      .update(sandboxes)
      .set({
        lastUsedAt: new Date(
          Date.now() - SANDBOX_IDLE_TTL_MS - 60_000,
        ).toISOString(),
      })
      .where(eq(sandboxes.sandboxKey, key("broken")));
    await sweepUserSandboxes(gcEnv(), other.db, other.userId);
    expect(await getSandboxRow(other.db, key("broken"))).toBeNull();
  });
});
