import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const never = () => new Promise(() => {});
const flush = () => new Promise((resolve) => setImmediate(resolve));

function running() {
  const signal = new AbortController().signal;
  return { life: signal, signal };
}

function fixture(t, { backup, sync, settle, destroy, openTerminal, cold, restore } = {}) {
  class BackupGoneError extends Error {}
  let now = Date.now();
  const deadlines = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    const controller = new AbortController();
    deadlines.push({ controller, at: now + ms });
    return controller.signal;
  });
  const advance = (ms) => {
    now += ms;
    for (const { controller, at } of deadlines) {
      if (at <= now) controller.abort(new Error("Deadline expired"));
    }
  };

  let running = true;
  let ready = !cold;
  let backupJson = JSON.stringify({ id: "saved", size: 1000 });
  let alarm = null;
  const events = [];
  const stored = new Map();
  const destroyed = Promise.withResolvers();
  const deleted = [];
  const restored = [];
  const removedWhile = [];
  const stages = [];
  const { Sandbox } = load("cloud/src/agent/sandbox/do.ts", {
    "@cloudflare/sandbox": {},
    "@cloudflare/computer/backends/container": {
      withWorkspaceContainer: (base) => base,
      WorkspaceContainerAPI: class {},
    },
    "cloudflare:workers": { DurableObject: class {} },
    agents: {},
    "../../db": { getTenantDb: async () => ({}) },
    "../../lib/account-state": {},
    "../../lib/billing/ai-usage": {},
    "../../lib/billing/config": {},
    "../../lib/billing/sandbox-prices": {},
    "../../lib/billing/sandbox-usage": {},
    "../../lib/broadcast": {},
    "../../lib/log": { log: { error() {}, warn() {}, info() {} }, errorMessage: (error) => error.message },
    "../../lib/tenant-context": {
      ACTOR_USER_ID_HEADER: "x-actor-user-id",
      assertTenantWritable: () => {},
      getTenantContextById: async () => ({}),
    },
    "./terminal": { openTerminal },
    "./registry": {
      getSandboxInstancePreference: async () => "basic",
      getSandboxRow: async () => ({ backupJson }),
      setSandboxBackup: async (_db, row, next) => {
        if (backupJson !== row.backupJson) return false;
        backupJson = next;
        return true;
      },
      deleteBackupObjects: async (_env, value) => deleted.push(JSON.parse(value).id),
      removeSandboxRow: async () => {
        removedWhile.push(sandbox.runState());
        if (backupJson) deleted.push(JSON.parse(backupJson).id);
        backupJson = null;
      },
    },
    "./backups": {
      BackupGoneError,
      restoreBackup: async (_container, _backups, _bucket, backup) => {
        restore?.(BackupGoneError);
        restored.push(backup.id);
      },
      deleteBackup: async (_bucket, id) => deleted.push(id),
      saveBackup: async () => ({ id: "new" }),
    },
  });
  const sandbox = Object.assign(Object.create(Sandbox.prototype), {
    config: { userId: "user", sandboxKey: "sandbox" },
    ctx: { waitUntil() {}, storage: {
      get: async (key) => Array.isArray(key)
        ? new Map(key.filter((item) => stored.has(item)).map((item) => [item, stored.get(item)]))
        : stored.get(key),
      put: async (key, value) => { stored.set(key, value); },
      delete: async (key) => { stored.delete(key); },
      getAlarm: async () => alarm,
      setAlarm: async (at) => { alarm = at; },
      deleteAlarm: async () => { alarm = null; },
    } },
    env: {},
    starting: new Map(),
    life: new AbortController(),
    workspaceLife: new AbortController(),
    stopping: null,
    usage: { close: settle ?? (async () => {}) },
    workspaceOwner: async () => ({
      syncSandbox: async (...args) => {
        await sync?.(...args);
        running = true;
        ready = true;
      },
      closeSandbox: async (_key, cancelPending) => events.push(cancelPending ? "cancel sync" : "close workspace"),
    }),
    sampleUsage: async () => {},
    assertCredits: async () => {},
    isWorkspaceReady: async () => ready,
    backupDirectory: backup ?? (async () => ({ id: "new" })),
    cpuSample: async () => null,
    broadcastStatus: (_userId, status, progress) => {
      events.push(status);
      if (progress) stages.push(progress);
    },
  });
  Object.defineProperty(sandbox, "container", { value: {
    get running() { return running; },
    setInactivityTimeout: async () => {},
    destroy: async () => {
      events.push("destroy");
      destroyed.resolve();
      await destroy?.();
      running = false;
    },
    signal: (number) => { events.push(number); running = false; },
    monitor: async () => {},
    snapshotContainer: async ({ name }) => ({ id: `snapshot-${stored.size}`, size: 1, name }),
  } });
  return { sandbox, advance, events, deleted, destroyed: destroyed.promise, restored, removedWhile, stages, backup: () => backupJson && JSON.parse(backupJson).id, alarm: () => alarm, stored };
}

