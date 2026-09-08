import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";

import * as globalSchema from "../src/db/schema/global";
import { app } from "../src/worker";
// registry now lives in the per-user DB — fixtures seed it there.
import { getSandboxRow, touchSandbox } from "../src/agent/sandbox/registry";
import { runEntityWrite } from "../src/db";
import { projects } from "../src/db/schema/tenant";
import { signAccessToken } from "../src/lib/access-token";
import * as agentService from "../src/services/agent";
import * as agentTaskService from "../src/services/agent-task";
import * as taskService from "../src/services/task";
import { provisionTestUser } from "./user-fixture";

async function fixture(opts: {
  plan: "free" | "max";
  optIn: boolean;
  /** Bind the run to a task in a project — required for any sandbox
   * surface to exist (no general workbench). */
  withProject?: boolean;
}) {
  const { userId, db } = await provisionTestUser("Sandbox Route");
  const postgres = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  const now = new Date();
  await postgres
    .insert(globalSchema.userEntitlements)
    .values({
      userId,
      plan: opts.plan,
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 3600_000),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: globalSchema.userEntitlements.userId,
      set: { plan: opts.plan },
    });

  // Custom persona so the tools list sticks (default personas
  // force-reset to their preset, which now carries sandbox anyway).
  // optIn=false models the ONLY off state: a narrowed allowlist that
  // omits "sandbox"; empty/preset lists are default-enabled.
  const agent = await agentService.createAgent(db, {
    name: "Workbench Agent",
    persona: "workbench-test",
    systemPrompt: "test",
    tools: opts.optIn ? ["sandbox", "read"] : ["read"],
  });
  let taskId: string | null = null;
  if (opts.withProject) {
    const task = await taskService.createTask(db, {
      title: "workbench task",
      projectId: crypto.randomUUID(),
    });
    taskId = task.id;
  }
  const agentTask = await agentTaskService.createAgentTask(db, {
    agentId: agent.id,
    taskId,
    kind: "gtd-inbox",
  });
  const token = await signAccessToken(env, {
    userId,
    email: `${userId}@test.local`,
    name: "Sandbox Route",
    sessionId: "sandbox-route-test",
  });
  return { userId, agentTaskId: agentTask!.id, token, db };
}

// app.request needs an ExecutionContext stub — the list route hands
// its lazy GC sweep to waitUntil.
const execCtx = () =>
  ({ waitUntil() {}, passThroughOnException() {} }) as ExecutionContext;

function get(path: string, token?: string) {
  return app.request(
    path,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    env,
    execCtx(),
  );
}

