import {
  BackofficeSchedulesResponseSchema,
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
} from "@liaoran/shared";
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";

import { WORKSPACE_RESET_AFTER_WIPE } from "../src/agent/user-workspace";
import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { log } from "../src/lib/log";
import { backofficeRouter } from "../src/routes/backoffice";
import { createTask, listTasks } from "../src/services/task";

async function fixture(email: string) {
  const userId = crypto.randomUUID();
  await provisionUser(env, {
    userId,
    email,
    name: email.split("@")[0],
  });
  const token = await signAccessToken(env, {
    userId,
    sessionId: `session-${userId}`,
  });
  return { userId, token };
}

function authed(token: string, init: RequestInit = {}): RequestInit {
  return {
    ...init,
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  };
}

const baseRouteEnv = {
  ...env,
  BILLING_PLAN_QUOTAS_JSON: JSON.stringify({
    free: {
      aiCredits: 0.1,
      workspaceBytes: 1000,
      maxFileBytes: 10,
      maxTasks: 1,
      maxProjects: 1,
      skills: false,
      mcpAccess: false,
      codeExecution: false,
      webAccess: false,
      customAgents: false,
      sandbox: false,
    },
    pro: {
      aiCredits: 3,
      workspaceBytes: 3000,
      maxFileBytes: 30,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      codeExecution: true,
      webAccess: true,
      customAgents: true,
      sandbox: false,
    },
    max: {
      aiCredits: 15,
      workspaceBytes: 15000,
      maxFileBytes: 150,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      codeExecution: true,
      webAccess: true,
      customAgents: true,
      sandbox: true,
    },
  }),
} as Env;

function routeEnvForAdmin(email: string): Env {
  return {
    ...baseRouteEnv,
    BACKOFFICE_ADMIN_EMAILS: email,
  } as Env;
}

