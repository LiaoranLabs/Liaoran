import assert from "node:assert/strict";
import { test } from "node:test";
import { restoreBackup } from "../../src/agent/sandbox/backups.ts";
import { execStream, readExecEvents } from "../../src/agent/sandbox/exec.ts";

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
  return { objects, bucket, backups, restored };
}

test("dependency backups use stored expiry and cannot replace the shared mount", async () => {
  const { objects, bucket, backups, restored } = backupsFixture();
  objects.set(
    `backups/${nextId}.meta.json`,
    JSON.stringify({ expiresAt: Date.now() - 1 }),
  );
  await assert.rejects(
    restoreBackup(backups, bucket, {
      ...record,
      expiresAt: Date.now() + 3600_000,
    }),
    /BACKUP_EXPIRED/,
  );
  await assert.rejects(
    restoreBackup(backups, bucket, { id, dir: "/workspace/../etc" }),
    /BACKUP_INVALID/,
  );
  objects.set(
    `backups/${nextId}.meta.json`,
    JSON.stringify({ expiresAt: Date.now() + 3600_000 }),
  );
  await restoreBackup(backups, bucket, record);
  assert.equal(restored.length, 1);
});

test("native command streaming preserves split Unicode, stderr, and exit status", async () => {
  const encoded = new TextEncoder().encode("用户");
  const container = {
    async exec(argv, options) {
      assert.deepEqual(argv.slice(-3), ["bash", "-lc", "printf test"]);
      assert.equal(options.cwd, "/workspace");
      return {
        stdout: new ReadableStream({
          start(controller) {
            controller.enqueue(encoded.slice(0, 2));
            controller.enqueue(encoded.slice(2));
            controller.close();
          },
        }),
        stderr: new Blob(["warning"]).stream(),
        exitCode: Promise.resolve(7),
      };
    },
  };
  const stream = await execStream(container, "printf test", {
    cwd: "/workspace",
  });
  const events = [];
  for await (const event of readExecEvents(
    stream,
    new AbortController().signal,
  ))
    events.push(event);
  assert.equal(
    events
      .filter(({ type }) => type === "stdout")
      .map(({ data }) => data)
      .join(""),
    "用户",
  );
  assert.equal(
    events
      .filter(({ type }) => type === "stderr")
      .map(({ data }) => data)
      .join(""),
    "warning",
  );
  assert.deepEqual(events.at(-1), { type: "complete", exitCode: 7 });
});

test("cancelling a quiet command stream kills its native process", async () => {
  let killed = false;
  const container = {
    async exec(_argv, options) {
      assert.equal(options.signal, undefined);
      let close;
      let exit;
      const stdout = new ReadableStream({
        start(controller) {
          close = () => controller.close();
        },
      });
      const exitCode = new Promise((resolve) => {
        exit = resolve;
      });
      return {
        stdout,
        stderr: null,
        exitCode,
        kill() {
          killed = true;
          close();
          exit(143);
        },
      };
    },
  };
  const stream = await execStream(container, "sleep 300", {
    cwd: "/workspace",
  });
  await stream.cancel();
  await Promise.resolve();
  assert.equal(killed, true);
});
