import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { CreatedWorkspaceFileShare } from "../src/services/workspace-file-share";
import { queryTenant, tenantStore } from "./postgres-helpers";

describe("workspace file shares", () => {
  it("keeps one stable link per path and rebuilds it after revocation", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = { ownerUserId, path: "/project/report.pdf" };

    const shares = await Promise.all(
      Array.from({ length: 4 }, () => userData.createWorkspaceFileShare(input)),
    );
    expect(new Set(shares.map((share) => share.id)).size).toBe(1);
    expect(new Set(shares.map((share) => share.secret)).size).toBe(1);
    expect(shares[0]?.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      (
        await queryTenant(
          ownerUserId,
          `SELECT COUNT(*)
           FROM workspace_file_shares
           WHERE owner_user_id = $1 AND path = $2`,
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
    ).resolves.toEqual({ ownerUserId, path: input.path });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: shares[0]!.id,
        secret: "A".repeat(43),
      }),
    ).resolves.toBeNull();

    await expect(
      userData.revokeWorkspaceFileShare({
        ownerUserId,
        id: shares[0]!.id,
      }),
    ).resolves.toBe(true);
    await expect(
      userData.revokeWorkspaceFileShare({
        ownerUserId,
        id: shares[0]!.id,
      }),
    ).resolves.toBe(false);
    await expect(userData.getWorkspaceFileShare(input)).resolves.toBeNull();
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT COUNT(*) FROM workspace_file_shares WHERE id = $1",
          [shares[0]!.id],
        )
      ).rows,
    ).toEqual([[0]]);

    const replacement = await userData.createWorkspaceFileShare(input);
    expect(replacement.id).not.toBe(shares[0]!.id);
    expect(replacement.secret).not.toBe(shares[0]!.secret);
    await expect(
      userData.revokeWorkspaceFileShares({ ownerUserId, path: input.path }),
    ).resolves.toBe(true);
    await expect(
      userData.revokeWorkspaceFileShares({ ownerUserId, path: input.path }),
    ).resolves.toBe(false);
    await expect(
      userData.resolveWorkspaceFileShare({
        id: replacement.id,
        secret: replacement.secret,
      }),
    ).resolves.toBeNull();
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT COUNT(*) FROM workspace_file_shares WHERE id = $1",
          [replacement.id],
        )
      ).rows,
    ).toEqual([[0]]);
  });

  it("replaces an unusable verifier without changing path semantics", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = { ownerUserId, path: "/report.pdf" };
    const first = await userData.createWorkspaceFileShare(input);

    const stored = (
      await queryTenant(
        ownerUserId,
        `SELECT secret_verifier
         FROM workspace_file_shares
         WHERE id = $1`,
        [first.id],
      )
    ).rows[0]?.[0];
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toBe(first.secret);

    await queryTenant(
      ownerUserId,
      "UPDATE workspace_file_shares SET secret_verifier = $1 WHERE id = $2",
      ["stale-signing-verifier", first.id],
    );
    await expect(userData.getWorkspaceFileShare(input)).resolves.toBeNull();

    const second = await userData.createWorkspaceFileShare(input);
    expect(second.id).not.toBe(first.id);
    expect(second.secret).not.toBe(first.secret);
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT COUNT(*) FROM workspace_file_shares WHERE id = $1",
          [first.id],
        )
      ).rows,
    ).toEqual([[0]]);
    await expect(
      userData.resolveWorkspaceFileShare({
        id: first.id,
        secret: first.secret,
      }),
    ).resolves.toBeNull();
    await expect(
      userData.resolveWorkspaceFileShare({
        id: second.id,
        secret: second.secret,
      }),
    ).resolves.toEqual({ ownerUserId, path: input.path });
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT COUNT(*) FROM workspace_file_shares WHERE path = $1",
          [input.path],
        )
      ).rows,
    ).toEqual([[1]]);
  });

  it("revokes an exact path without revoking descendants or similar siblings", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const exact = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/📁",
    });
    const descendant = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/📁/nested/report.pdf",
    });
    const sibling = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/📁-archive/report.pdf",
    });

    await expect(
      userData.revokeWorkspaceFileShares({ ownerUserId, path: "/📁" }),
    ).resolves.toBe(true);
    await expect(
      userData.resolveWorkspaceFileShare({
        id: exact.id,
        secret: exact.secret,
      }),
    ).resolves.toBeNull();
    await expect(
      userData.resolveWorkspaceFileShare({
        id: descendant.id,
        secret: descendant.secret,
      }),
    ).resolves.toEqual({
      ownerUserId,
      path: "/📁/nested/report.pdf",
    });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: sibling.id,
        secret: sibling.secret,
      }),
    ).resolves.toEqual({
      ownerUserId,
      path: "/📁-archive/report.pdf",
    });
  });

  it("batch-revokes exact ids without touching a replacement at the same path", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const old = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/replaced.txt",
    });
    await userData.revokeWorkspaceFileShare({ ownerUserId, id: old.id });
    const replacement = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/replaced.txt",
    });

    await expect(
      userData.revokeWorkspaceFileSharesById({
        ownerUserId,
        ids: [old.id],
      }),
    ).resolves.toEqual({ revokedIds: [] });
    await expect(
      userData.resolveWorkspaceFileShare({
        id: replacement.id,
        secret: replacement.secret,
      }),
    ).resolves.toEqual({ ownerUserId, path: "/replaced.txt" });

    const first = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/first.txt",
    });
    const second = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/second.txt",
    });
    await expect(
      userData.revokeWorkspaceFileSharesById({
        ownerUserId,
        ids: [first.id, first.id, crypto.randomUUID(), second.id],
      }),
    ).resolves.toEqual({ revokedIds: [first.id, second.id] });
    await expect(
      userData.revokeWorkspaceFileSharesById({
        ownerUserId,
        ids: [first.id, second.id],
      }),
    ).resolves.toEqual({ revokedIds: [] });
    expect(
      (
        await queryTenant(
          ownerUserId,
          "SELECT COUNT(*) FROM workspace_file_shares WHERE id IN ($1, $2)",
          [first.id, second.id],
        )
      ).rows,
    ).toEqual([[0]]);
  });

  it("batch-revokes 100 unique ids on PostgreSQL", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const ids = Array.from({ length: 100 }, () => crypto.randomUUID());
    const inputIds = [...ids].reverse();

    await runInDurableObject(userData, async (instance, state) => {
      const store = tenantStore(ownerUserId);

      for (const [index, id] of ids.entries()) {
        await store.sql.exec(
          `INSERT INTO workspace_file_shares
            (id, owner_user_id, path, secret_verifier, created_at)
           VALUES ($1, $2, $3, $4, $5)`,
          id,
          ownerUserId,
          `/batch/${index}.txt`,
          "test-verifier",
          "2026-08-01T00:00:00.000Z",
        );
      }

      await expect(
        instance.revokeWorkspaceFileSharesById({
          ownerUserId,
          ids: inputIds,
        }),
      ).resolves.toEqual({ revokedIds: inputIds });
      expect(
        [
          ...(await store.sql.exec<{ count: number }>(
            `SELECT COUNT(*) AS count
             FROM workspace_file_shares`,
          )),
        ][0]?.count,
      ).toBe(0);
    });
  });

  it("physically deletes rows across repeated stop and reshare cycles", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const input = { ownerUserId, path: "/archive/report.pdf" };
    const revokedShares: Array<
      Pick<CreatedWorkspaceFileShare, "id" | "secret">
    > = [];

    for (let cycle = 0; cycle < 4; cycle += 1) {
      const share = await userData.createWorkspaceFileShare(input);
      revokedShares.push({ id: share.id, secret: share.secret });
      await userData.revokeWorkspaceFileShare({ ownerUserId, id: share.id });
      expect(
        (
          await queryTenant(
            ownerUserId,
            `SELECT COUNT(*)
             FROM workspace_file_shares
             WHERE owner_user_id = $1 AND path = $2`,
            [ownerUserId, input.path],
          )
        ).rows,
      ).toEqual([[0]]);
    }

    const active = await userData.createWorkspaceFileShare(input);
    expect(
      (
        await queryTenant(
          ownerUserId,
          `SELECT COUNT(*)
           FROM workspace_file_shares
           WHERE owner_user_id = $1 AND path = $2`,
          [ownerUserId, input.path],
        )
      ).rows,
    ).toEqual([[1]]);
    expect(revokedShares.some((share) => share.id === active.id)).toBe(false);
    for (const share of revokedShares) {
      await expect(
        userData.resolveWorkspaceFileShare(share),
      ).resolves.toBeNull();
    }
  });

  it("lists shares in stable keyset pages without exposing secrets", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const fixtures = [
      { path: "/oldest.txt", createdAt: "2026-08-01T00:00:00.000Z" },
      { path: "/older.txt", createdAt: "2026-08-02T00:00:00.000Z" },
      { path: "/newer.txt", createdAt: "2026-08-03T00:00:00.000Z" },
      { path: "/newest.txt", createdAt: "2026-08-04T00:00:00.000Z" },
    ];
    const created = new Map<string, CreatedWorkspaceFileShare>();

    for (const fixture of fixtures) {
      const share = await userData.createWorkspaceFileShare({
        ownerUserId,
        path: fixture.path,
      });
      created.set(fixture.path, share);
      await queryTenant(
        ownerUserId,
        "UPDATE workspace_file_shares SET created_at = $1 WHERE id = $2",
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
    expect(firstPage.shares.every((share) => !("secret" in share))).toBe(true);
    expect(firstPage.shares.every((share) => !("fileSize" in share))).toBe(
      true,
    );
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
  });

  it("advances the scan cursor past a stale signing verifier", async () => {
    const ownerUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));
    const older = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/older.txt",
    });
    const newer = await userData.createWorkspaceFileShare({
      ownerUserId,
      path: "/newer.txt",
    });
    await queryTenant(
      ownerUserId,
      "UPDATE workspace_file_shares SET created_at = $1 WHERE id = $2",
      ["2026-08-01T00:00:00.000Z", older.id],
    );
    await queryTenant(
      ownerUserId,
      `UPDATE workspace_file_shares
       SET created_at = $1, secret_verifier = $2
       WHERE id = $3`,
      ["2026-08-02T00:00:00.000Z", "stale", newer.id],
    );

    const firstPage = await userData.listWorkspaceFileShares({
      ownerUserId,
      limit: 1,
    });
    expect(firstPage.shares).toEqual([]);
    expect(firstPage.nextCursor).toEqual({
      createdAt: "2026-08-02T00:00:00.000Z",
      id: newer.id,
    });
    await expect(
      userData.listWorkspaceFileShares({
        ownerUserId,
        limit: 1,
        cursor: firstPage.nextCursor!,
      }),
    ).resolves.toEqual({
      shares: [
        {
          id: older.id,
          path: "/older.txt",
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
  });

  it("rejects mismatched owners and malformed management inputs", async () => {
    const ownerUserId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const userData = env.UserData.get(env.UserData.idFromName(ownerUserId));

    await runInDurableObject(userData, async (instance) => {
      await expect(
        instance.createWorkspaceFileShare({
          ownerUserId: otherUserId,
          path: "/report.pdf",
        }),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.getWorkspaceFileShare({
          ownerUserId: otherUserId,
          path: "/report.pdf",
        }),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.revokeWorkspaceFileShares({
          ownerUserId: otherUserId,
          path: "/report.pdf",
        }),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.revokeWorkspaceFileSharesById({
          ownerUserId: otherUserId,
          ids: [],
        }),
      ).rejects.toThrow("Invalid UserData owner");
      await expect(
        instance.createWorkspaceFileShare({ ownerUserId, path: "relative" }),
      ).rejects.toThrow("Invalid workspace file share");
      await expect(
        instance.listWorkspaceFileShares({ ownerUserId, limit: 101 }),
      ).rejects.toThrow("Invalid workspace file share list limit");
      await expect(
        instance.revokeWorkspaceFileSharesById({
          ownerUserId,
          ids: ["not-a-share-id"],
        }),
      ).rejects.toThrow("Invalid workspace file share id");
      await expect(
        instance.revokeWorkspaceFileSharesById({
          ownerUserId,
          ids: Array.from({ length: 101 }, () => crypto.randomUUID()),
        }),
      ).rejects.toThrow("Invalid workspace file share revoke batch");
      await expect(
        instance.resolveWorkspaceFileShare({
          id: "not-a-share-id",
          secret: "not-a-secret",
        }),
      ).resolves.toBeNull();
    });
  });
});
