import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type {
  CreatedWorkspaceFileShare,
  CreateWorkspaceFileShareResult,
} from "../src/services/workspace-file-share";

function expectShare(
  result: CreateWorkspaceFileShareResult,
): CreatedWorkspaceFileShare {
  if ("conflict" in result) throw new Error("unexpected share conflict");
  return result;
}

describe("workspace file shares", () => {
  it("keeps one stable active link per file and rebuilds it after revocation", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = {
      ownerUserId,
      path: "/project/report.pdf",
      fileSize: 1_024,
      fileUpdatedAt: 123,
      fileRevision: crypto.randomUUID(),
    };

    const results = await Promise.all(
      Array.from({ length: 4 }, () => userData.createWorkspaceFileShare(input)),
    );
    const shares = results.map(expectShare);
    expect(new Set(shares.map((share) => share.id)).size).toBe(1);
    expect(new Set(shares.map((share) => share.secret)).size).toBe(1);
    expect(shares[0]?.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      (
        await userData.query(
          `SELECT COUNT(*)
           FROM workspace_file_shares
           WHERE owner_user_id = ? AND path = ? AND revoked_at IS NULL`,
          [ownerUserId, input.path],
        )
      ).rows,
    ).toEqual([[1]]);

    await expect(userData.getWorkspaceFileShare(input)).resolves.toEqual(
      shares[0],
    );
    await expect(
      userData.resolveWorkspaceFileShare({
        id: shares[0]!.id,
        secret: shares[0]!.secret,
      }),
    ).resolves.toMatchObject({
      ownerUserId,
      path: input.path,
      fileSize: input.fileSize,
      fileUpdatedAt: input.fileUpdatedAt,
      fileRevision: input.fileRevision,
    });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: shares[0]!.id,
        secret: "A".repeat(43),
      }),
    ).resolves.toBeNull();

    await userData.revokeWorkspaceFileShare({
      ownerUserId,
      id: shares[0]!.id,
    });
    await expect(userData.getWorkspaceFileShare(input)).resolves.toBeNull();
    await expect(
      userData.resolveWorkspaceFileShare({
        id: shares[0]!.id,
        secret: shares[0]!.secret,
      }),
    ).resolves.toBeNull();

    const replacement = expectShare(
      await userData.createWorkspaceFileShare(input),
    );
    expect(replacement.id).not.toBe(shares[0]!.id);
    expect(replacement.secret).not.toBe(shares[0]!.secret);
    await expect(userData.getWorkspaceFileShare(input)).resolves.toEqual(
      replacement,
    );

    await userData.revokeWorkspaceFileShares({ path: input.path });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: replacement.id,
        secret: replacement.secret,
      }),
    ).resolves.toBeNull();
  });

  it("requires a matching CAS before replacing a different file revision", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const original = {
      ownerUserId,
      path: "/report.pdf",
      fileSize: 10,
      fileUpdatedAt: 1,
      fileRevision: crypto.randomUUID(),
    };
    const first = expectShare(
      await userData.createWorkspaceFileShare(original),
    );
    const changed = {
      ...original,
      fileSize: 11,
      fileUpdatedAt: 2,
      fileRevision: crypto.randomUUID(),
    };

    await expect(userData.getWorkspaceFileShare(changed)).resolves.toBeNull();
    await expect(
      userData.resolveWorkspaceFileShare({
        id: first.id,
        secret: first.secret,
      }),
    ).resolves.toMatchObject({ fileRevision: original.fileRevision });

    await expect(userData.createWorkspaceFileShare(changed)).resolves.toEqual({
      conflict: true,
      activeShareId: first.id,
    });
    await expect(
      userData.createWorkspaceFileShare({
        ...changed,
        replaceActiveShareId: crypto.randomUUID(),
      }),
    ).resolves.toEqual({
      conflict: true,
      activeShareId: first.id,
    });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: first.id,
        secret: first.secret,
      }),
    ).resolves.toMatchObject({ fileRevision: original.fileRevision });
    const second = expectShare(
      await userData.createWorkspaceFileShare({
        ...changed,
        replaceActiveShareId: first.id,
      }),
    );
    expect(second.id).not.toBe(first.id);
    expect(second.secret).not.toBe(first.secret);
    await expect(
      userData.resolveWorkspaceFileShare({
        id: first.id,
        secret: first.secret,
      }),
    ).resolves.toBeNull();
  });

  it("revokes descendants of an emoji directory without touching a similar sibling", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const descendant = expectShare(
      await userData.createWorkspaceFileShare({
        ownerUserId,
        path: "/📁/nested/report.pdf",
        fileSize: 10,
        fileUpdatedAt: 1,
        fileRevision: crypto.randomUUID(),
      }),
    );
    const sibling = expectShare(
      await userData.createWorkspaceFileShare({
        ownerUserId,
        path: "/📁-archive/report.pdf",
        fileSize: 20,
        fileUpdatedAt: 2,
        fileRevision: crypto.randomUUID(),
      }),
    );

    await userData.revokeWorkspaceFileShares({
      path: "/📁",
      includeDescendants: true,
    });

    await expect(
      userData.resolveWorkspaceFileShare({
        id: descendant.id,
        secret: descendant.secret,
      }),
    ).resolves.toBeNull();
    await expect(
      userData.resolveWorkspaceFileShare({
        id: sibling.id,
        secret: sibling.secret,
      }),
    ).resolves.toMatchObject({ path: "/📁-archive/report.pdf" });
    await expect(
      userData.listWorkspaceFileShares({ ownerUserId, limit: 100 }),
    ).resolves.toMatchObject({
      shares: [{ id: sibling.id, path: "/📁-archive/report.pdf" }],
    });
  });

  it("bounds revoked history across repeated stop and reshare cycles", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = {
      ownerUserId,
      path: "/archive/report.pdf",
      fileSize: 100,
      fileUpdatedAt: 10,
      fileRevision: crypto.randomUUID(),
    };
    const revokedShares: Array<{ id: string; secret: string }> = [];

    for (let cycle = 0; cycle < 4; cycle += 1) {
      const result = expectShare(
        await userData.createWorkspaceFileShare(input),
      );
      revokedShares.push({ id: result.id, secret: result.secret });

      await userData.revokeWorkspaceFileShare({
        ownerUserId,
        id: result.id,
      });
      await expect(
        userData.resolveWorkspaceFileShare({
          id: result.id,
          secret: result.secret,
        }),
      ).resolves.toBeNull();
      expect(
        (
          await userData.query(
            `SELECT COUNT(*),
                    SUM(CASE WHEN revoked_at IS NOT NULL THEN 1 ELSE 0 END)
             FROM workspace_file_shares
             WHERE owner_user_id = ? AND path = ?`,
            [ownerUserId, input.path],
          )
        ).rows,
      ).toEqual([[1, 1]]);
    }

    const activeResult = expectShare(
      await userData.createWorkspaceFileShare(input),
    );
    expect(
      (
        await userData.query(
          `SELECT COUNT(*),
                  SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END)
           FROM workspace_file_shares
           WHERE owner_user_id = ? AND path = ?`,
          [ownerUserId, input.path],
        )
      ).rows,
    ).toEqual([[1, 1]]);
    expect(revokedShares.some((share) => share.id === activeResult.id)).toBe(
      false,
    );
    for (const share of revokedShares) {
      await expect(
        userData.resolveWorkspaceFileShare(share),
      ).resolves.toBeNull();
    }
  });

  it("lists active shares in stable keyset pages", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const fixtures = [
      { path: "/oldest.txt", createdAt: "2026-08-01T00:00:00.000Z" },
      { path: "/older.txt", createdAt: "2026-08-02T00:00:00.000Z" },
      { path: "/newer.txt", createdAt: "2026-08-03T00:00:00.000Z" },
      { path: "/newest.txt", createdAt: "2026-08-04T00:00:00.000Z" },
    ];
    const created = new Map<string, CreatedWorkspaceFileShare>();

    for (const [index, fixture] of fixtures.entries()) {
      const share = expectShare(
        await userData.createWorkspaceFileShare({
          ownerUserId,
          path: fixture.path,
          fileSize: index + 1,
          fileUpdatedAt: index + 1,
          fileRevision: crypto.randomUUID(),
        }),
      );
      created.set(fixture.path, share);
      await userData.query(
        "UPDATE workspace_file_shares SET created_at = ? WHERE id = ?",
        [fixture.createdAt, share.id],
      );
    }

    const firstPage = await userData.listWorkspaceFileShares({
      ownerUserId,
      limit: 2,
    });
    expect(firstPage.shares.map((share) => share.path)).toEqual([
      "/newest.txt",
      "/newer.txt",
    ]);
    expect(firstPage.shares.map((share) => share.id)).toEqual([
      created.get("/newest.txt")?.id,
      created.get("/newer.txt")?.id,
    ]);
    expect(firstPage.shares.map((share) => share.fileSize)).toEqual([4, 3]);
    expect(firstPage.shares.every((share) => !("secret" in share))).toBe(true);
    expect(firstPage.nextCursor).toEqual({
      createdAt: "2026-08-03T00:00:00.000Z",
      id: created.get("/newer.txt")?.id,
    });

    const secondPage = await userData.listWorkspaceFileShares({
      ownerUserId,
      limit: 2,
      cursor: firstPage.nextCursor!,
    });
    expect(secondPage.shares.map((share) => share.path)).toEqual([
      "/older.txt",
      "/oldest.txt",
    ]);
    expect(secondPage.nextCursor).toBeNull();

    await userData.revokeWorkspaceFileShare({
      ownerUserId,
      id: created.get("/newest.txt")!.id,
    });
    const afterRevoke = await userData.listWorkspaceFileShares({
      ownerUserId,
      limit: 100,
    });
    expect(afterRevoke.shares.map((share) => share.path)).not.toContain(
      "/newest.txt",
    );
  });

  it("does not list a grant whose signing verifier is stale", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const share = expectShare(
      await userData.createWorkspaceFileShare({
        ownerUserId,
        path: "/stale.txt",
        fileSize: 1,
        fileUpdatedAt: 1,
        fileRevision: crypto.randomUUID(),
      }),
    );
    await userData.query(
      "UPDATE workspace_file_shares SET token_hash = ? WHERE id = ?",
      ["stale-signing-verifier", share.id],
    );

    await expect(
      userData.listWorkspaceFileShares({ ownerUserId, limit: 50 }),
    ).resolves.toEqual({ shares: [], nextCursor: null });
  });

  it("rejects grants whose owner does not match the UserData object", async () => {
    const ownerUserId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = {
      ownerUserId: otherUserId,
      path: "/report.pdf",
      fileSize: 1,
      fileUpdatedAt: 1,
      fileRevision: crypto.randomUUID(),
    };

    await runInDurableObject(userData, async (instance) => {
      await expect(instance.createWorkspaceFileShare(input)).rejects.toThrow(
        "Invalid workspace file share owner",
      );
      await expect(instance.getWorkspaceFileShare(input)).rejects.toThrow(
        "Invalid workspace file share owner",
      );
      await expect(
        instance.listWorkspaceFileShares({
          ownerUserId: otherUserId,
          limit: 50,
        }),
      ).rejects.toThrow("Invalid workspace file share owner");
      await expect(
        instance.listWorkspaceFileShares({
          ownerUserId,
          limit: 101,
        }),
      ).rejects.toThrow("Invalid workspace file share list limit");
    });
  });
});