test("a stalled startup disconnects the old sync and a new preparation can finish", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const syncing = Promise.withResolvers();
  let attempts = 0;
  const f = fixture(t, {
    cold: true,
    sync: async () => {
      if (++attempts === 1) {
        syncing.resolve();
        await never();
      }
    },
  });
  const launch = f.sandbox.prepareWorkspace(f.sandbox.config);
  const rejected = assert.rejects(launch, /Sandbox workspace is not ready/);
  await syncing.promise;
  t.mock.timers.tick(90_000);
  await rejected;
  assert.deepEqual(f.events, ["starting", "cancel sync", "running"]);
  assert.equal(f.backup(), "saved");
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.equal(attempts, 2);
});

test("a stalled start keeps its container metered so the next attempt resumes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const syncing = Promise.withResolvers();
  const f = fixture(t, { sync: () => { syncing.resolve(); return never(); } });
  const samples = [];
  f.sandbox.sampleUsage = async (...args) => { samples.push(args); };
  f.sandbox.isWorkspaceReady = async () => false;
  const rejected = assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox workspace is not ready/);
  await syncing.promise;
  assert.equal(f.sandbox.runState(), "starting");
  const startedAt = Date.now();
  t.mock.timers.tick(90_000);
  await rejected;
  assert.deepEqual(samples, [[true], [true, startedAt]]);
  assert.deepEqual(f.events, ["starting", "cancel sync", "running"]);
  assert.equal(f.sandbox.runState(), "running");
});

test("a start reports its stage and how far the file copy has got, at most once a second per stage", async (t) => {
  const f = fixture(t, {
    cold: true,
    sync: async (_key, _deadline, progress) => {
      progress({ direction: "push", fraction: 0.25 });
      progress({ direction: "push", fraction: 0.5 });
      f.advance(1000);
      progress({ direction: "push", fraction: 0.75 });
      progress({ direction: "pull", fraction: 1 });
    },
  });
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.deepEqual(f.stages, [
    { stage: "container" },
    { stage: "upload", fraction: 0.25 },
    { stage: "upload", fraction: 0.75 },
    { stage: "download", fraction: 1 },
  ]);
  assert.equal(f.events.at(-1), "running");
});

test("a long sync that keeps reporting progress is not cut off", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t, {
    sync: async (_key, _deadline, progress) => {
      for (let block = 0; block < 4; block++) {
        t.mock.timers.tick(60_000);
        progress();
      }
    },
  });
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.deepEqual(f.events, []);
});

test("preparing a running, ready sandbox does not wait for a file sync", async (t) => {
  const f = fixture(t, { sync: () => assert.fail("A ready sandbox must not sync to be prepared") });
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.deepEqual(f.events, []);
});

test("a sync cancelled by another caller reports not ready and keeps the container", async (t) => {
  const f = fixture(t, { cold: true, sync: async () => { throw new Error("Sandbox workspace connection was closed"); } });
  await assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox workspace is not ready/);
  assert.equal(await f.sandbox.createBackup({ ttl: 1 }), null);
  await flush();
  assert.deepEqual(f.events, ["starting", "running"]);
  assert.equal(f.sandbox.runState(), "running");
});

