import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { user } from "../src/db/control/schema";
import { drizzle } from "../src/lib/control-db";
import { provisionTestUser } from "./user-fixture";
import { describe, expect, it } from "vitest";

import {
  SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS,
  USER_ACTIVITY_PREFERENCE_KEY,
  isUserActivityRecent,
  touchUserUpdatedAt,
} from "../src/lib/user-activity";

describe("touchUserUpdatedAt", () => {
  it("updates the PostgreSQL control user timestamp", async () => {
    const { userId } = await provisionTestUser();
    const now = new Date("2026-06-26T12:34:56.789Z");
    expect(await touchUserUpdatedAt(env.HYPERDRIVE, userId, now)).toBe(true);
    const [row] = await drizzle(env.HYPERDRIVE)
      .select()
      .from(user)
      .where(eq(user.id, userId));
    expect(row?.updatedAt).toEqual(now);
  });

  it("returns false when no user row is touched", async () => {
    expect(await touchUserUpdatedAt(env.HYPERDRIVE, "missing-user")).toBe(
      false,
    );
  });
});

describe("isUserActivityRecent", () => {
  const now = new Date("2026-08-23T12:00:00.000Z");

  it("uses the user-db preference and a 72-hour active window", () => {
    expect(USER_ACTIVITY_PREFERENCE_KEY).toBe("system:last-active-at");
    expect(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS).toBe(72 * 60 * 60 * 1000);
  });

  const isoAgo = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("returns true for recent activity", () => {
    const active = isUserActivityRecent(isoAgo(60 * 60 * 1000), now);

    expect(active).toBe(true);
  });

  it("includes activity exactly 72 hours old", () => {
    const active = isUserActivityRecent(
      isoAgo(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS),
      now,
    );

    expect(active).toBe(true);
  });

  it("returns false once activity is older than 72 hours", () => {
    const active = isUserActivityRecent(
      isoAgo(SCHEDULED_AUTOMATION_ACTIVE_WINDOW_MS + 1),
      now,
    );

    expect(active).toBe(false);
  });

  it.each([
    { name: "the preference is missing", updatedAt: undefined },
    { name: "the timestamp is invalid", updatedAt: "not-a-date" },
    // touchUserActivity only ever writes ISO strings; anything else is
    // corrupt data and reads as inactive, even when numerically recent.
    { name: "the value is a raw number", updatedAt: now.getTime() - 1000 },
  ])("returns false when $name", ({ updatedAt }) => {
    const active = isUserActivityRecent(updatedAt, now);

    expect(active).toBe(false);
  });
});
