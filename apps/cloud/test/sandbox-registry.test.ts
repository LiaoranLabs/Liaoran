import { beforeEach, describe, expect, it } from "vitest";

import {
  SANDBOX_IDLE_TTL_MS,
  SANDBOX_MAX_IDLE_MS,
  getSandboxRow,
  listExpiredSandboxes,
  listSandboxes,
  removeSandboxRow,
  setSandboxBackup,
  touchSandbox,
} from "../src/agent/sandbox/registry";
import type { TenantDb } from "../src/db";
import { provisionTestUser } from "./user-fixture";

const key = (p: string) => `wb-reg-${p}`;
const noBucket = { BACKUP_BUCKET: { delete: async () => {} } } as never;
let db: TenantDb;

beforeEach(async () => {
  ({ db } = await provisionTestUser("Sandbox Registry"));
});

describe("sandbox registry (user-DB table)", () => {
  it("touch upserts and refreshes lastUsedAt", async () => {
    await touchSandbox(db, key("p1"));
    const first = await getSandboxRow(db, key("p1"));
    expect(first?.sandboxKey).toBe(key("p1"));
    await touchSandbox(db, key("p1"));
    const second = await getSandboxRow(db, key("p1"));
    expect(Date.parse(second!.lastUsedAt)).toBeGreaterThanOrEqual(
      Date.parse(first!.lastUsedAt),
    );
  });

  it("touch preserves an existing backup handle", async () => {
    await touchSandbox(db, key("keep"));
    await setSandboxBackup(db, (await getSandboxRow(db, key("keep")))!, JSON.stringify({ id: "b0" }));
    await touchSandbox(db, key("keep"));
    const row = await getSandboxRow(db, key("keep"));
    expect(row?.backupJson).toBe(JSON.stringify({ id: "b0" }));
  });

  it("refuses a backup saved for a row that a restart has since replaced", async () => {
    await touchSandbox(db, key("gen"));
    const before = (await getSandboxRow(db, key("gen")))!;
    await removeSandboxRow(noBucket, db, key("gen"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await touchSandbox(db, key("gen"));
    expect(await setSandboxBackup(db, before, JSON.stringify({ id: "old" }))).toBe(false);
    const row = (await getSandboxRow(db, key("gen")))!;
    expect(row.backupJson).toBeNull();
    expect(await setSandboxBackup(db, row, JSON.stringify({ id: "new" }))).toBe(true);
  });

  it("removes a row with its backup so a late save for it is refused", async () => {
    const deletes: string[] = [];
    const env = { BACKUP_BUCKET: { delete: async (keys: string | string[]) => { deletes.push(...[keys].flat()); } } } as never;
    await touchSandbox(db, key("gone"));
    const before = (await getSandboxRow(db, key("gone")))!;
    await setSandboxBackup(db, before, JSON.stringify({ id: "11111111-1111-4111-8111-111111111112" }));
    await removeSandboxRow(env, db, key("gone"));
    expect(await getSandboxRow(db, key("gone"))).toBeNull();
    expect(deletes.length).toBeGreaterThan(0);
    expect(await setSandboxBackup(db, before, JSON.stringify({ id: "late" }))).toBe(false);
  });

  it("lists idle rows as expired — unless they hold a snapshot", async () => {
    await touchSandbox(db, key("idle"));
    await touchSandbox(db, key("snapped"));
    await setSandboxBackup(db, (await getSandboxRow(db, key("snapped")))!, JSON.stringify({ id: "b1" }));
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
    await touchSandbox(db, key("del"));
    await removeSandboxRow(noBucket, db, key("del"));
    expect(await getSandboxRow(db, key("del"))).toBeNull();
  });
});

describe("sandbox registry tenant-scoped upserts", () => {
  it("inserts, touches, and isolates identical keys belonging to different tenants", async () => {
    const first = await provisionTestUser("First sandbox owner");
    const second = await provisionTestUser("Second sandbox owner");
    const sandboxKey = "shared-sandbox-key";
    await touchSandbox(first.db, sandboxKey);
    const original = await getSandboxRow(first.db, sandboxKey);
    expect(original).toMatchObject({ sandboxKey, backupJson: null });

    await touchSandbox(second.db, sandboxKey);
    await setSandboxBackup(second.db, (await getSandboxRow(second.db, sandboxKey))!, "second");
    await touchSandbox(first.db, sandboxKey);

    const updated = await getSandboxRow(first.db, sandboxKey);
    expect(updated?.createdAt).toBe(original?.createdAt);
    expect(updated!.lastUsedAt >= original!.lastUsedAt).toBe(true);
    expect(await listSandboxes(first.db)).toHaveLength(1);
    expect(await listSandboxes(second.db)).toHaveLength(1);
    expect(await getSandboxRow(first.db, sandboxKey)).toMatchObject({
      backupJson: null,
    });
    expect(await getSandboxRow(second.db, sandboxKey)).toMatchObject({
      backupJson: "second",
    });
  });
});