test("a stop during startup ends the attempt and a later start succeeds", async (t) => {
  const syncing = Promise.withResolvers();
  let attempts = 0;
  const f = fixture(t, {
    cold: true,
    sync: async () => {
      if (++attempts === 1) {
        syncing.resolve();
        await never();
      }
    },
  });
  const interrupted = assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox is stopping/);
  await syncing.promise;
  const stopping = f.sandbox.stop();
  await assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox is stopping/);
  await interrupted;
  await stopping;
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.deepEqual(f.events.slice(-2), ["starting", "running"]);
});

test("a stop that interrupts a start before the container runs still announces stopped", async (t) => {
  const syncing = Promise.withResolvers();
  const f = fixture(t, { sync: (_key, deadline) => {
    if (deadline) return;
    syncing.resolve();
    return never();
  } });
  await f.sandbox.stop();
  const interrupted = assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox is stopping/);
  await syncing.promise;
  await f.sandbox.stop();
  await interrupted;
  assert.deepEqual(f.events, [
    "close workspace", "destroy", "stopped",
    "starting", "close workspace", "stopped",
  ]);
  assert.equal(f.sandbox.runState(), "stopped");
});

test("an open terminal clears its handshake deadline and reuses the prepared workspace", async (t) => {
  let terminalSignal;
  let terminalLifetime;
  const f = fixture(t, {
    sync: () => assert.fail("The terminal must use the prepared workspace"),
    openTerminal: async (_container, _request, options) => {
      options.beforeOpen();
      terminalSignal = options.signal;
      terminalLifetime = options.lifetime;
      return new Response("terminal opened");
    },
  });
  const openTimeout = setTimeout;
  const clear = t.mock.method(globalThis, "clearTimeout");
  const schedule = t.mock.method(globalThis, "setTimeout", openTimeout);
  const response = await f.sandbox.fetch(new Request("https://liaoran.test/api/sandbox/terminal", {
    headers: { "x-actor-user-id": "user", Upgrade: "websocket" },
  }));
  assert.equal(await response.text(), "terminal opened");
  assert.equal(terminalSignal.aborted, false);
  assert.equal(schedule.mock.callCount(), 1);
  assert.equal(clear.mock.calls[0].arguments[0], schedule.mock.calls[0].result);
  await f.sandbox.destroy(true);
  assert.equal(terminalLifetime.aborted, true);
});

test("normal shutdown saves workspace files before replacing the dependency snapshot", async (t) => {
  const saves = [];
  const f = fixture(t, {
    sync: async () => { saves.push("workspace"); },
    backup: async () => { saves.push("snapshot"); return { id: "new" }; },
  });
  await f.sandbox.stop();
  assert.deepEqual(saves, ["workspace", "snapshot"]);
  assert.equal(f.backup(), "new");
  assert.deepEqual(f.deleted, ["saved"]);
  assert.deepEqual(f.events, ["close workspace", "destroy", "stopped"]);
});

test("a stop keeps a container snapshot and a restart discards it", async (t) => {
  const f = fixture(t);
  await f.sandbox.stop();
  assert.deepEqual([...f.stored.values()], [{ id: "snapshot-0", size: 1, name: "workspace" }]);
  await f.sandbox.restart();
  assert.equal(f.stored.size, 0);
});

function performanceRoutes(sandbox) {
  let saved = "basic";
  const db = { userId: "user", sqlTransaction: (fn) => fn() };
  const { sandboxRouter } = load("cloud/src/routes/sandbox.ts", {
    "../agent/sandbox/gc": { sweepUserSandboxes: async () => {} },
    "../agent/sandbox/registry": {
      getSandboxRow: () => sandbox ? {} : null,
      getSandboxInstancePreference: () => saved,
      setSandboxInstancePreference: (_db, value) => { saved = value; },
    },
    "../agent/sandbox/tool-deps": {},
    "../lib/billing/errors": { asBillingLimitError: () => null },
    "../lib/billing/plan-features": { assertCanUseBillingFeature: async () => {} },
    "../lib/log": { log: { error() {} } },
    "../lib/tenant-context": { assertTenantWritable() {} },
    "../lib/with-auth": {
      withAuthedTenantDb: (_c, handler) => handler({ id: "user" }, db, {}),
    },
  });
  const env = { Sandbox: { getByName: () => sandbox ?? assert.fail("Unexpected sandbox lookup") } };
  return {
    saved: () => saved,
    status: () => sandboxRouter.request("/", {}, env, { waitUntil() {} }),
    save: (instanceType) => sandboxRouter.request("/performance", {
      method: "POST", body: JSON.stringify({ instanceType }),
    }, env),
  };
}

