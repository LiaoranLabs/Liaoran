import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { SPACE_HEADER } from "@liaoran/shared/organizations";
import { app } from "../src/worker";
import { getSandboxRow, touchSandbox } from "../src/agent/sandbox/registry";
import { sandboxKeyForUser } from "../src/agent/sandbox/provision";
import { createGlobalDb } from "../src/db";
import { organizationMembers, user } from "../src/db/schema/global";
import { signAccessToken } from "../src/lib/access-token";
import { setSubscriptionPlan } from "./billing-helpers";
import { provisionTestUser } from "./user-fixture";

async function fixture(plan: "free" | "max") {
  const { userId, db } = await provisionTestUser("Sandbox Route");
  await setSubscriptionPlan(userId, plan);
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

function request(
  path: string,
  token?: string,
  { method = "GET", body, spaceId }: { method?: string; body?: unknown; spaceId?: string } = {},
) {
  return app.request(
    path,
    {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(spaceId && { [SPACE_HEADER]: spaceId }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: JSON.stringify(body),
    },
    env,
    execCtx(),
  );
}

const savePerformance = (token: string | undefined, body: unknown, spaceId?: string) =>
  request("/api/sandbox/performance", token, { method: "POST", body, spaceId });

describe("sandbox routes", () => {
  it("rejects unauthenticated requests", async () => {
    expect((await request("/api/sandbox")).status).toBe(401);
    expect((await savePerformance(undefined, { instanceType: "basic" })).status).toBe(401);
  });

  it("defaults to Basic before a sandbox has been provisioned", async () => {
    const { token } = await fixture("max");
    const res = await request("/api/sandbox", token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "none",
      instanceType: "basic",
      activeInstanceType: null,
      activeDiskGb: null,
      hasSnapshot: false,
      lastUsedAt: null,
    });
  });

  it("saves the preference before launch without provisioning a sandbox or changing another space", async () => {
    const mine = await fixture("max");
    const theirs = await fixture("max");
    for (const instanceType of ["standard-2", "basic", "standard-4"]) {
      const saved = await savePerformance(mine.token, { instanceType });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toEqual({ instanceType });
      expect(await (await request("/api/sandbox", mine.token)).json()).toMatchObject({
        status: "none", instanceType, activeInstanceType: null,
      });
    }
    expect(await getSandboxRow(mine.db, mine.sandboxKey)).toBeNull();
    expect(await (await request("/api/sandbox", theirs.token)).json()).toMatchObject({ instanceType: "basic" });
  });

  it("rejects invalid sizes and additional fields without overwriting the preference", async () => {
    const { token } = await fixture("max");
    expect((await savePerformance(token, { instanceType: "standard-1" })).status).toBe(200);
    for (const body of [null, {}, { instanceType: "custom" }, { instanceType: "constructor" },
      { instanceType: { vcpu: 10 } }, { instanceType: "lite", userId: "another" }]) {
      expect((await savePerformance(token, body)).status).toBe(400);
    }
    expect(await (await request("/api/sandbox", token)).json()).toMatchObject({ instanceType: "standard-1" });
  });

  it("uses the team's entitlement and prevents viewers from changing its size", async () => {
    const owner = await fixture("free");
    const editor = await fixture("free");
    const viewer = await fixture("max");
    const team = `org_${crypto.randomUUID()}`;
    const db = createGlobalDb(env.HYPERDRIVE);
    const now = new Date();
    await db.insert(user).values({
      id: team, kind: "organization", name: "Team", ownerUserId: owner.userId,
      createdAt: now, updatedAt: now,
    });
    await db.insert(organizationMembers).values([
      { organizationId: team, userId: owner.userId, role: "editor", createdAt: now },
      { organizationId: team, userId: editor.userId, role: "editor", createdAt: now },
      { organizationId: team, userId: viewer.userId, role: "viewer", createdAt: now },
    ]);
    await setSubscriptionPlan(team, "max");
    expect((await savePerformance(editor.token, { instanceType: "standard-3" }, team)).status).toBe(200);
    expect((await savePerformance(viewer.token, { instanceType: "lite" }, team)).status).toBe(403);
    const current = await request(`/api/sandbox?spaceId=${team}`, viewer.token);
    expect(await current.json()).toMatchObject({ instanceType: "standard-3" });
    expect(await (await request("/api/sandbox", editor.token)).json()).toMatchObject({ instanceType: "basic" });
  });

  it("reports only the caller's sandbox, even on the free plan", async () => {
    const mine = await fixture("free");
    const theirs = await fixture("max");
    await touchSandbox(theirs.db, theirs.sandboxKey);
    const res = await request("/api/sandbox", mine.token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "none" });
  });

  it("requires sandbox entitlement for startup and performance changes", async () => {
    const { token } = await fixture("free");
    expect((await savePerformance(token, { instanceType: "lite" })).status).toBe(402);
    expect((await request("/api/sandbox/terminal", token)).status).toBe(402);
    expect((await request("/api/sandbox/restart", token, { method: "POST" })).status).toBe(
      402,
    );
  });

  it("accepts a stop without waiting for the snapshot", async () => {
    const { token, db, sandboxKey } = await fixture("max");
    await touchSandbox(db, sandboxKey);
    const res = await request("/api/sandbox/stop", token, { method: "POST" });
    expect(res.status).toBe(202);
    expect(await getSandboxRow(db, sandboxKey)).not.toBeNull();
  });

  it("purges only the caller's sandbox", async () => {
    const mine = await fixture("free");
    const theirs = await fixture("max");
    await touchSandbox(mine.db, mine.sandboxKey);
    await touchSandbox(theirs.db, theirs.sandboxKey);

    const res = await request("/api/sandbox", mine.token, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await getSandboxRow(mine.db, mine.sandboxKey)).toBeNull();
    expect(await getSandboxRow(theirs.db, theirs.sandboxKey)).not.toBeNull();
  });
});
