import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as control from "../src/db/control/schema";
import {
  createApplePlaceholderEmail,
  findStoredAppleEmail,
  mapAppleProfileToUser,
} from "../src/lib/auth-server";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Apple profile email recovery", () => {
  it("prefers the current Apple profile email without querying storage", async () => {
    const lookup = vi.fn(async () => "stored@example.com");

    await expect(
      mapAppleProfileToUser(
        { sub: "apple-subject", email: "current@example.com" },
        lookup,
      ),
    ).resolves.toEqual({ email: "current@example.com" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("reuses the email linked to an existing Apple account", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      mapAppleProfileToUser(
        { sub: "apple-subject" },
        async () => "stored@example.com",
      ),
    ).resolves.toEqual({ email: "stored@example.com" });

    const line = String(logSpy.mock.calls.at(-1)?.[0]);
    expect(JSON.parse(line)).toEqual({
      level: "info",
      tag: "auth",
      msg: "apple_email_fallback",
      source: "stored",
    });
    expect(line).not.toContain("apple-subject");
    expect(line).not.toContain("stored@example.com");
  });

  it("uses a deterministic unverified placeholder for a new Apple account", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const first = await mapAppleProfileToUser(
      { sub: "new-apple-subject" },
      async () => undefined,
    );
    const second = await createApplePlaceholderEmail("new-apple-subject");

    expect(first).toEqual({ email: second, emailVerified: false });
    expect(first.email).toMatch(
      /^apple-[A-Za-z0-9_-]{43}@identity\.invalid$/,
    );
    expect(first.email).not.toContain("new-apple-subject");
    const line = String(logSpy.mock.calls.at(-1)?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      level: "info",
      tag: "auth",
      msg: "apple_email_fallback",
      source: "placeholder",
    });
    expect(line).not.toContain("new-apple-subject");
  });

  it("looks up stored email by both Apple provider and subject", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const suffix = crypto.randomUUID();
    const userId = `apple-user-${suffix}`;
    const now = new Date();
    await db.insert(control.user).values({
      id: userId,
      email: `${suffix}@example.com`,
      emailVerified: true,
      name: "Apple User",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(control.account).values([
      {
        id: `apple-account-${suffix}`,
        userId,
        accountId: `subject-${suffix}`,
        providerId: "apple",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `google-account-${suffix}`,
        userId,
        accountId: `other-${suffix}`,
        providerId: "google",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await expect(
      findStoredAppleEmail(env.liaoran_control, `subject-${suffix}`),
    ).resolves.toBe(`${suffix}@example.com`);
    await expect(
      findStoredAppleEmail(env.liaoran_control, `other-${suffix}`),
    ).resolves.toBeUndefined();
  });
});