test("performance can be set before provisioning without contacting the sandbox", async () => {
  const api = performanceRoutes();
  assert.equal((await api.save("standard-3")).status, 200);
  assert.equal(api.saved(), "standard-3");
});

test("performance remains locked until shutdown finishes and saving does not restart the sandbox", async (t) => {
  const saving = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const f = fixture(t, { backup: async () => { saving.resolve(); return resume.promise; } });
  const api = performanceRoutes(f.sandbox);
  const running = await api.save("standard-2");
  assert.equal(running.status, 409);
  assert.equal((await running.json()).code, "sandbox_not_stopped");
  assert.deepEqual(f.events, []);
  const stop = f.sandbox.stop();
  await saving.promise;
  assert.equal((await api.save("standard-2")).status, 409);
  assert.equal(api.saved(), "basic");
  resume.resolve({ id: "new" });
  await stop;
  assert.equal((await api.save("standard-2")).status, 200);
  assert.equal(api.saved(), "standard-2");
  assert.equal(f.sandbox.runState(), "stopped");
  assert.equal(f.backup(), "new");
});

test("a command starting a stopped container locks the size before the container is running", async (t) => {
  const starting = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const f = fixture(t, { sync: (_key, deadline) => {
    if (deadline) return;
    starting.resolve();
    return resume.promise;
  } });
  await f.sandbox.stop();
  const launch = f.sandbox.shareStart("command", () => f.sandbox.ensureRunning());
  await starting.promise;
  const api = performanceRoutes(f.sandbox);
  assert.equal(f.sandbox.runState(), "starting");
  assert.equal((await api.save("lite")).status, 409);
  assert.equal(api.saved(), "basic");
  resume.resolve();
  await launch;
});

test("unavailable runtime status never grants permission to change the size", async () => {
  const api = performanceRoutes({ runtimeStatus: async () => { throw new Error("offline"); } });
  assert.equal((await api.status()).status, 503);
  assert.equal((await api.save("lite")).status, 409);
  assert.equal(api.saved(), "basic");
});

test("a workspace reset discards the container and its snapshot without saving the workspace", async (t) => {
  const f = fixture(t, {
    sync: () => assert.fail("Reset would push the discarded copy to the workspace"),
    backup: () => assert.fail("Reset would take a new snapshot"),
  });
  await f.sandbox.saveContainerSnapshot("sandbox");
  assert.equal(f.stored.size, 1);

  await f.sandbox.destroy(true);

  assert.equal(f.sandbox.runState(), "stopped");
  assert.equal(f.stored.size, 0);
  assert.deepEqual(f.events, ["destroy", "stopped"]);
  assert.equal(f.backup(), "saved");
});

test("a restore reports how much of the archive has been requested", async (t) => {
  const updates = [];
  const attempt = { ...running(), progress: (update) => update && updates.push(update) };
  const f = fixture(t, { restore: () => {
    for (const bytes of [500, 250, 1000]) f.sandbox.reportRestoreProgress(bytes);
  } });
  await f.sandbox.restore(f.sandbox.config, attempt);
  await f.sandbox.reportRestoreProgress(1000);
  assert.deepEqual(updates, [
    { stage: "dependencies", fraction: 0.45 },
    { stage: "dependencies", fraction: 0.9 },
  ]);
});

