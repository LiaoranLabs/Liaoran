import { env } from "cloudflare:test";
import {
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
} from "@liaoran/shared";
import { describe, expect, it } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import { backofficeRouter } from "../src/routes/backoffice";
import { createTask, listTasks } from "../src/services/task";

async function fixture(email: string) {
  const userId = crypto.randomUUID();
  await provisionUser(env.HYPERDRIVE, getUserDataManager(env), {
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
    const db = await getUserDb(target.userId, getUserDataManager(env));
    const task = await createTask(db, {
      title: "Scheduled reminder",
      dueDate: new Date("2035-06-02T09:00:00.000Z"),
    });
    const doId = env.UserData.idFromName(target.userId).toString();
    const url = `https://example.test/user-dos/${doId}/status`;
    const routeEnv = routeEnvForAdmin(adminEmail);

    const denied = await backofficeRouter.request(
      url,
      authed(target.token),
      routeEnv,
    );
    expect(denied.status).toBe(403);

    const response = await backofficeRouter.request(
      url,
      authed(admin.token),
      routeEnv,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ status: Record<string, unknown> }>();
    expect(body.status).toMatchObject({
      ok: true,
      reminderAlarm: expect.any(String),
      reminders: expect.arrayContaining([
        expect.objectContaining({ taskId: task.id }),
      ]),
      agentAlarms: expect.any(Array),
    });
    for (const key of ["tables", "migrations", "rowCounts", "syncHeadSeq"]) {
      expect(body.status).not.toHaveProperty(key);
    }
  });

  it("does not expose obsolete database management routes or wipe data", async () => {
    const adminEmail = `admin-${crypto.randomUUID()}@test.local`;
    const admin = await fixture(adminEmail);
    const target = await fixture("target@test.local");
    const db = await getUserDb(target.userId, getUserDataManager(env));
    const task = await createTask(db, { title: "Keep me" });

    for (const [method, path] of [
      ["POST", "/user-dos/backfill"],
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
