import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import {
  listActiveDevicePushTokens,
  registerDevicePushToken,
  revokeDevicePushToken,
} from "../src/services/push-token";

async function createUserDb() {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager({ ...env, IS_DEV: "1" });
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Push Token User",
  });
  const db = await getUserDb(userId, userData);
  return { db, userId };
}

describe("push token service", () => {
  it("inserts active tokens and lists newest first", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "install-a",
      appVersion: "0.1.0",
    });
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
      deviceId: "install-b",
      appVersion: "0.1.0",
    });

    const rows = await listActiveDevicePushTokens(db);
    expect(rows.map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
      "ExponentPushToken[token-a]",
    ]);
  });

  it("upserts an existing token and clears revocation", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "old-install",
      appVersion: "0.1.0",
    });
    await revokeDevicePushToken(db, "ExponentPushToken[token-a]");
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "new-install",
      appVersion: "0.2.0",
    });

    const [row] = await listActiveDevicePushTokens(db);
    expect(row).toMatchObject({
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "new-install",
      appVersion: "0.2.0",
      revokedAt: null,
    });
  });

  it("revokes tokens without deleting history", async () => {
    const { db } = await createUserDb();
    await registerDevicePushToken(db, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: null,
      appVersion: null,
    });

    await revokeDevicePushToken(db, "ExponentPushToken[token-a]");

    expect(await listActiveDevicePushTokens(db)).toEqual([]);
  });

  it("keeps only the 20 newest tokens active", async () => {
    const { db } = await createUserDb();
    for (let i = 0; i < 21; i += 1) {
      await registerDevicePushToken(db, {
        token: `ExponentPushToken[token-${i}]`,
        platform: "ios",
      });
    }

    const rows = await listActiveDevicePushTokens(db);
    expect(rows).toHaveLength(20);
    expect(rows.at(-1)?.token).toBe("ExponentPushToken[token-1]");
    expect(rows.some((row) => row.token === "ExponentPushToken[token-0]")).toBe(
      false,
    );
  });
});