test("a start forgets a backup whose archive is gone and one that failed to restore twice", async (t) => {
  const signal = running();
  const flaky = fixture(t, { restore: () => { throw new Error("network flake"); } });
  const stopped = { ...signal, life: AbortSignal.abort() };
  await assert.rejects(flaky.sandbox.restore(flaky.sandbox.config, stopped), /network flake/);
  await assert.rejects(flaky.sandbox.restore(flaky.sandbox.config, signal), /network flake/);
  assert.equal(flaky.backup(), "saved");
  await flaky.sandbox.restore(flaky.sandbox.config, signal);
  assert.equal(flaky.backup(), null);
  assert.deepEqual(flaky.deleted, ["saved"]);
  const gone = fixture(t, { restore: (Gone) => { throw new Gone(); } });
  await gone.sandbox.restore(gone.sandbox.config, signal);
  assert.equal(gone.backup(), null);
});

test("a restart waits for a stop in progress, removes the backup it saved and blocks starts meanwhile", async (t) => {
  const saving = Promise.withResolvers();
  const f = fixture(t, { backup: async () => { await saving.promise; return { id: "new" }; } });
  const signal = running();
  await f.sandbox.restore(f.sandbox.config, signal);
  assert.deepEqual(f.restored, ["saved"]);

  const stop = f.sandbox.stop();
  const restart = f.sandbox.restart();
  assert.equal(f.sandbox.restart(), restart);
  assert.equal(f.sandbox.runState(), "stopping");
  await assert.rejects(f.sandbox.prepareWorkspace(f.sandbox.config), /Sandbox is stopping/);
  assert.equal(await f.sandbox.createBackup({ ttl: 60 }), null);
  saving.resolve();
  await Promise.all([stop, restart]);

  assert.deepEqual(f.deleted, ["saved", "new"]);
  assert.deepEqual(f.removedWhile, ["stopping"]);
  assert.equal(f.backup(), null);
  assert.equal(f.stored.size, 0);
  assert.equal(f.events.filter((event) => event === "destroy").length, 1);
  await f.sandbox.restore(f.sandbox.config, signal);
  assert.deepEqual(f.restored, ["saved"]);
  await f.sandbox.prepareWorkspace(f.sandbox.config);
  assert.equal(f.sandbox.runState(), "running");
});

test("shutdown samples CPU before freezing the container and skips work after it is gone", async (t) => {
  const f = fixture(t);
  f.sandbox.cpuSample = async () => { f.events.push("cpu sample"); return null; };
  const snapshot = f.sandbox.container.snapshotContainer;
  f.sandbox.container.snapshotContainer = async (options) => {
    assert.equal(f.sandbox.workspaceLife.signal.aborted, true);
    f.events.push("container snapshot");
    return snapshot(options);
  };
  await f.sandbox.stop();
  assert.deepEqual(f.events, ["close workspace", "cpu sample", "container snapshot", "destroy", "stopped"]);
  assert.equal(await f.sandbox.createBackup({ ttl: 60 }), null);
  await f.sandbox.stop();
  assert.equal(f.events.filter((event) => event === "destroy").length, 1);
});

test("a sync that was waiting for its workspace cannot reconnect after a stop", async (t) => {
  const f = fixture(t);
  const owner = await f.sandbox.workspaceOwner();
  const pendingOwner = Promise.withResolvers();
  t.mock.method(f.sandbox, "workspaceOwner", async () => owner).mock.mockImplementationOnce(() => pendingOwner.promise);
  const sync = f.sandbox.syncWorkspace();
  await f.sandbox.stop();
  pendingOwner.resolve({ syncSandbox: () => assert.fail("Closed workspace was reconnected") });
  await sync;
});

test("a pending shutdown snapshot leaves the last backup intact and compute stops", async (t) => {
  const started = Promise.withResolvers();
  const backup = Promise.withResolvers();
  const f = fixture(t, { backup: (_ttl, signal) => { started.resolve(signal); return backup.promise; } });
  const stopping = f.sandbox.stop();
  const signal = await started.promise;
  assert.equal(f.sandbox.stop(), stopping);
  f.advance(45_000);
  await stopping;
  assert.equal(signal.aborted, true);
  assert.equal(f.sandbox.runState(), "stopped");
  assert.equal(f.backup(), "saved");
  assert.deepEqual(f.events, ["close workspace", "destroy", "stopped"]);

  backup.resolve({ id: "late" });
  await flush();
  assert.equal(f.backup(), "saved");
  assert.deepEqual(f.deleted, ["late"]);
});

