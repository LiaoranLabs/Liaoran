import { beforeEach, describe, expect, it } from "vitest";

import {
  SANDBOX_IDLE_TTL_MS,
  SANDBOX_MAX_IDLE_MS,
  deleteSandboxRow,
  getSandboxRow,
  listExpiredSandboxes,
  listSandboxes,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import type { UserDb } from "../src/lib/user-db";
import { provisionTestUser } from "./user-fixture";

const key = (p: string) => `wb-reg-${p}`;
let db: UserDb;

beforeEach(async () => {
  ({ db } = await provisionTestUser("Sandbox Registry"));
});

describe("sandbox registry (user-DB table)", () => {
  it("touch upserts and refreshes lastUsedAt", async () => {
    await touchSandbox(db, { sandboxKey: key("p1"), projectId: "p1" });
    const first = await getSandboxRow(db, key("p1"));
    expect(first?.projectId).toBe("p1");
    await touchSandbox(db, { sandboxKey: key("p1"), projectId: "p1" });
    const second = await getSandboxRow(db, key("p1"));
    expect(Date.parse(second!.lastUsedAt)).toBeGreaterThanOrEqual(
      Date.parse(first!.lastUsedAt),
    );
  });

  it("touch preserves an existing backup handle", async () => {
    await touchSandbox(db, { sandboxKey: key("keep"), projectId: "keep" });
    await setSandboxBackup(db, key("keep"), JSON.stringify({ id: "b0" }));
    await touchSandbox(db, { sandboxKey: key("keep"), projectId: "keep" });
    const row = await getSandboxRow(db, key("keep"));
    expect(row?.backupJson).toBe(JSON.stringify({ id: "b0" }));
  });

  it("lists idle rows as expired — unless they hold a snapshot", async () => {
    await touchSandbox(db, { sandboxKey: key("idle"), projectId: "idle" });
    await touchSandbox(db, {
      sandboxKey: key("snapped"),
      projectId: "snapped",
    });
    await setSandboxBackup(db, key("snapped"), JSON.stringify({ id: "b1" }));
    const future = new Date(Date.now() + SANDBOX_IDLE_TTL_MS + 1000);
    const keys = (await listExpiredSandboxes(db, future)).map(
      (r) => r.sandboxKey,
    );
    expect(keys).toContain(key("idle"));
    expect(keys).not.toContain(key("snapped")); // 30d inactivity restore window
    expect(
      (await listExpiredSandboxes(db, new Date())).map((r) => r.sandboxKey),
    ).not.toContain(key("idle"));
    // Past the 30d inactivity window even snapshot-holders are reaped.
    const abandoned = new Date(Date.now() + SANDBOX_MAX_IDLE_MS + 1000);
    expect(
      (await listExpiredSandboxes(db, abandoned)).map((r) => r.sandboxKey),
    ).toContain(key("snapped"));
  });

  it("delete removes the row", async () => {
    await touchSandbox(db, { sandboxKey: key("del"), projectId: "del" });
    await deleteSandboxRow(db, key("del"));
    expect(await getSandboxRow(db, key("del"))).toBeNull();
  });
});

describe("sandbox registry tenant-scoped upserts", () => {
  it("inserts, touches, and isolates identical keys belonging to different tenants", async () => {
    const first = await provisionTestUser("First sandbox owner");
    const second = await provisionTestUser("Second sandbox owner");
    const sandboxKey = "shared-sandbox-key";
    await touchSandbox(first.db, { sandboxKey, projectId: "project-one" });
    const original = await getSandboxRow(first.db, sandboxKey);
    expect(original).toMatchObject({ sandboxKey, projectId: "project-one" });

    await touchSandbox(second.db, { sandboxKey, projectId: "project-two" });
    await touchSandbox(first.db, { sandboxKey, projectId: "project-one" });

    const updated = await getSandboxRow(first.db, sandboxKey);
    expect(updated?.createdAt).toBe(original?.createdAt);
    expect(updated!.lastUsedAt >= original!.lastUsedAt).toBe(true);
    expect(await listSandboxes(first.db)).toHaveLength(1);
    expect(await listSandboxes(second.db)).toHaveLength(1);
    expect(await getSandboxRow(second.db, sandboxKey)).toMatchObject({
      projectId: "project-two",
    });
  });
});
