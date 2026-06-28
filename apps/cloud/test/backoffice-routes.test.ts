import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";
import { backofficeRouter } from "../src/routes/backoffice";

async function fixture(email: string) {
  const userId = crypto.randomUUID();
  const binding = await provisionUser(env.liaoran_control, getD1Manager(env), {
    userId,
    email,
    name: email.split("@")[0],
  });
  const token = await signAccessToken(env, {
    userId,
    databaseId: binding.databaseId,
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
      aiCredits: 100,
      workspaceBytes: 1000,
      maxFileBytes: 10,
      maxTasks: 1,
      maxProjects: 1,
      skills: false,
      mcpAccess: false,
      customAgents: false,
      sandbox: false,
    },
    pro: {
      aiCredits: 3000,
      workspaceBytes: 3000,
      maxFileBytes: 30,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      customAgents: true,
      sandbox: false,
    },
    max: {
      aiCredits: 15000,
      workspaceBytes: 15000,
      maxFileBytes: 150,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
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
});