describe("sandbox routes", () => {
  it("rejects unauthenticated requests", async () => {
    const res = await get("/api/sandbox/x/status");
    expect(res.status).toBe(401);
  });

  it("404s an agent task the caller does not own", async () => {
    const { token } = await fixture({ plan: "max", optIn: true });
    const res = await get("/api/sandbox/does-not-exist/status", token);
    expect(res.status).toBe(404);
  });

  it("blocks free-plan users with an upgrade response", async () => {
    const { agentTaskId, token } = await fixture({ plan: "free", optIn: true });
    const res = await get(`/api/sandbox/${agentTaskId}/status`, token);
    expect(res.status).toBe(402);
  });

  it("403s when a narrowed allowlist opts out of the sandbox", async () => {
    const { agentTaskId, token } = await fixture({ plan: "max", optIn: false });
    const res = await get(`/api/sandbox/${agentTaskId}/status`, token);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "sandbox_not_enabled" });
  });

  it("403s a projectless run — no general workbench", async () => {
    const { agentTaskId, token } = await fixture({ plan: "max", optIn: true });
    const res = await get(`/api/sandbox/${agentTaskId}/status`, token);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      code: "sandbox_requires_project",
    });
  });

  it("reports a never-provisioned workbench as none", async () => {
    const { agentTaskId, token } = await fixture({
      plan: "max",
      optIn: true,
      withProject: true,
    });
    const res = await get(`/api/sandbox/${agentTaskId}/status`, token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      exists: false,
      status: "none",
      hasSnapshot: false,
      lastUsedAt: null,
    });
  });

  it("lists only the caller's workbenches — even on the free plan", async () => {
    const mine = await fixture({ plan: "free", optIn: true });
    const theirs = await fixture({ plan: "max", optIn: true });
    await touchSandbox(mine.db, {
      sandboxKey: `wb-list-${mine.userId.slice(0, 8)}`,
      projectId: "p1",
    });
    await touchSandbox(theirs.db, {
      sandboxKey: `wb-list-${theirs.userId.slice(0, 8)}`,
      projectId: "p2",
    });
    const res = await get("/api/sandbox", mine.token);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<{ sandboxKey: string }>;
    expect(rows.map((r) => r.sandboxKey)).toEqual([
      `wb-list-${mine.userId.slice(0, 8)}`,
    ]);
  });

  it("purges own workbenches by key and 404s on others'", async () => {
    const mine = await fixture({ plan: "free", optIn: true });
    const theirs = await fixture({ plan: "max", optIn: true });
    const key = `wb-purge-${mine.userId.slice(0, 8)}`;
    await touchSandbox(mine.db, { sandboxKey: key, projectId: "p1" });

    const forbidden = await app.request(
      `/api/sandbox/by-key/${key}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${theirs.token}` },
      },
      env,
      execCtx(),
    );
    expect(forbidden.status).toBe(404); // other user's DB has no such row
    expect(await getSandboxRow(mine.db, key)).not.toBeNull();

    const res = await app.request(
      `/api/sandbox/by-key/${key}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${mine.token}` } },
      env,
      execCtx(),
    );
    expect(res.status).toBe(200);
    expect(await getSandboxRow(mine.db, key)).toBeNull();
  });
});

describe("by-project gating (cost-control surface)", () => {
  async function withRealProject(plan: "free" | "max") {
    const fx = await fixture({ plan, optIn: true });
    const projectId = crypto.randomUUID();
    const now = new Date().toISOString();
    const { userId } = fx;
    const db = fx.db;
    await runEntityWrite(db, {
      entity: "projects",
      statement: (tx) =>
        tx
          .insert(projects)
          .values({
            id: projectId,
            name: "Workbench Project",
            createdAt: now,
            updatedAt: now,
          } as never)
          .returning({ id: projects.id }),
    });
    return { ...fx, projectId, userId };
  }

  it("404s an unknown project", async () => {
    const { token } = await fixture({ plan: "max", optIn: true });
    const res = await get(
      `/api/sandbox/by-project/${crypto.randomUUID()}/status`,
      token,
    );
    expect(res.status).toBe(404);
  });

  it("402s reviving ops for free-plan users (paywall holds)", async () => {
    const { token, projectId } = await withRealProject("free");
    const res = await get(
      `/api/sandbox/by-project/${projectId}/files?path=/workspace`,
      token,
    );
    expect(res.status).toBe(402);
  });

  it("402s create itself on the free plan — the gate precedes provisioning", async () => {
    const { token, projectId } = await withRealProject("free");
    const res = await app.request(
      `/api/sandbox/by-project/${projectId}/create`,
      { method: "POST", headers: { Authorization: `Bearer ${token}` } },
      env,
      execCtx(),
    );
    expect(res.status).toBe(402);
  });

  it("403s reviving ops when no workbench exists — only create may provision", async () => {
    const { token, projectId } = await withRealProject("max");
    const res = await get(
      `/api/sandbox/by-project/${projectId}/files?path=/workspace`,
      token,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "sandbox_not_created" });
  });

  it("403s run-addressed reviving ops without a workbench row", async () => {
    const { agentTaskId, token } = await fixture({
      plan: "max",
      optIn: true,
      withProject: true,
    });
    const res = await get(
      `/api/sandbox/${agentTaskId}/files?path=/workspace`,
      token,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "sandbox_not_created" });
  });
});
