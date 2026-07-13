import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb } from "../src/lib/user-db";
import {
  type DevicePushTokenClaim,
  type DevicePushTokenRow,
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

type UserContext = Awaited<ReturnType<typeof createUserDb>>;

function register(
  user: UserContext,
  params: Parameters<typeof registerDevicePushToken>[3],
) {
  return registerDevicePushToken(
    env.liaoran_control,
    user.userId,
    user.db,
    params,
  );
}

function list(user: UserContext) {
  return listActiveDevicePushTokens(
    env.liaoran_control,
    user.userId,
    user.db,
  );
}

function claim(row: DevicePushTokenRow): DevicePushTokenClaim {
  if (row.deviceId === null || row.claimId === null) {
    throw new Error("test registration is missing its claim");
  }
  return { token: row.token, deviceId: row.deviceId, claimId: row.claimId };
}

function revoke(user: UserContext, registration: DevicePushTokenRow) {
  return revokeDevicePushToken(
    env.liaoran_control,
    user.userId,
    user.db,
    claim(registration),
  );
}

describe("push token service", () => {
  it("inserts active tokens and lists newest first", async () => {
    const user = await createUserDb();
    await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "install-a",
      appVersion: "0.1.0",
    });
    await register(user, {
      token: "ExponentPushToken[token-b]",
      platform: "android",
      deviceId: "install-b",
      appVersion: "0.1.0",
    });

    const rows = await list(user);
    expect(rows.map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
      "ExponentPushToken[token-a]",
    ]);
  });

  it("upserts an existing token and clears revocation", async () => {
    const user = await createUserDb();
    const first = await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "old-install",
      appVersion: "0.1.0",
    });
    await revoke(user, first);
    await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "new-install",
      appVersion: "0.2.0",
    });

    const [row] = await list(user);
    expect(row).toMatchObject({
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "new-install",
      appVersion: "0.2.0",
      revokedAt: null,
    });
  });

  it("revokes tokens without deleting history", async () => {
    const user = await createUserDb();
    const registration = await register(user, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "install-a",
      appVersion: null,
    });

    await revoke(user, registration);

    expect(await list(user)).toEqual([]);
  });

  it("keeps only the 20 newest tokens active", async () => {
    const user = await createUserDb();
    for (let i = 0; i < 21; i += 1) {
      await register(user, {
        token: `ExponentPushToken[token-${i}]`,
        platform: "ios",
        deviceId: `install-${i}`,
      });
    }

    const rows = await list(user);
    expect(rows).toHaveLength(20);
    expect(rows.at(-1)?.token).toBe("ExponentPushToken[token-1]");
    expect(rows.some((row) => row.token === "ExponentPushToken[token-0]")).toBe(
      false,
    );
  });

  it("transfers one installation to the latest authenticated account", async () => {
    const userA = await createUserDb();
    const userB = await createUserDb();
    await register(userA, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "shared-install",
    });

    await register(userB, {
      token: "ExponentPushToken[token-b]",
      platform: "ios",
      deviceId: "shared-install",
    });

    expect(await list(userA)).toEqual([]);
    expect((await list(userB)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
    ]);
  });

  it("does not let a delayed old-account revoke clear the new owner", async () => {
    const userA = await createUserDb();
    const userB = await createUserDb();
    const registrationA = await register(userA, {
      token: "ExponentPushToken[token-a]",
      platform: "ios",
      deviceId: "shared-install",
    });
    await register(userB, {
      token: "ExponentPushToken[token-b]",
      platform: "ios",
      deviceId: "shared-install",
    });

    await revoke(userA, registrationA);

    expect((await list(userB)).map((row) => row.token)).toEqual([
      "ExponentPushToken[token-b]",
    ]);
  });

  it("moves a reused Expo token to the new installation only", async () => {
    const userA = await createUserDb();
    const userB = await createUserDb();
    await register(userA, {
      token: "ExponentPushToken[reused-token]",
      platform: "ios",
      deviceId: "old-install",
    });

    await register(userB, {
      token: "ExponentPushToken[reused-token]",
      platform: "ios",
      deviceId: "new-install",
    });

    expect(await list(userA)).toEqual([]);
    expect((await list(userB)).map((row) => row.token)).toEqual([
      "ExponentPushToken[reused-token]",
    ]);
  });

  it("rejects a stale revoke after the same user and token make a new claim", async () => {
    const user = await createUserDb();
    const first = await register(user, {
      token: "ExponentPushToken[same-token]",
      platform: "ios",
      deviceId: "install-1",
    });
    const second = await register(user, {
      token: "ExponentPushToken[same-token]",
      platform: "ios",
      deviceId: "install-2",
    });

    await expect(revoke(user, first)).resolves.toBe(false);

    const [active] = await list(user);
    expect(active).toMatchObject({
      token: second.token,
      deviceId: second.deviceId,
      claimId: second.claimId,
      revokedAt: null,
    });
  });
});
