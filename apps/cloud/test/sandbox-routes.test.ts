import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";
import * as globalSchema from "../src/db/schema/global";
import { app } from "../src/worker";
import { getSandboxRow, touchSandbox } from "../src/agent/sandbox/registry";
import { sandboxKeyForUser } from "../src/agent/sandbox/provision";
import { signAccessToken } from "../src/lib/access-token";
import { provisionTestUser } from "./user-fixture";

async function fixture(plan: "free" | "max") {
  const { userId, db } = await provisionTestUser("Sandbox Route");
  const postgres = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  const now = new Date();
  await postgres
    .insert(globalSchema.userEntitlements)
    .values({
      userId,
      plan,
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 3600_000),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: globalSchema.userEntitlements.userId,
      set: { plan },
    });
  const token = await signAccessToken(env, {
    userId,
    email: `${userId}@test.local`,
    name: "Sandbox Route",
    sessionId: "sandbox-route-test",
  });
  return { userId, token, db, sandboxKey: await sandboxKeyForUser(userId) };
}

const execCtx = () =>
  ({ waitUntil() {}, passThroughOnException() {} }) as ExecutionContext;

function request(path: string, token?: string, method = "GET") {
  return app.request(
    path,
    { method, headers: token ? { Authorization: `Bearer ${token}` } : {} },
    env,
    execCtx(),
  );
}

describe("sandbox routes", () => {
  it("rejects unauthenticated requests", async () => {
    expect((await request("/api/sandbox")).status).toBe(401);
  });

  it("reports a never-provisioned sandbox as none", async () => {
    const { token } = await fixture("max");
    const res = await request("/api/sandbox", token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "none",
      hasSnapshot: false,
      lastUsedAt: null,
    });
  });

  it("reports only the caller's sandbox, even on the free plan", async () => {
    const mine = await fixture("free");
    const theirs = await fixture("max");
    await touchSandbox(theirs.db, theirs.sandboxKey);
    const res = await request("/api/sandbox", mine.token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "none" });
  });

  it("402s reviving ops for free-plan users", async () => {
    const { token } = await fixture("free");
    expect((await request("/api/sandbox/terminal", token)).status).toBe(402);
    expect((await request("/api/sandbox/restart", token, "POST")).status).toBe(
      402,
    );
  });

  it("accepts a stop without waiting for the snapshot", async () => {
    const { token, db, sandboxKey } = await fixture("max");
    await touchSandbox(db, sandboxKey);
    const res = await request("/api/sandbox/stop", token, "POST");
    expect(res.status).toBe(202);
    expect(await getSandboxRow(db, sandboxKey)).not.toBeNull();
  });

  it("purges only the caller's sandbox", async () => {
    const mine = await fixture("free");
    const theirs = await fixture("max");
    await touchSandbox(mine.db, mine.sandboxKey);
    await touchSandbox(theirs.db, theirs.sandboxKey);

    const res = await request("/api/sandbox", mine.token, "DELETE");
    expect(res.status).toBe(200);
    expect(await getSandboxRow(mine.db, mine.sandboxKey)).toBeNull();
    expect(await getSandboxRow(theirs.db, theirs.sandboxKey)).not.toBeNull();
  });
});
