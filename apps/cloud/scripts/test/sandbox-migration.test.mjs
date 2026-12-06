import assert from "node:assert/strict";
import { test } from "node:test";
import { restoreBackup } from "../../src/agent/sandbox/backups.ts";

const id = "11111111-1111-4111-8111-111111111111";
const nextId = "22222222-2222-4222-8222-222222222222";
const record = {
  id: nextId,
  dir: "/var/lib/liaoran/local",
  size: 4,
  sha256: "hash",
  format: "tar+zstd/1",
};

function backupsFixture() {
  const objects = new Map();
  const restored = [];
  const container = {};
  const bucket = {
    async get(key) {
      const value = objects.get(key);
      return value === undefined
        ? null
        : {
            json: async () => JSON.parse(value),
            body: new Blob([value]).stream(),
          };
    },
    async put(key, value) {
      objects.set(key, value);
    },
  };
  const backups = {
    backup: async () => record,
    restore: async (value) => restored.push(value),
  };
  return { objects, bucket, backups, restored, container };
}

test("dependency backups use stored expiry and cannot replace the shared mount", async () => {
  const { objects, bucket, backups, restored, container } = backupsFixture();
  objects.set(
    `backups/${nextId}.meta.json`,
    JSON.stringify({ expiresAt: Date.now() - 1 }),
  );
  await assert.rejects(
    restoreBackup(container, backups, bucket, {
      ...record,
      expiresAt: Date.now() + 3600_000,
    }),
    /BACKUP_EXPIRED/,
  );
  await assert.rejects(
    restoreBackup(container, backups, bucket, { id, dir: "/workspace/../etc" }),
    /BACKUP_INVALID/,
  );
  objects.set(
    `backups/${nextId}.meta.json`,
    JSON.stringify({ expiresAt: Date.now() + 3600_000 }),
  );
  await restoreBackup(container, backups, bucket, record);
  assert.equal(restored.length, 1);
});

