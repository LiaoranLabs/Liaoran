import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Intercept the SDK at the import boundary — destroySandbox calls
// getProjectSandbox intra-module, so namespace spies can't reach it.
const destroyCalls: string[] = [];
let destroyImpl: () => Promise<void> = async () => {};
vi.mock("@cloudflare/sandbox", () => ({
  getSandbox: (_ns: unknown, sandboxKey: string) => ({
    destroy: async () => {
      destroyCalls.push(sandboxKey);
      await destroyImpl();
    },
  }),
}));

import { sweepUserSandboxes } from "../src/agent/sandbox/gc";
import {
  SANDBOX_IDLE_TTL_MS,
  getSandboxRow,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import { sandboxes } from "../src/db/user/schema";
import type { UserDb } from "../src/lib/user-db";
import { provisionTestUser } from "./user-fixture";

const key = (p: string) => `wb-gc-${p}`;
let db: UserDb;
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

const gcEnv = () => ({ Sandbox: {} }) as Pick<Env, "Sandbox">;

describe("sweepUserSandboxes (lazy GC)", () => {
  it("destroys idle snapshotless rows, keeps fresh ones", async () => {
    destroyCalls.length = 0;
    destroyImpl = async () => {};

    await touchSandbox(db, { sandboxKey: key("idle"), projectId: "idle" });
    await touchSandbox(db, { sandboxKey: key("fresh"), projectId: "fresh" });
    await backdate(key("idle"), SANDBOX_IDLE_TTL_MS + 60_000);

    await sweepUserSandboxes(gcEnv(), db, userId);
    expect(destroyCalls).toContain(key("idle"));
    expect(destroyCalls).not.toContain(key("fresh"));
    expect(await getSandboxRow(db, key("idle"))).toBeNull();
    expect(await getSandboxRow(db, key("fresh"))).not.toBeNull();
  });

  it("deletes the registry row even when container destroy throws", async () => {
    destroyCalls.length = 0;
    destroyImpl = async () => {
      throw new Error("container gone");
    };

    // The sweep throttles per user (10 min) — a second same-user call
    // would no-op, so use a fresh user for the second scenario.
    const other = await provisionTestUser("Sandbox GC 2");
    await touchSandbox(other.db, {
      sandboxKey: key("broken"),
      projectId: "broken",
    });
    await other.db
      .update(sandboxes)
      .set({
        lastUsedAt: new Date(
          Date.now() - SANDBOX_IDLE_TTL_MS - 60_000,
        ).toISOString(),
      })
      .where(eq(sandboxes.sandboxKey, key("broken")));
    await sweepUserSandboxes(gcEnv(), other.db, other.userId);
    // destroySandbox is best-effort by contract — a dead container
    // must not keep its registry row alive.
    expect(await getSandboxRow(other.db, key("broken"))).toBeNull();
  });
});
