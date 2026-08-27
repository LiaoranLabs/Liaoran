import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("workspace file shares", () => {
  it("resolves only active grants with the matching secret", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const share = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/project/report.pdf",
      fileSize: 1_024,
      fileUpdatedAt: 123,
      fileRevision: crypto.randomUUID(),
    });

    await expect(
      userData.resolveWorkspaceFileShare({
        id: share.id,
        secret: share.secret,
      }),
    ).resolves.toMatchObject({
      ownerUserId,
      path: "/project/report.pdf",
      fileSize: 1_024,
      fileUpdatedAt: 123,
    });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: share.id,
        secret: "A".repeat(43),
      }),
    ).resolves.toBeNull();

    await userData.revokeWorkspaceFileShare({ ownerUserId, id: share.id });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: share.id,
        secret: share.secret,
      }),
    ).resolves.toBeNull();
  });

  it("rejects grants whose owner does not match the UserData object", async () => {
    const ownerUserId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));

    await expect(
      userData.createWorkspaceFileShare({
        ownerUserId: otherUserId,
        path: "/report.pdf",
        fileSize: 1,
        fileUpdatedAt: 1,
        fileRevision: crypto.randomUUID(),
      }),
    ).rejects.toThrow("Invalid workspace file share owner");
  });
});