test("shutdown disconnects a stuck workspace sync and keeps the previous snapshot", async (t) => {
  const syncing = Promise.withResolvers();
  const f = fixture(t, { sync: () => { syncing.resolve(); return never(); } });
  const stopping = f.sandbox.stop();
  await syncing.promise;
  f.advance(45_000);
  await stopping;
  assert.equal(f.backup(), "saved");
  assert.deepEqual(f.deleted, []);
  assert.deepEqual(f.events, ["cancel sync", "destroy", "stopped"]);
});

test("compute stops even when final credit settlement must be retried", async (t) => {
  const f = fixture(t, { settle: never });
  const stopping = f.sandbox.destroy(true);
  const settled = assert.rejects(stopping, /Deadline expired/);
  await f.destroyed;
  f.advance(5_000);
  await settled;
  assert.equal(f.sandbox.runState(), "stopped");
  assert.ok(f.alarm());
});

test("an unresponsive container destroy escalates to SIGKILL", async (t) => {
  const f = fixture(t, { destroy: never });
  const stopping = f.sandbox.destroy(true);
  await f.destroyed;
  f.advance(10_000);
  await stopping;
  assert.deepEqual(f.events, ["destroy", 9, "stopped"]);
  assert.equal(f.sandbox.runState(), "stopped");
});

test("disconnecting the old workspace connection aborts RPCs and blocks a late restart", async () => {
  const { withoutRpcSignals } = load("cloud/src/agent/sandbox/backend.ts", {
    "@cloudflare/computer/backends/container": { ContainerBackend: class {} },
  });
  const session = new AbortController();
  const remote = withoutRpcSignals({
    fetchPort: never,
    restart: () => assert.fail("Closed workspace must not restart the container"),
  }, session.signal);
  const pending = remote.fetchPort();
  session.abort(new Error("Connection closed"));
  await assert.rejects(pending, /Connection closed/);
  assert.throws(() => remote.restart(), /Connection closed/);
});

function connectionFixture(getWorkspaceContainer, signal) {
  const { ProjectContainerBackend } = load("cloud/src/agent/sandbox/backend.ts", {
    "@cloudflare/computer/backends/container": { ContainerBackend: class {
      constructor(options) { this.options = options; }
      async connect() {
        const host = await (await this.options.container()).getWorkspaceContainer();
        await host.start();
        return { runtimeId: "runtime", rpc: { sync: {} } };
      }
    } },
  });
  return new ProjectContainerBackend({ container: () => ({ getWorkspaceContainer }) }, signal);
}

test("concurrent workspace connections share a handshake and release the host RPC", async (t) => {
  const dispose = t.mock.fn();
  const getHost = t.mock.fn(() => ({ start() {}, [Symbol.dispose]: dispose }));
  const backend = connectionFixture(getHost, new AbortController().signal);
  const [first, second] = await Promise.all([backend.connect(), backend.connect()]);
  assert.equal(first.runtimeId, second.runtimeId);
  assert.equal(getHost.mock.callCount(), 1);
  assert.equal(dispose.mock.callCount(), 1);
});

test("an RPC host returned after disconnect is released without starting a container", async (t) => {
  const signal = new AbortController();
  const requested = Promise.withResolvers();
  const host = Promise.withResolvers();
  const backend = connectionFixture(() => { requested.resolve(); return host.promise; }, signal.signal);
  const connected = backend.connect();
  await requested.promise;
  signal.abort(new Error("Connection closed"));
  await assert.rejects(connected, /Connection closed/);
  const dispose = t.mock.fn();
  host.resolve({ start: () => assert.fail("Closed workspace contacted Docker"), [Symbol.dispose]: dispose });
  await flush();
  assert.equal(dispose.mock.callCount(), 1);
});

