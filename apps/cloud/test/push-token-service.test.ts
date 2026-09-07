import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { getTenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import {
  type DevicePushTokenClaim,
  type DevicePushTokenRow,
  listActiveDevicePushTokens,
  registerDevicePushToken,
  revokeDevicePushToken,
} from "../src/services/push-token";

async function createTenantDbFixture() {
  const userId = crypto.randomUUID();
  const userData = { ...env, IS_DEV: "1" };
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: "Push Token User",
  });
  const db = await getTenantDb(userId, userData);
  return { db, userId };
}

type UserContext = Awaited<ReturnType<typeof createTenantDbFixture>>;

function register(
  user: UserContext,
  params: Parameters<typeof registerDevicePushToken>[2],
) {
  return registerDevicePushToken(env.HYPERDRIVE, user.userId, params);
}

function list(user: UserContext) {
  return listActiveDevicePushTokens(env.HYPERDRIVE, user.userId);
}

function claim(row: DevicePushTokenRow): DevicePushTokenClaim {
  if (row.deviceId === null || row.claimId === null) {
    throw new Error("test registration is missing its claim");
  }
  return { token: row.token, deviceId: row.deviceId, claimId: row.claimId };
}

function revoke(user: UserContext, registration: DevicePushTokenRow) {
  return revokeDevicePushToken(
    env.HYPERDRIVE,
    user.userId,
    claim(registration),
  );
}

describe("push token service", () => {
  it("rolls back token transfer if the new installation cannot be registered", async () => {
    const user = await createTenantDbFixture();
    const original = await register(user, {
      token: "ExponentPushToken[atomic-transfer]",
      platform: "ios",
      deviceId: "original-installation",
    });
    await expect(
      registerDevicePushToken(env.HYPERDRIVE, crypto.randomUUID(), {
        token: original.token,
        platform: "ios",
        deviceId: "new-installation",
      }),
    ).rejects.toMatchObject({ code: "23503" });
    expect(await list(user)).toMatchObject([
      { token: original.token, claimId: original.claimId },
    ]);
  });

  it("keeps a single active owner when the same token is claimed concurrently", async () => {
    const first = await createTenantDbFixture();
    const second = await createTenantDbFixture();
    const registrations = await Promise.all(
      [first, second].map((user, index) =>
        register(user, {
          token: "ExponentPushToken[concurrent-owner]",
          platform: "ios",
          deviceId: `concurrent-installation-${index}`,
        }),
      ),
    );
    const active = [...(await list(first)), ...(await list(second))];
    expect(active).toHaveLength(1);
    expect(registrations.map((row) => row.claimId)).toContain(
      active[0].claimId,
    );
  });

  it("inserts active tokens and lists newest first", async () => {
    const user = await createTenantDbFixture();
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
    const user = await createTenantDbFixture();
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
    const user = await createTenantDbFixture();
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
    const user = await createTenantDbFixture();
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
    const userA = await createTenantDbFixture();
    const userB = await createTenantDbFixture();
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
    const userA = await createTenantDbFixture();
    const userB = await createTenantDbFixture();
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
    const userA = await createTenantDbFixture();
    const userB = await createTenantDbFixture();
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
    const user = await createTenantDbFixture();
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
