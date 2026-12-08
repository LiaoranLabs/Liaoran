import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(name, context, next) {
    if (name === "agents")
      return {
        url: "data:text/javascript,export class Agent {}",
        shortCircuit: true,
      };
    if (
      context.parentURL?.endsWith("/agent/user-workspace.ts") &&
      name.endsWith("/account-state")
    )
      return {
        url: "data:text/javascript,export async function assertTenantAvailable() {}",
        shortCircuit: true,
      };
    if (
      context.parentURL?.endsWith("/agent/user-workspace.ts") &&
      name.endsWith("/billing/usage-periods")
    )
      return {
        url: "data:text/javascript,export async function refreshWorkspaceUsageSnapshotForUser() {}",
        shortCircuit: true,
      };
    if (
      context.parentURL?.endsWith("/agent/user-workspace.ts") &&
      name.endsWith("/billing/workspace-quota")
    )
      return {
        url: "data:text/javascript,export function assertCanWriteWorkspaceFile() {throw new Error('Unexpected billing lookup')} export function measureWorkspaceCopyQuota() {throw new Error('Unexpected billing lookup')} export function quotaFailureMessage() {return 'Workspace quota exceeded'}",
        shortCircuit: true,
      };
    if (
      (context.parentURL?.endsWith("/agent/user-workspace.ts") &&
        (name.endsWith("/billing/entitlements") ||
          name.endsWith("/billing/plan-features"))) ||
      (context.parentURL?.endsWith("/billing/workspace-quota.ts") &&
        name === "./entitlements")
    )
      return {
        url: "data:text/javascript,export function resolvePlanQuota(){throw new Error('Unexpected billing lookup')} export function resolveUserEntitlement(){throw new Error('Unexpected billing lookup')} export function assertCanUseBillingFeature(){throw new Error('Unexpected billing lookup')}",
        shortCircuit: true,
      };
    if (name === "cloudflare:workers")
      return {
        url: "data:text/javascript,export class RpcTarget {} export class WorkerEntrypoint {} export class DurableObject {} export const env = {};",
        shortCircuit: true,
      };
    try {
      return next(name, context);
    } catch (error) {
      if (name.startsWith(".") && error.code === "ERR_MODULE_NOT_FOUND")
        return next(`${name}.ts`, context);
      throw error;
    }
  },
});

const { Workspace, getWorkspace } = await import("@cloudflare/computer");
const { WorkspaceFiles } = await import("../../src/agent/workspace-files.ts");
const { UserWorkspace, WORKSPACE_RESET_AFTER_WIPE } = await import("../../src/agent/user-workspace.ts");
const { sandboxKeyForUser } = await import("../../src/agent/sandbox/provision.ts");
const { UserComputer } = await import("../../src/agent/user-computer.ts");
const { executionFilesystem } =
  await import("../../src/agent/computer-workspace.ts");