test("all six sizes launch with 20 GB of disk and their original CPU and memory", () => {
  const { containerInstance, sandboxAllocation } = load("cloud/src/agent/sandbox/allocation.ts");
  for (const [instanceType, vcpu, memoryMib] of [
    ["lite", 1 / 16, 256],
    ["basic", 0.25, 1024],
    ["standard-1", 0.5, 4096],
    ["standard-2", 1, 6144],
    ["standard-3", 2, 8192],
    ["standard-4", 4, 12288],
  ]) {
    assert.deepEqual(containerInstance(sandboxAllocation(instanceType)), { vcpu, memoryMib, diskMb: 20_000 });
    assert.equal(containerInstance({ instanceType }), instanceType);
  }
  assert.equal(containerInstance({}), "standard-2");
});

test("the selected size applies to snapshot restores, fresh images, fallback and SDK restarts", async () => {
  const launches = [];
  let restorable = true;
  const { containerInstance, sandboxAllocation } = load("cloud/src/agent/sandbox/allocation.ts");
  const { SnapshotContainerAPI, CONTAINER_SNAPSHOT_KEY } = load("cloud/src/agent/sandbox/container-snapshot.ts", {
    "@cloudflare/computer/backends/container": { WorkspaceContainerAPI: class {
      async start(spec) {
        launches.push([spec.containerSnapshot?.id ?? "image", spec.instance]);
        if (spec.containerSnapshot && !restorable) throw new Error("Snapshot was not found");
        return { runtimeId: "runtime" };
      }
      async restart(spec) { launches.push(["restart", spec.instance]); }
    } },
    "../../lib/log": { log: { info() {}, warn() {} }, errorMessage: (error) => error.message },
  });
  const stored = new Map();
  const host = new SnapshotContainerAPI({
    container: { running: false },
    storage: { get: async (key) => stored.get(key), delete: async (key) => { stored.delete(key); } },
  }, containerInstance(sandboxAllocation("standard-3")));
  const expected = { vcpu: 2, memoryMib: 8192, diskMb: 20_000 };
  const spec = { env: {}, enableInternet: true, instance: "basic" };

  stored.set(CONTAINER_SNAPSHOT_KEY, { id: "saved", size: 1 });
  await host.start(spec);
  await host.start(spec);
  assert.deepEqual(launches, [["saved", expected], ["image", expected]]);

  restorable = false;
  stored.set(CONTAINER_SNAPSHOT_KEY, { id: "expired", size: 1 });
  assert.deepEqual(await host.start(spec), { runtimeId: "runtime" });
  await host.restart(spec);
  assert.deepEqual(launches.slice(2), [
    ["expired", expected], ["image", expected], ["restart", expected],
  ]);
  assert.equal(stored.size, 0);
});

test("a stale workspace host cannot probe or restart a sandbox being shut down", async () => {
  const { SnapshotContainerAPI } = load("cloud/src/agent/sandbox/container-snapshot.ts", {
    "@cloudflare/computer/backends/container": { WorkspaceContainerAPI: class {
      start() { assert.fail("Closed workspace started a container"); }
      restart() { assert.fail("Closing workspace restarted a container"); }
      fetchPort() { assert.fail("Closed workspace contacted Docker"); }
    } },
    "../../lib/log": {},
  });
  const workspace = new AbortController();
  const sandbox = new AbortController();
  const host = new SnapshotContainerAPI({ container: { running: true } }, "basic", {
    workspace: workspace.signal,
    sandbox: sandbox.signal,
  });
  const spec = { env: {}, enableInternet: true };
  sandbox.abort(new Error("Sandbox is stopping"));
  assert.throws(() => host.restart(spec), /Sandbox is stopping/);
  workspace.abort(new Error("Workspace closed"));
  assert.throws(() => host.fetchPort(8080, "http://workspace/"), /Workspace closed/);
  await assert.rejects(host.start(spec), /Workspace closed/);
});

