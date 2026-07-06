import { beforeAll, describe, expect, it, vi } from "vitest";

import * as provision from "../src/agent/sandbox/provision";
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import { snapshotSandbox } from "../src/agent/sandbox/snapshot";
import type { UserDb } from "../src/lib/user-db";
import { provisionTestUser } from "./user-fixture";

const key = (p: string) => `wb-snap-${p}`;
let db: UserDb;

beforeAll(async () => {
  ({ db } = await provisionTestUser("Sandbox Snapshot"));
});

function envWith(
  createBackup: () => Promise<object>,
  deletes: string[] = [],
  opts: { running?: boolean } = {},
) {
  vi.spyOn(provision, "getProjectSandbox").mockReturnValue({
    createBackup,
  } as never);
  return {
    // The liveness probe goes through the RAW namespace stub (not
    // getProjectSandbox) — snapshotSandbox must skip cold containers.
    Sandbox: {
      getByName: () => ({
        isContainerRunning: async () => opts.running ?? true,
      }),
    } as never,
    IS_DEV: "1",
    BACKUP_BUCKET: {
      delete: async (k: string) => {
        deletes.push(k);
      },
    } as never,
  } as Pick<Env, "Sandbox" | "BACKUP_BUCKET" | "IS_DEV">;
}

describe("snapshotSandbox", () => {
  it("snapshots and stores the handle on the registry row", async () => {
    await touchSandbox(db, { sandboxKey: key("p1"), projectId: "p1" });
    await snapshotSandbox(
      envWith(async () => ({ id: "b1" })),
      db,
      key("p1"),
    );
    const row = await getSandboxRow(db, key("p1"));
    expect(JSON.parse(row!.backupJson!)).toMatchObject({ id: "b1" });
  });

  it("no-ops without a registry row (workbench never provisioned)", async () => {
    let called = 0;
    await snapshotSandbox(
      envWith(async () => {
        called += 1;
        return {};
      }),
      db,
      key("none"),
    );
    expect(called).toBe(0);
  });

  it("skips a non-running container and KEEPS the stored handle", async () => {
    // createBackup on a slept container would boot an empty disk and
    // clobber the good snapshot — the liveness guard must prevent it.
    let called = 0;
    await touchSandbox(db, { sandboxKey: key("cold"), projectId: "cold" });
    await setSandboxBackup(
      db,
      key("cold"),
      JSON.stringify({ id: "good" }),
    );
    await snapshotSandbox(
      envWith(
        async () => {
          called += 1;
          return { id: "empty" };
        },
        [],
        { running: false },
      ),
      db,
      key("cold"),
    );
    expect(called).toBe(0);
    const row = await getSandboxRow(db, key("cold"));
    expect(JSON.parse(row!.backupJson!)).toMatchObject({ id: "good" });
  });

  it("swallows createBackup failures (never blocks run settlement)", async () => {
    await touchSandbox(db, { sandboxKey: key("pf"), projectId: "pf" });
    let called = 0;
    await expect(
      snapshotSandbox(
        envWith(async () => {
          called += 1;
          throw new Error("boom");
        }),
        db,
        key("pf"),
      ),
    ).resolves.toBeUndefined();
    expect(called).toBe(1); // the guard let it through; the throw was swallowed
  });

  it("rolling-deletes the previous backup's R2 objects", async () => {
    const deletes: string[] = [];
    await touchSandbox(db, { sandboxKey: key("pr"), projectId: "pr" });
    await setSandboxBackup(
      db,
      key("pr"),
      // DirectoryBackup's field is `id` — a past bug read `backupId`
      // and silently never deleted anything.
      JSON.stringify({ id: "old" }),
    );
    await snapshotSandbox(
      envWith(async () => ({ id: "new" }), deletes),
      db,
      key("pr"),
    );
    expect(deletes.sort()).toEqual([
      "backups/old/data.sqsh",
      "backups/old/meta.json",
    ]);
    const row = await getSandboxRow(db, key("pr"));
    expect(JSON.parse(row!.backupJson!)).toMatchObject({ id: "new" });
  });
});
