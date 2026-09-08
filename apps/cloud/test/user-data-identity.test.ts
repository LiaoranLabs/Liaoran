import { SYNC_PROTOCOL_VERSION } from "@liaoran/shared";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";
import * as globalSchema from "../src/db/schema/global";
import { UserData } from "../src/user-data";
import { queryTenant } from "./postgres-helpers";

describe("UserData tenant identity", () => {
  it("restores a share's user ID from DO storage in a fresh instance", async () => {
    const ownerUserId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const share = await stub.createWorkspaceFileShare({
      ownerUserId,
      path: "/private.txt",
    });
    await runInDurableObject(stub, async (_instance, state) => {
      expect(await state.storage.get("identity:userId")).toBe(ownerUserId);
      const restarted = new UserData(state, env);
      expect(await restarted.resolveWorkspaceFileShare(share)).toEqual({
        ownerUserId,
        path: "/private.txt",
      });
      await expect(
        restarted.createWorkspaceFileShare({
          ownerUserId: crypto.randomUUID(),
          path: "/other.txt",
        }),
      ).rejects.toThrow("Invalid UserData owner");
    });
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT tenant_key FROM workspace_file_shares",
        )
      ).rows,
    ).toEqual([[ownerUserId]]);
  });

  it("recovers an anonymous ID-routed share through user routing metadata", async () => {
    const ownerUserId = crypto.randomUUID();
    const id = env.UserData.idFromName(ownerUserId);
    const db = createGlobalDb(env.HYPERDRIVE);
    await db.insert(globalSchema.user).values({
      id: ownerUserId,
      email: ownerUserId + "@test.local",
      name: "Routing",
      doId: id.toString(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const stub = env.UserData.get(id);
    const share = await stub.createWorkspaceFileShare({
      ownerUserId,
      path: "/route.txt",
    });
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.delete("identity:userId");
      const restarted = new UserData(state, env);
      expect(await restarted.resolveWorkspaceFileShare(share)).toEqual({
        ownerUserId,
        path: "/route.txt",
      });
      expect(await state.storage.get("identity:userId")).toBe(ownerUserId);
    });
  });

  it("initializes the correct tenant when an alarm restores reminder ownership", async () => {
    const userId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("reminders:userId", userId);
      const restarted = new UserData(state, env);
      await restarted.alarm();
      expect(await state.storage.get("identity:userId")).toBe(userId);
    });
    expect(
      (
        await queryTenant(
          userId,
          "SELECT protocol_version FROM sync_tenant_state",
        )
      ).rows,
    ).toEqual([[Number(SYNC_PROTOCOL_VERSION)]]);
    expect(
      (
        await queryTenant(
          crypto.randomUUID(),
          "SELECT generation FROM sync_tenant_state",
        )
      ).rows,
    ).toEqual([]);
  });

  it("rejects wrong-owner coordination calls before creating tenant metadata", async () => {
    const userId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const stub = env.UserData.get(env.UserData.idFromName(userId));
    await runInDurableObject(stub, async (instance) => {
      await expect(
        instance.afterEntityWrite(otherUserId, {
          head: 0,
          published: 0,
          changed: [],
        }),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.repairActiveUserReminders(otherUserId),
      ).rejects.toThrow("Invalid UserData owner");
    });
    const response = await stub.fetch("http://user-data/connect", {
      headers: { upgrade: "websocket", "x-liaoran-user-id": otherUserId },
    });
    expect(response.status).toBe(401);
    for (const id of [userId, otherUserId]) {
      expect(
        (await queryTenant(id, "SELECT generation FROM sync_tenant_state"))
          .rows,
      ).toEqual([]);
    }
    expect(
      await stub.resolveWorkspaceFileShare({
        id: crypto.randomUUID(),
        secret: "A".repeat(43),
      }),
    ).toBeNull();
  });
});