test("a sandbox whose Cloudflare instance could not be removed stays listed for another delete", async () => {
  const rows = new Set(["sandbox"]);
  let removable = false;
  const { purgeSandbox } = load("cloud/src/agent/sandbox/provision.ts", {
    "./registry": {
      removeSandboxRow: async (_env, _db, key) => { rows.delete(key); },
    },
  });
  const env = { Sandbox: { getByName: () => ({
    purge: async () => { if (!removable) throw new Error("Container is still running"); },
  }) } };
  await assert.rejects(purgeSandbox(env, {}, "sandbox"), /Container is still running/);
  assert.deepEqual([...rows], ["sandbox"]);
  removable = true;
  await purgeSandbox(env, {}, "sandbox");
  assert.equal(rows.size, 0);
});

test("a restart request fails when the sandbox could not be restarted", async () => {
  const forgotten = [];
  let removable = false;
  const { destroySandbox } = load("cloud/src/agent/sandbox/provision.ts", {
    "./registry": { forgetSandboxTouch: (key) => forgotten.push(key) },
  });
  const env = { Sandbox: { getByName: () => ({
    restart: async () => { if (!removable) throw new Error("Container is still running"); },
  }) } };
  await assert.rejects(destroySandbox(env, "sandbox"), /Container is still running/);
  assert.deepEqual(forgotten, []);
  removable = true;
  await destroySandbox(env, "sandbox");
  assert.deepEqual(forgotten, ["sandbox"]);
});

async function entryConnection(sync) {
  const { ProjectContainerBackend } = load("cloud/src/agent/sandbox/backend.ts", {
    "@cloudflare/computer/backends/container": { ContainerBackend: class {
      async connect() { return { runtimeId: "runtime", rpc: { sync, shell: "shell" } }; }
    } },
  });
  return new ProjectContainerBackend({}, new AbortController().signal).connect();
}

const streamOf = (items) => new ReadableStream({ start(controller) {
  for (const item of items) controller.enqueue(item);
  controller.close();
} });

test("workspace connections sync entry by entry because bulk pulls can stop advancing", async () => {
  const connection = await entryConnection({
    fetchChanges: () => "entries",
    fetchChangePack: () => "pack",
    applyChangePack: () => "push pack",
  });
  assert.equal(connection.rpc.sync.fetchChangePack, undefined);
  assert.equal(connection.rpc.sync.applyChangePack, undefined);
  assert.equal(connection.rpc.sync.fetchChanges(), "entries");
  assert.equal(connection.rpc.shell, "shell");
  assert.equal(connection.runtimeId, "runtime");
});

test("a push leaves out container-local paths and the file contents only they use", async () => {
  const sent = { objects: [], paths: [] };
  const connection = await entryConnection({
    pushObjects: async (objects) => {
      for await (const object of objects) sent.objects.push(object.hash[0]);
    },
    push: async ({ changes, senderCursor }) => {
      for await (const change of changes) sent.paths.push(change.path);
      return { appliedPushCursor: senderCursor };
    },
  });
  const hash = (byte) => new Uint8Array([byte]);
  const file = (path, ...bytes) => ({ kind: "file", path, chunks: bytes.map((byte) => ({ hash: hash(byte) })) });
  await connection.rpc.sync.pushObjects(streamOf([1, 2, 3].map((byte) => ({ hash: hash(byte), bytes: hash(byte) }))));
  const ack = await connection.rpc.sync.push({
    senderCursor: "cursor",
    changes: streamOf([
      file("/workspace/app/index.ts", 1),
      file("/workspace/.pnpm-store/v10/files/aa", 2, 3),
      file("/workspace/app/node_modules/left-pad/index.js", 2),
      { kind: "dir", path: "/workspace/app/.git" },
      { kind: "delete", path: "/workspace/app/.yarn/cache/a.zip" },
      file("/workspace/app/.yarn/releases/yarn.cjs", 3),
      { kind: "dir", path: "/workspace/app/cache" },
    ]),
  });
  assert.deepEqual(ack, { appliedPushCursor: "cursor" });
  assert.deepEqual(sent.paths, ["/workspace/app/index.ts", "/workspace/app/.yarn/releases/yarn.cjs", "/workspace/app/cache"]);
  assert.deepEqual(sent.objects, [1, 3]);
  await connection.rpc.sync.push({ senderCursor: "ack", changes: streamOf([]) });
  assert.deepEqual(sent.objects, [1, 3]);
});