describe("backoffice routes", () => {
  it("returns /me for an allowlisted admin", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const { token } = await fixture(adminEmail);
    const response = await backofficeRouter.request(
      "https://example.test/me",
      authed(token),
      routeEnvForAdmin(adminEmail),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      admin: true,
      email: adminEmail,
    });
  });

  it("rejects non-admin users", async () => {
    const { token } = await fixture("user@test.local");
    const response = await backofficeRouter.request(
      "https://example.test/me",
      authed(token),
      routeEnvForAdmin("admin@test.local"),
    );
    expect(response.status).toBe(403);
  });

  it("limits workspace deletion to an admin and targets the selected account", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture(`target-${crypto.randomUUID()}@test.local`);
    const wipedAt = new Date().toISOString();
    const wipe = vi.fn(async (_options: { restart: boolean }) => ({
      wiped: true,
      wipedAt,
    }));
    const resetAfterWipe = vi.fn(async (_wipedAt: string) => {
      throw new Error(WORKSPACE_RESET_AFTER_WIPE);
    });
    const getWorkspace = vi.fn((_id: string) => ({
      __unsafe_ensureInitialized: async () => {},
      wipe,
      resetAfterWipe,
    }));
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      IS_DEV: "0",
      UserWorkspace: {
        idFromName: (id: string) => id,
        get: getWorkspace,
      } as unknown as Env["UserWorkspace"],
    };
    const url = `https://example.test/users/${target.userId}/workspace`;
    const ctx = createExecutionContext();
    const request = (token: string, headers?: HeadersInit) =>
      backofficeRouter.request(url, authed(token, { method: "DELETE", headers }), routeEnv, ctx);

    expect((await request(target.token)).status).toBe(403);
    expect((await request(admin.token, { Origin: "https://untrusted.test" })).status).toBe(403);
    expect(getWorkspace).not.toHaveBeenCalled();

    const response = await request(admin.token);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ wiped: true });
    await waitOnExecutionContext(ctx);
    expect(getWorkspace.mock.calls[0]?.[0]).toBe(target.userId);
    expect(wipe).toHaveBeenCalledExactlyOnceWith({ restart: true });
    expect(resetAfterWipe).toHaveBeenCalledExactlyOnceWith(wipedAt);
  });

  it("does not expose user write routes", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const response = await backofficeRouter.request(
      `https://example.test/users/${target.userId}/status`,
      authed(admin.token, {
        method: "PATCH",
        body: JSON.stringify({
          status: "disabled",
          reason: "support request",
        }),
      }),
      routeEnvForAdmin(adminEmail),
    );
    expect(response.status).toBe(404);
  });

  it("serves user lists and details without accessing UserData", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      get UserData(): Env["UserData"] {
        throw new Error("Backoffice user reads must not access UserData");
      },
    };

    const listResponse = await backofficeRouter.request(
      "https://example.test/users?search=target%40test.local",
      authed(admin.token),
      routeEnv,
    );
    expect(listResponse.status).toBe(200);
    const list = BackofficeUserListResponseSchema.parse(
      await listResponse.json(),
    );
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.user.id).toBe(target.userId);
    expect(list.items[0]?.user.doId).toBe(
      env.UserData.idFromName(target.userId).toString(),
    );

    const detailResponse = await backofficeRouter.request(
      `https://example.test/users/${target.userId}`,
      authed(admin.token),
      routeEnv,
    );
    expect(detailResponse.status).toBe(200);
    const detail = BackofficeUserDetailResponseSchema.parse(
      await detailResponse.json(),
    );
    expect(detail.user.id).toBe(target.userId);
    expect(detail.user.doId).toBe(list.items[0]?.user.doId);
  });

  it("keeps DO schedule diagnostics restricted to admins", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const db = await getTenantDb(target.userId, env);
    const task = await createTask(db, {
      title: "Scheduled reminder",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    const url = `https://example.test/users/${target.userId}/schedules`;
    const routeEnv = routeEnvForAdmin(adminEmail);

    const denied = await backofficeRouter.request(
      url,
      authed(target.token),
      routeEnv,
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("no-store");

    const response = await backofficeRouter.request(
      url,
      authed(admin.token),
      routeEnv,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = BackofficeSchedulesResponseSchema.parse(await response.json());
    expect(body).toMatchObject({
      observedAt: expect.any(String),
      user: {
        alarmAt: expect.any(String),
        events: expect.arrayContaining([
          expect.objectContaining({
            kind: "task_reminder",
            targetId: task.id,
          }),
        ]),
        error: null,
      },
      agentRuns: { items: [], nextCursor: null, error: null },
    });
    expect(JSON.stringify(body)).not.toContain("Scheduled reminder");
    for (const key of ["tables", "migrations", "rowCounts", "syncHeadSeq"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("requires authentication and admin permission for schedule reads and actions", async () => {
    const target = await fixture("target@test.local");
    const routeEnv: Env = {
      ...routeEnvForAdmin("admin@test.local"),
      get UserData(): Env["UserData"] {
        throw new Error("Unauthorized requests must not touch UserData");
      },
    };
    for (const init of [
      {},
      { method: "POST", body: JSON.stringify({ action: "wake" }) },
    ]) {
      const url = `https://example.test/users/${target.userId}/schedules${init.method ? "/actions" : ""}`;
      const unauthenticated = await backofficeRouter.request(
        url,
        init,
        routeEnv,
      );
      expect(unauthenticated.status).toBe(401);
      expect(unauthenticated.headers.get("cache-control")).toBe("no-store");
      const denied = await backofficeRouter.request(
        url,
        authed(target.token, init),
        routeEnv,
      );
      expect(denied.status).toBe(403);
      expect(denied.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("does not create or wake a DO for an unknown user", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      get UserData(): Env["UserData"] {
        throw new Error("Unknown users must not touch UserData");
      },
      get LiaoranTaskAgent(): Env["LiaoranTaskAgent"] {
        throw new Error("Unknown users must not touch agents");
      },
    };
    const userId = crypto.randomUUID();
    for (const init of [
      {},
      { method: "POST", body: JSON.stringify({ action: "reconcile" }) },
    ]) {
      const response = await backofficeRouter.request(
        `https://example.test/users/${userId}/schedules${init.method ? "/actions" : ""}`,
        authed(admin.token, init),
        routeEnv,
      );
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        error: "user not found",
      });
    }
  });

  it("validates pagination and rejects arbitrary SDK callback actions before touching a DO", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      get UserData(): Env["UserData"] {
        throw new Error("Invalid requests must not touch UserData");
      },
    };
    const url = `https://example.test/users/${target.userId}/schedules`;
    for (const query of [
      "limit=21",
      "limit=0",
      "limit=1.5",
      "scope=unknown",
      "cursor=invalid",
      "callback=gcDestroy",
    ]) {
      const response = await backofficeRouter.request(
        `${url}?${query}`,
        authed(admin.token),
        routeEnv,
      );
      expect(response.status, query).toBe(422);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    for (const body of [
      { action: "gcDestroy" },
      { action: "run", callback: "gcHeartbeat" },
      { action: "wake", callback: "gcDestroy" },
      { action: "reconcile", agentTaskId: crypto.randomUUID() },
      {},
    ]) {
      const response = await backofficeRouter.request(
        `${url}/actions`,
        authed(admin.token, { method: "POST", body: JSON.stringify(body) }),
        routeEnv,
      );
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("accepts only durable user scheduler actions and records a safe audit event", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const audit = vi.spyOn(log, "info");
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      get LiaoranTaskAgent(): Env["LiaoranTaskAgent"] {
        throw new Error(
          "User scheduler actions must not invoke an Agent SDK callback",
        );
      },
    };
    try {
      for (const action of ["wake", "reconcile"]) {
        const response = await backofficeRouter.request(
          `https://example.test/users/${target.userId}/schedules/actions`,
          authed(admin.token, {
            method: "POST",
            body: JSON.stringify({ action }),
          }),
          routeEnv,
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        await expect(response.json()).resolves.toEqual({ accepted: true });
        expect(audit).toHaveBeenCalledWith(
          "backoffice",
          "scheduler action accepted",
          {
            actorId: admin.userId,
            userId: target.userId,
            action,
          },
        );
      }
    } finally {
      audit.mockRestore();
    }
  });

  it("returns 503 rather than accepted when the scheduler action fails", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const routeEnv: Env = {
      ...routeEnvForAdmin(adminEmail),
      get UserData(): Env["UserData"] {
        throw new Error("private-token-do-not-return");
      },
    };
    const response = await backofficeRouter.request(
      `https://example.test/users/${target.userId}/schedules/actions`,
      authed(admin.token, {
        method: "POST",
        body: JSON.stringify({ action: "wake" }),
      }),
      routeEnv,
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Scheduler action unavailable",
    });
  });

  it("does not expose obsolete database management routes or wipe data", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const db = await getTenantDb(target.userId, env);
    const task = await createTask(db, { title: "Keep me" });

    for (const [method, path] of [
      ["POST", "/user-dos/backfill"],
      [
        "GET",
        `/user-dos/${env.UserData.idFromName(target.userId).toString()}/status`,
      ],
      ["POST", `/users/${target.userId}/wipe-data`],
    ]) {
      const response = await backofficeRouter.request(
        `https://example.test${path}`,
        authed(admin.token, { method }),
        routeEnvForAdmin(adminEmail),
      );
      expect(response.status, `${method} ${path}`).toBe(404);
    }

    expect((await listTasks(db)).map((task) => task.id)).toContain(task.id);
  });
});
