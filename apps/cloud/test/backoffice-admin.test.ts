import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import * as control from "../src/db/control/schema";
import { signAccessToken } from "../src/lib/access-token";
import { requireBackofficeAdmin } from "../src/lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
} from "../src/lib/backoffice/service";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";

const BILLING_ENV = {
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
} as unknown as Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;

async function provision(email: string) {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  const binding = await provisionUser(env.liaoran_control, d1, {
    userId,
    email,
    name: email.split("@")[0],
  });
  return { userId, databaseId: binding.databaseId };
}

describe("backoffice admin guard", () => {
  it("accepts an allowlisted canonical email when auth used an access JWT", async () => {
    const { userId, databaseId } = await provision("Admin@Test.Local");
    const token = await signAccessToken(env, {
      userId,
      databaseId,
      sessionId: "s1",
    });
    const admin = await requireBackofficeAdmin(
      { ...env, BACKOFFICE_ADMIN_EMAILS: "admin@test.local" } as Env,
      new Headers({ Cookie: `liaoran_access=${token}` }),
    );

    expect(admin.email).toBe("Admin@Test.Local");
    expect(admin.userId).toBe(userId);
  });

  it("rejects an authenticated user outside the allowlist", async () => {
    const { userId, databaseId } = await provision("user@test.local");
    const token = await signAccessToken(env, {
      userId,
      databaseId,
      sessionId: "s2",
    });

    await expect(
      requireBackofficeAdmin(
        { ...env, BACKOFFICE_ADMIN_EMAILS: "admin@test.local" } as Env,
        new Headers({ Cookie: `liaoran_access=${token}` }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("backoffice user list", () => {
  it("rejects malformed cursors with a 422 error", async () => {
    await expect(
      listBackofficeUsers({
        controlDb: env.liaoran_control,
        env: BILLING_ENV,
        query: {
          cursor: "not-base64!",
          limit: 1,
        },
        now: new Date("2026-06-04T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects legacy numeric cursors outside the Date range", async () => {
    await expect(
      listBackofficeUsers({
        controlDb: env.liaoran_control,
        env: BILLING_ENV,
        query: {
          cursor: btoa("999999999999999999999999"),
          limit: 1,
        },
        now: new Date("2026-06-04T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("applies created date bounds before returning users", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const beforeId = crypto.randomUUID();
    const insideId = crypto.randomUUID();
    const afterId = crypto.randomUUID();
    await db.insert(control.user).values([
      {
        id: beforeId,
        email: `${beforeId}@test.local`,
        emailVerified: false,
        name: "Before",
        image: null,
        createdAt: new Date("2026-05-31T23:59:59Z"),
        updatedAt: new Date("2026-05-31T23:59:59Z"),
      },
      {
        id: insideId,
        email: `${insideId}@test.local`,
        emailVerified: false,
        name: "Inside",
        image: null,
        createdAt: new Date("2026-06-15T00:00:00Z"),
        updatedAt: new Date("2026-06-15T00:00:00Z"),
      },
      {
        id: afterId,
        email: `${afterId}@test.local`,
        emailVerified: false,
        name: "After",
        image: null,
        createdAt: new Date("2026-07-01T00:00:01Z"),
        updatedAt: new Date("2026-07-01T00:00:01Z"),
      },
    ]);

    const response = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        createdFrom: "2026-06-01T00:00:00Z",
        createdTo: "2026-07-01T00:00:00Z",
        limit: 100,
      },
      now: new Date("2026-07-02T00:00:00Z"),
    });

    const ids = response.items.map((item) => item.user.id);
    expect(ids).toContain(insideId);
    expect(ids).not.toContain(beforeId);
    expect(ids).not.toContain(afterId);
  });

  it("searches users by email, name, and id", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const nameMatchId = `name-${crypto.randomUUID()}`;
    const idMatchId = `id-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: nameMatchId,
        email: `${prefix}+plain@test.local`,
        emailVerified: false,
        name: `Support ${prefix} Lookup`,
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: idMatchId,
        email: `${prefix}+id@test.local`,
        emailVerified: false,
        name: "Unrelated Name",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    const nameResponse = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: `Support ${prefix}`,
        limit: 100,
      },
      now: new Date("2026-06-21T00:00:00Z"),
    });

    const idResponse = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: idMatchId.slice(0, 16),
        limit: 100,
      },
      now: new Date("2026-06-21T00:00:00Z"),
    });

    expect(nameResponse.items.map((item) => item.user.id)).toContain(
      nameMatchId,
    );
    expect(idResponse.items.map((item) => item.user.id)).toContain(idMatchId);
  });

  it("returns the latest session update time separately from user updated time", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const userId = `login-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values({
      id: userId,
      email: `${prefix}@test.local`,
      emailVerified: false,
      name: "Login User",
      image: null,
      createdAt,
      updatedAt: new Date("2026-06-21T00:00:00Z"),
    });
    await db.insert(control.session).values([
      {
        id: crypto.randomUUID(),
        userId,
        token: `older-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-01T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-23T00:00:00Z"),
        updatedAt: new Date("2026-06-22T00:00:00Z"),
      },
      {
        id: crypto.randomUUID(),
        userId,
        token: `newer-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-22T00:00:00Z"),
        updatedAt: new Date("2026-06-25T00:00:00Z"),
      },
    ]);

    const response = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 100,
      },
      now: new Date("2026-06-24T00:00:00Z"),
    });
    const item = response.items.find((item) => item.user.id === userId);
    expect(item?.user.lastLoginAt).toBe("2026-06-25T00:00:00.000Z");

    const detail = await getBackofficeUserDetail({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      userId,
      now: new Date("2026-06-24T00:00:00Z"),
    });
    expect(detail.user.lastLoginAt).toBe("2026-06-25T00:00:00.000Z");
  });

  it("sorts users by updated timestamp when requested", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const olderId = `older-${crypto.randomUUID()}`;
    const newerId = `newer-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: olderId,
        email: `${prefix}+older@test.local`,
        emailVerified: false,
        name: "Older Update",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-20T01:00:00Z"),
      },
      {
        id: newerId,
        email: `${prefix}+newer@test.local`,
        emailVerified: false,
        name: "Newer Update",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-21T01:00:00Z"),
      },
    ]);

    const response = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "updatedAt",
        limit: 100,
      },
      now: new Date("2026-06-22T00:00:00Z"),
    });

    expect(response.items.map((item) => item.user.id).slice(0, 2)).toEqual([
      newerId,
      olderId,
    ]);
  });

  it("sorts users by latest session update time and keeps never-login users last", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const newerLoginId = `newer-login-${crypto.randomUUID()}`;
    const olderLoginId = `older-login-${crypto.randomUUID()}`;
    const neverLoginId = `never-login-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: newerLoginId,
        email: `${prefix}+newer-login@test.local`,
        emailVerified: false,
        name: "Newer Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-20T01:00:00Z"),
      },
      {
        id: olderLoginId,
        email: `${prefix}+older-login@test.local`,
        emailVerified: false,
        name: "Older Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-25T01:00:00Z"),
      },
      {
        id: neverLoginId,
        email: `${prefix}+never-login@test.local`,
        emailVerified: false,
        name: "Never Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-26T01:00:00Z"),
      },
    ]);
    await db.insert(control.session).values([
      {
        id: crypto.randomUUID(),
        userId: newerLoginId,
        token: `newer-login-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-24T00:00:00Z"),
        updatedAt: new Date("2026-06-26T00:00:00Z"),
      },
      {
        id: crypto.randomUUID(),
        userId: olderLoginId,
        token: `older-login-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-22T00:00:00Z"),
        updatedAt: new Date("2026-06-25T00:00:00Z"),
      },
    ]);

    const firstPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "lastLoginAt",
        limit: 2,
      },
      now: new Date("2026-06-27T00:00:00Z"),
    });

    expect(firstPage.items.map((item) => item.user.id)).toEqual([
      newerLoginId,
      olderLoginId,
    ]);
    expect(firstPage.items.map((item) => item.user.lastLoginAt)).toEqual([
      "2026-06-26T00:00:00.000Z",
      "2026-06-25T00:00:00.000Z",
    ]);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "lastLoginAt",
        limit: 2,
        cursor: firstPage.nextCursor ?? undefined,
      },
      now: new Date("2026-06-27T00:00:00Z"),
    });

    expect(secondPage.items.map((item) => item.user.id)).toEqual([
      neverLoginId,
    ]);
    expect(secondPage.items[0]?.user.lastLoginAt).toBeNull();
    expect(secondPage.nextCursor).toBeNull();
  });

  it("uses a stable cursor when users share the same created timestamp", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const newestId = `c-${crypto.randomUUID()}`;
    const middleId = `b-${crypto.randomUUID()}`;
    const oldestId = `a-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-03T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: newestId,
        email: `${prefix}+newest@test.local`,
        emailVerified: false,
        name: "Newest",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: middleId,
        email: `${prefix}+middle@test.local`,
        emailVerified: false,
        name: "Middle",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: oldestId,
        email: `${prefix}+oldest@test.local`,
        emailVerified: false,
        name: "Oldest",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    const firstPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 1,
      },
      now: new Date("2026-06-04T00:00:00Z"),
    });

    expect(firstPage.items.map((item) => item.user.id)).toEqual([newestId]);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 1,
        cursor: firstPage.nextCursor ?? undefined,
      },
      now: new Date("2026-06-04T00:00:00Z"),
    });

    expect(secondPage.items.map((item) => item.user.id)).toEqual([middleId]);
    expect(secondPage.items.map((item) => item.user.id)).not.toContain(
      oldestId,
    );
  });

});