const { createEnvelopedWorkspaceTools } =
  await import("../../src/lib/agent-tools/workspace-tools.ts");

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const values = new Map();
  const storage = {
    sql: {
      exec(query, ...args) {
        const rows = db.prepare(query).all(...args);
        return {
          toArray: () => rows,
          [Symbol.iterator]: () => rows[Symbol.iterator](),
        };
      },
    },
    transactionSync(run) {
      db.exec("BEGIN");
      try {
        const result = run();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async get(key) {
      return values.get(key);
    },
    async put(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      for (const item of Array.isArray(key) ? key : [key]) values.delete(item);
    },
  };
  const native = new Workspace({ storage });
  const files = new WorkspaceFiles(native, storage);
  return { db, storage, values, native, files };
}

const options = { toolCallId: "native-files", messages: [], context: {} };

test("two native workspace RPC clients share persisted files and SDK file tools", async (t) => {
  const { native, files } = fixture(t);
  const owner = { __getWorkspaceStub: async () => native.stub() };
  const first = await getWorkspace(owner);
  const second = await getWorkspace(owner);
  t.after(() => {
    first[Symbol.dispose]();
    second[Symbol.dispose]();
  });
  await first.fs.mkdir("/workspace/projects", { recursive: true });
  await first.fs.writeFile("/workspace/projects/report.md", "shared 用户");
  assert.equal(
    await second.fs.readFile("/workspace/projects/report.md", "utf8"),
    "shared 用户",
  );
  const tools = createEnvelopedWorkspaceTools(second);
  assert.equal(tools.ls, undefined);
  const listing = await tools.list.execute(
    { path: "/workspace/projects" },
    options,
  );
  assert.equal(listing.ok, true);
  assert.match(JSON.stringify(listing.data), /report\.md/);
  assert.equal(
    await files.readFile("/workspace/projects/report.md"),
    "shared 用户",
  );
  const window = await files.readFileStream("/workspace/projects/report.md", {
    offset: 1,
    length: 3,
  });
  assert.equal(await new Response(window).text(), "har");
  const read = await second.fs.readFile("/workspace/projects/report.md", {
    byteOffset: 1,
    byteLength: 3,
  });
  assert.equal(await new Response(read).text(), "har");
});

test("native streamed writes keep previous content on length failure and follow symlinks", async (t) => {
  const { files } = fixture(t);
  await files.writeFile("/workspace/keep.txt", "keep");
  await assert.rejects(
    files.writeFileStream(
      "/workspace/keep.txt",
      new Blob(["too long"]).stream(),
      undefined,
      2,
    ),
    /length/,
  );
  assert.equal(await files.readFile("/workspace/keep.txt"), "keep");
  await files.symlink("keep.txt", "/workspace/latest.txt");
  await files.writeFileStream(
    "/workspace/latest.txt",
    new Blob(["updated"]).stream(),
    "text/plain",
    7,
  );
  assert.equal((await files.lstat("/workspace/latest.txt")).type, "symlink");
  assert.equal(await files.readFile("/workspace/keep.txt"), "updated");
});

test("native copy, append, rename, and delete retain independent content and usage", async (t) => {
  const { files } = fixture(t);
  await files.writeFile("/workspace/source/report.md", "saved");
  await files.cp("/workspace/source", "/workspace/copy", { recursive: true });
  await files.appendFile("/workspace/copy/report.md", " 用户");
  await files.mv("/workspace/source", "/workspace/moved");
  await files.rm("/workspace/moved", { recursive: true });
  assert.equal(await files.readFile("/workspace/copy/report.md"), "saved 用户");
  assert.equal(await files.stat("/workspace/source"), null);
  const info = await files.getWorkspaceInfo();
  assert.equal(info.fileCount, 1);
  assert.equal(
    info.totalBytes,
    new TextEncoder().encode("saved 用户").byteLength,
  );
});

test("native RPC mutations pass through the workspace owner's policy", async (t) => {
  const f = fixture(t);
  const calls = [];
  const native = new UserComputer(
    { storage: f.storage },
    {
      async writeFile(path) {
        calls.push(path);
        throw new Error("quota exceeded");
      },
      mkdir: (...args) => f.native.fs.mkdir(...args),
      rm: (...args) => f.native.fs.rm(...args),
      rename: (...args) => f.native.fs.rename(...args),
      symlink: (...args) => f.native.fs.symlink(...args),
      chmod: (...args) => f.native.fs.chmod(...args),
    },
  );
  const client = await getWorkspace({
    __getWorkspaceStub: async () => native.stub(),
  });
  t.after(() => client[Symbol.dispose]());
  await assert.rejects(
    client.fs.writeFile("/workspace/denied", "bytes"),
    /quota exceeded/,
  );
  assert.deepEqual(calls, ["/workspace/denied"]);
  await assert.rejects(f.native.fs.stat("/workspace/denied"), {
    code: "ENOENT",
  });
});

test("JavaScript filesystem access reaches shared files and enforces each run's tool permissions", async (t) => {
  const f = fixture(t);
  const local = new Workspace({ storage: fixture(t).storage });
  const client = getWorkspace({
    __getWorkspaceStub: async () => f.native.stub(),
  });
  t.after(() => client[Symbol.dispose]());
  await f.files.writeFile("/workspace/shared.md", "shared");
  let tools = {};
  const fs = executionFilesystem(local.fs, client.fs, () => tools);
  assert.equal((await fs.stat("/")).isDirectory, true);
  assert.equal((await fs.stat("/workspace")).isDirectory, true);
  assert.throws(
    () => fs.readFile("/workspace/shared.md", "utf8"),
    /not allowed/,
  );
  tools = { read: { execute() {} } };
  assert.equal(await fs.readFile("/workspace/shared.md", "utf8"), "shared");
  assert.throws(
    () => fs.writeFile("/workspace/shared.md", "denied"),
    /not allowed/,
  );
  tools = { read: { execute() {} }, write: { execute() {} } };
  await fs.writeFile("/workspace/shared.md", "updated");
  assert.equal(await f.files.readFile("/workspace/shared.md"), "updated");
  await assert.rejects(local.fs.stat("/workspace/shared.md"), {
    code: "ENOENT",
  });
  tools = { read: { execute() {}, needsApproval: true } };
  assert.throws(
    () => fs.readFile("/workspace/shared.md", "utf8"),
    /not allowed/,
  );
});

function ownerFixture(t) {
  const f = fixture(t);
  const pending = [];
  const events = [];
  const owner = Object.create(UserWorkspace.prototype);
  Object.defineProperties(owner, {
    ctx: {
      value: {
        storage: f.storage,
        id: { toString: () => "test-workspace" },
        waitUntil: (promise) => pending.push(promise),
      },
    },
    env: {
      value: {
        LOADER: {
          get() {
            throw new Error("Worker runtime must not start in Node tests");
          },
        },
      },
    },
    name: { value: "test-user" },
    workspaceMutationQueue: { value: Promise.resolve(), writable: true },
    sandboxBackends: { value: new Map() },
    sandboxSessions: { value: new Map() },
    sandboxSync: { value: Promise.resolve(), writable: true },
  });
  owner.assertWriteAllowed = async () => ({
    oldBytes: 0,
    totalBytes: 0,
    quota: { workspaceBytes: 100, maxFileBytes: 4 },
  });
  owner.broadcastChange = async (event) => {
    events.push(event);
  };
  owner.refreshUsageSnapshotSoon = () => {};
  t.after(async () => {
    await Promise.allSettled(pending);
  });
  return { ...f, owner, events };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("forced sandbox disconnect bypasses a pending sync without closing a replacement connection", async (t) => {
  const { owner, files } = ownerFixture(t);
  await files.writeFile("/workspace/report.md", "saved workspace file");
  const key = `wb-${"a".repeat(56)}`;
  const otherKey = `wb-${"b".repeat(56)}`;
  const oldSession = owner.sandboxSession(key);
  const otherSession = owner.sandboxSession(otherKey);
  const oldClose = t.mock.fn(async () => {});
  const newClose = t.mock.fn(async () => {});
  owner.sandboxBackends.set(key, { close: oldClose });
  const blockingSync = deferred();
  owner.sandboxSync = blockingSync.promise;
  const pendingClose = owner.closeSandbox(key);

  await owner.closeSandbox(key, true);
  assert.equal(oldSession.signal.aborted, true);
  assert.equal(otherSession.signal.aborted, false);
  assert.equal(oldClose.mock.callCount(), 1);
  assert.equal(owner.sandboxSession(key).signal.aborted, false);
  owner.sandboxBackends.set(key, { close: newClose });

  blockingSync.resolve();
  await pendingClose;
  assert.equal(newClose.mock.callCount(), 0);
  assert.equal(await files.readFile("/workspace/report.md", "utf8"), "saved workspace file");
});

test("the owner exposes native RPC and enforces its quota boundary", async (t) => {
  const f = ownerFixture(t);
  await f.files.writeFile("/workspace/shared.md", "kept");
  const client = await getWorkspace(f.owner);
  t.after(() => client[Symbol.dispose]());
  assert.equal(
    await client.fs.readFile("/workspace/shared.md", "utf8"),
    "kept",
  );
  await assert.rejects(
    client.fs.writeFile(
      "/workspace/shared.md",
      new Blob(["longer than quota"]).stream(),
    ),
    (error) => error.code === "workspace_file_too_large",
  );
  assert.equal(
    await client.fs.readFile("/workspace/shared.md", "utf8"),
    "kept",
  );
  const tools = createEnvelopedWorkspaceTools(client);
  assert.equal(
    (
      await tools.write.execute(
        { path: "/workspace/new.txt", content: "ok" },
        options,
      )
    ).ok,
    true,
  );
  assert.equal(await f.owner.readFile("/workspace/new.txt"), "ok");
  await assert.rejects(
    client.fs.writeFile("/workspace/new.txt", "no", { exclusive: true }),
    { code: "EEXIST" },
  );
  assert.equal(await f.owner.readFile("/workspace/new.txt"), "ok");
});

test("the owner checks declared upload sizes before storing and reports root errors", async (t) => {
  const { owner, files } = ownerFixture(t);
  const checked = [];
  owner.assertWriteAllowed = async (path, size) => {
    checked.push([path, size]);
    return {
      oldBytes: 0,
      totalBytes: 0,
      quota: { workspaceBytes: 100, maxFileBytes: 4 },
    };
  };
  await assert.rejects(
    owner.writeFileStream(
      "/workspace/a/..",
      new Blob([]).stream(),
      undefined,
      0,
    ),
    /root directory/,
  );
  assert.deepEqual(checked, []);
  await assert.rejects(owner.rm("/", { recursive: true }), /workspace root/);
  await assert.rejects(owner.mv("/", "/workspace/moved"), /workspace root/);
  await owner.writeFileStream(
    "/workspace/file",
    new Blob(["four"]).stream(),
    "text/plain",
    4,
  );
  assert.deepEqual(checked, [["/workspace/file", 4]]);
  assert.equal(await files.readFile("/workspace/file"), "four");
  await assert.rejects(
    owner.writeFileStream(
      "/workspace/file",
      new Blob(["bad"]).stream(),
      undefined,
      4,
    ),
    /length/,
  );
  assert.equal(await files.readFile("/workspace/file"), "four");
});

test("workspace deletion cleans up task attachments after the file is removed", async (t) => {
  const { owner, files } = ownerFixture(t);
  const path = "/workspace/uploads/report.md";
  await files.writeFile(path, "report");
  const removeAttachmentsForWorkspacePath = t.mock.fn(async () => {
    assert.equal(await files.readFile(path), null);
  });
  owner.env.UserData = {
    idFromName: (name) => name,
    get: () => ({ removeAttachmentsForWorkspacePath }),
  };

  await assert.rejects(owner.rm("/uploads"), { code: "ENOTEMPTY" });
  assert.equal(removeAttachmentsForWorkspacePath.mock.callCount(), 0);

  const options = { recursive: true, force: true };
  removeAttachmentsForWorkspacePath.mock.mockImplementationOnce(async () => {
    assert.equal(await files.readFile(path), null);
    throw new Error("Task storage unavailable");
  });
  await assert.rejects(owner.rm("/uploads/./", options), /Task storage unavailable/);
  await owner.rm("/uploads", options);
  assert.deepEqual(
    removeAttachmentsForWorkspacePath.mock.calls.map((call) => call.arguments),
    [
      ["test-user", "/workspace/uploads", true],
      ["test-user", "/workspace/uploads", true],
    ],
  );
});

test("the owner's mutation queue continues after a quota failure", async (t) => {
  const { owner, files } = ownerFixture(t);
  let calls = 0;
  owner.assertWriteAllowed = async () => {
    if (++calls === 1) throw new Error("quota unavailable");
    return {
      oldBytes: 0,
      totalBytes: 0,
      quota: { workspaceBytes: 100, maxFileBytes: 4 },
    };
  };
  await assert.rejects(
    owner.writeFile("/workspace/first", "a"),
    /quota unavailable/,
  );
  await owner.writeFile("/workspace/second", "b");
  assert.equal(await files.readFile("/workspace/first"), null);
  assert.equal(await files.readFile("/workspace/second"), "b");
});

for (const operation of ["write", "mkdir"]) {
  test(`the owner completes a queued ${operation} before wiping storage`, async (t) => {
    const { owner, storage } = ownerFixture(t);
    const started = deferred();
    const gate = deferred();
    const events = [];
    await owner.__getWorkspaceStub();
    if (operation === "write") {
      owner.assertWriteAllowed = async () => {
        events.push("mutation:start");
        started.resolve();
        await gate.promise;
        events.push("mutation:end");
        return {
          oldBytes: 0,
          totalBytes: 0,
          quota: { workspaceBytes: 100, maxFileBytes: 4 },
        };
      };
    } else {
      const mkdir = owner.computer.rawFs.mkdir.bind(owner.computer.rawFs);
      owner.computer.rawFs.mkdir = async (...args) => {
        events.push("mutation:start");
        started.resolve();
        await gate.promise;
        await mkdir(...args);
        events.push("mutation:end");
      };
    }
    storage.deleteAll = async () => {
      events.push("wipe:storage");
    };
    const changing =
      operation === "write"
        ? owner.writeFile("/workspace/file", "a")
        : owner.mkdir("/workspace/folder", { recursive: true });
    await started.promise;
    const wiping = owner.wipe();
    await Promise.resolve();
    assert.deepEqual(events, ["mutation:start"]);
    gate.resolve();
    await Promise.all([changing, wiping]);
    assert.deepEqual(events, [
      "mutation:start",
      "mutation:end",
      "wipe:storage",
    ]);
  });
}

test("an admin reset acknowledges storage deletion before resetting the instance", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { owner, storage } = ownerFixture(t);
  const key = await sandboxKeyForUser(owner.name);
  const session = new AbortController();
  owner.sandboxSessions.set(key, session);
  const discardStarted = deferred();
  const finishDiscard = deferred();
  const deleteStarted = deferred();
  const finishDelete = deferred();
  const operations = [];
  owner.env.Sandbox = {
    getByName(sandboxKey) {
      assert.equal(sandboxKey, key);
      return {
        async destroy(discardWorkspace) {
          assert.equal(discardWorkspace, true);
          assert.equal(session.signal.aborted, true);
          operations.push("discard-copy");
          discardStarted.resolve();
          await finishDiscard.promise;
        },
      };
    },
  };
  owner.lifecycle = {
    disableAlarms: async () => operations.push("disable-alarms"),
    dispose: async () => operations.push("dispose"),
  };
  owner.destroy = async () => {
    throw new Error("destroyed");
  };
  owner.ctx.abort = (reason, options) => {
    assert.equal(reason, WORKSPACE_RESET_AFTER_WIPE);
    assert.deepEqual(options, { retryAlarm: false });
    operations.push("reset-instance");
  };
  storage.deleteAll = async () => {
    deleteStarted.resolve();
    await finishDelete.promise;
    operations.push("delete-storage");
  };

  const reset = owner.wipe({ restart: true });
  assert.equal(owner.wipe({ restart: true }), reset);
  await discardStarted.promise;
  await assert.rejects(owner.syncSandbox(key), /connection was closed/);
  await assert.rejects(owner.writeFile("/workspace/new", "data"), /deletion is in progress/);
  assert.deepEqual(operations, ["discard-copy"]);

  finishDiscard.resolve();
  await deleteStarted.promise;
  t.mock.timers.tick(30_000);
  owner.resetAfterWipe("wrong wipe");
  assert.deepEqual(operations, ["discard-copy", "disable-alarms", "dispose"]);

  finishDelete.resolve();
  const { wiped, wipedAt } = await reset;
  assert.equal(wiped, true);
  await assert.rejects(owner.writeFile("/workspace/new", "data"), /deletion is in progress/);
  owner.resetAfterWipe("wrong wipe");
  assert.equal(Number.isNaN(Date.parse(wipedAt)), false);
  assert.deepEqual(operations, ["discard-copy", "disable-alarms", "dispose", "delete-storage"]);
  t.mock.timers.tick(30_000);
  assert.deepEqual(operations, ["discard-copy", "disable-alarms", "dispose", "delete-storage", "reset-instance"]);
});

test("account deletion clears workspace storage and returns without aborting the RPC", async (t) => {
  const { owner, storage } = ownerFixture(t);
  const operations = [];
  owner.lifecycle = {
    disableAlarms: async () => operations.push("disable-alarms"),
    dispose: async () => operations.push("dispose"),
  };
  owner.ctx.getWebSockets = () => [{ close: () => operations.push("close-socket") }];
  owner.destroy = async () => {
    throw new Error("destroyed");
  };
  storage.deleteAll = async () => operations.push("delete-storage");

  await assert.rejects(
    owner.purgeForAccountDeletion("other-user"),
    /Invalid workspace owner/,
  );
  assert.deepEqual(operations, []);
  await owner.purgeForAccountDeletion(owner.name);
  assert.deepEqual(operations, [
    "disable-alarms",
    "close-socket",
    "dispose",
    "delete-storage",
  ]);
});

test("native copy rejects a destination inside its source through a directory symlink", async (t) => {
  const { files } = fixture(t);
  await files.writeFile("/workspace/source/data.txt", "saved");
  await files.symlink("/workspace/source", "/workspace/alias");
  await assert.rejects(
    files.cp("/workspace/source", "/workspace/alias/copy", { recursive: true }),
    /into itself/,
  );
  assert.equal(await files.stat("/workspace/source/copy"), null);
});

const { WorkspaceStorage, pullWorkspace } =
  await import("../../src/agent/sandbox/workspace.ts");

async function synchronizeWorkspace(native, storage, backend, quota, onBlock) {
  for await (const _block of native.push(backend)) {
  }
  return pullWorkspace(native, storage, backend, quota, onBlock);
}

function synchronizedFixture(t, backend) {
  const local = fixture(t);
  const storage = new WorkspaceStorage(local.storage);
  const native = new Workspace({ storage, backends: [backend], output: false });
  return {
    native,
    files: new WorkspaceFiles(native, local.storage),
    sync: (quota, onBlock) => synchronizeWorkspace(native, storage, backend.id, quota, onBlock),
  };
}

function containerBackendFixture() {
  let revision = 0;
  let applied = { rev: 0, path: null };
  const entries = new Map();
  const objects = new Map();
  const hex = (value) => Buffer.from(value).toString("hex");
  const stream = (values) =>
    new ReadableStream({
      start(controller) {
        for (const value of values) controller.enqueue(value);
        controller.close();
      },
    });
  const put = (path, content) => {
    const bytes = new TextEncoder().encode(content);
    const hash = createHash("sha256").update(bytes).digest();
    objects.set(hex(hash), { hash, bytes });
    entries.set(path, {
      kind: "file",
      path,
      rev: ++revision,
      mode: 420,
      mtime: Date.now(),
      size: bytes.length,
      chunks: [{ hash, size: bytes.length }],
    });
  };
  const sync = {
    async watermarks() {
      return {
        currentRev: revision,
        pushRev: applied.rev,
        fetchCursor: { rev: revision, path: null },
      };
    },
    async fetchChanges({ after = { rev: 0 } } = {}) {
      return {
        currentCursor: { rev: revision, path: null },
        appliedPushCursor: applied,
        stream: stream(
          [...entries.values()].filter((entry) => entry.rev > after.rev),
        ),
      };
    },
    async hasObjects(hashes) {
      return hashes.filter((hash) => objects.has(hex(hash)));
    },
    fetchObjects(hashes) {
      return stream(hashes.map((hash) => objects.get(hex(hash))));
    },
    async pushObjects(incoming) {
      for await (const object of incoming)
        objects.set(hex(object.hash), object);
    },
    async push({ senderRev, senderCursor, changes }) {
      for await (const entry of changes)
        entries.set(entry.path, { ...entry, rev: ++revision });
      applied = senderCursor ?? { rev: senderRev, path: null };
      return { rev: revision, appliedPushCursor: applied };
    },
  };
  return {
    put,
    backend: {
      id: `sandbox-${randomUUID()}`,
      type: "test-container",
      connect: async () => ({
        rpc: { sync, shell: {} },
        close: async () => {},
      }),
    },
    content(path) {
      return entries
        .get(path)
        ?.chunks.map((chunk) =>
          new TextDecoder().decode(objects.get(hex(chunk.hash)).bytes),
        )
        .join("");
    },
  };
}

const sandboxQuota = { workspaceBytes: 1000, maxFileBytes: 1000 };

test("container synchronization shares files with other agents and publishes their edits back", async (t) => {
  const remote = containerBackendFixture();
  const owner = synchronizedFixture(t, remote.backend);
  const sandbox = owner;
  remote.put("/workspace/projects/p/report.md", "container result");
  let blocks = 0;
  assert.ok((await sandbox.sync(sandboxQuota, () => blocks++)) > 0);
  assert.ok(blocks > 0);
  const agent = await getWorkspace({
    __getWorkspaceStub: async () => owner.native.stub(),
  });
  assert.equal(
    await agent.fs.readFile("/workspace/projects/p/report.md", "utf8"),
    "container result",
  );
  await agent.fs.writeFile("/workspace/projects/p/report.md", "agent edit");
  await sandbox.sync(sandboxQuota);
  assert.equal(remote.content("/workspace/projects/p/report.md"), "agent edit");
  agent[Symbol.dispose]();
  await sandbox.native.close();
});

test("an over-quota container pull rolls back and can resume after the quota changes", async (t) => {
  const remote = containerBackendFixture();
  const owner = synchronizedFixture(t, remote.backend);
  const sandbox = owner;
  remote.put("/workspace/report.md", "too large");
  await assert.rejects(
    sandbox.sync({ workspaceBytes: 100, maxFileBytes: 4 }),
    (error) => error.code === "workspace_file_too_large",
  );
  assert.equal(await owner.files.readFile("/workspace/report.md"), null);
  await sandbox.sync(sandboxQuota);
  assert.equal(await owner.files.readFile("/workspace/report.md"), "too large");
  await sandbox.native.close();
});

test("container synchronization enforces the shared aggregate storage limit", async (t) => {
  const remote = containerBackendFixture();
  const owner = synchronizedFixture(t, remote.backend);
  const sandbox = owner;
  await owner.files.writeFile("/workspace/existing", "saved");
  remote.put("/workspace/new", "new data");
  await assert.rejects(
    sandbox.sync({ workspaceBytes: 10, maxFileBytes: 100 }),
    (error) => error.code === "workspace_capacity_exceeded",
  );
  assert.equal(await owner.files.readFile("/workspace/new"), null);
  assert.equal(await owner.files.readFile("/workspace/existing"), "saved");
  await sandbox.native.close();
});

test("existing RPC file clients follow the current workspace when a backend is registered", async (t) => {
  const local = fixture(t);
  let current;
  const mutations = {};
  const create = () =>
    new UserComputer(
      { storage: local.storage },
      mutations,
      () => current.rawFs,
    );
  current = create();
  await current.rawFs.mkdir("/workspace", { recursive: true });
  const agent = await getWorkspace({
    __getWorkspaceStub: async () => current.stub(),
  });
  await assert.rejects(agent.fs.readFile("/workspace/generated.md", "utf8"), {
    code: "ENOENT",
  });
  current = create();
  await current.rawFs.writeFile("/workspace/generated.md", "generated");
  assert.equal(
    await agent.fs.readFile("/workspace/generated.md", "utf8"),
    "generated",
  );
  agent[Symbol.dispose]();
});

test("a pending agent edit takes precedence over an older container revision", async (t) => {
  const remote = containerBackendFixture();
  const owner = synchronizedFixture(t, remote.backend);
  remote.put("/workspace/report.md", "initial");
  await owner.sync(sandboxQuota);
  remote.put("/workspace/report.md", "older container edit");
  await owner.files.writeFile("/workspace/report.md", "newer agent edit");
  await owner.sync(sandboxQuota);
  assert.equal(
    await owner.files.readFile("/workspace/report.md"),
    "newer agent edit",
  );
  assert.equal(remote.content("/workspace/report.md"), "newer agent edit");
  await owner.native.close();
});

test("project containers keep separate cursors while sharing one user filesystem", async (t) => {
  const local = fixture(t);
  const first = containerBackendFixture();
  const second = containerBackendFixture();
  const storage = new WorkspaceStorage(local.storage);
  const native = new Workspace({
    storage,
    backends: [first.backend, second.backend],
    output: false,
  });
  const files = new WorkspaceFiles(native, local.storage);
  first.put("/workspace/projects/a/result.txt", "first");
  second.put("/workspace/projects/b/result.txt", "second");
  await synchronizeWorkspace(native, storage, first.backend.id, sandboxQuota);
  await synchronizeWorkspace(native, storage, second.backend.id, sandboxQuota);
  await synchronizeWorkspace(native, storage, first.backend.id, sandboxQuota);
  assert.equal(
    await files.readFile("/workspace/projects/a/result.txt"),
    "first",
  );
  assert.equal(
    await files.readFile("/workspace/projects/b/result.txt"),
    "second",
  );
  assert.equal(first.content("/workspace/projects/b/result.txt"), "second");
  assert.equal(second.content("/workspace/projects/a/result.txt"), "first");
  await native.close();
});

test("native skill scripts read canonical project paths without a file copy", async (t) => {
  const { runner } = await import("agents/skills/runner");
  const owner = fixture(t);
  await owner.files.writeFile(
    "/workspace/projects/p/report.md",
    "shared report",
  );
  const scripts = runner({
    loader: {},
    workspace: "read-write",
    workspaceInstance: owner.native,
  });
  const result = await scripts.run({
    skill: {
      name: "review",
      description: "review",
      metadata: {},
      allowedTools: [],
    },
    path: "scripts/read.sh",
    source: "workspace-read /workspace/projects/p/report.md",
    input: {},
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), "shared report");
});
