import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  credits: 1,
  failSettlement: false,
  depleteOnSettlement: false,
  running: false,
  windows: [] as { from: number; to: number; sessionId: string }[],
  resolveMonitor: () => {},
  gate: vi.fn(),
  sync: vi.fn(),
  close: vi.fn(),
  snapshot: vi.fn(),
  exec: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(protected ctx: unknown, protected env: unknown) {}
  },
}));
vi.mock("@cloudflare/computer/backends/container", () => ({ withWorkspaceContainer: (base: unknown) => base }));
vi.mock("@cloudflare/sandbox", () => ({ DirectoryBackup: class {} }));
vi.mock("agents", () => ({ getAgentByName: async () => ({
  syncSandbox: async () => { fake.sync(); fake.running = true; }, closeSandbox: fake.close,
}) }));
vi.mock("../src/db", () => ({ getTenantDb: async () => ({}) }));
vi.mock("../src/lib/broadcast", () => ({ broadcastToUser: async () => {} }));
vi.mock("../src/lib/log", () => ({ log: { error: vi.fn() }, errorMessage: (error: unknown) => String(error) }));
vi.mock("../src/lib/billing/ai-usage", () => ({ assertCanSpendCredits: async () => {
  fake.gate();
  if (fake.credits <= 0) throw new Error("AI credit quota exhausted");
} }));
vi.mock("../src/lib/billing/sandbox-usage", () => ({ recordSandboxUsage: async (_env: unknown, _db: unknown, _key: unknown, window: { from: number; to: number; sessionId: string }) => {
  fake.windows.push(structuredClone(window));
  if (fake.failSettlement) throw new Error("database unavailable");
  if (fake.depleteOnSettlement) fake.credits = 0;
} }));
vi.mock("../src/lib/billing/sandbox-prices", async () => {
  const { SANDBOX_BASELINE_PRICE } = await import("../src/lib/billing/sandbox-pricing");
  return { resolveSandboxPrice: async () => SANDBOX_BASELINE_PRICE };
});
vi.mock("../src/agent/sandbox/backups", () => ({
  BackupGoneError: class extends Error {}, restoreBackup: async () => {}, saveBackup: async () => ({}),
}));
vi.mock("../src/agent/sandbox/snapshot", () => ({ recordSnapshot: async (_env: unknown, _db: unknown, _key: unknown, backup: (ttl: number) => Promise<unknown>) => { fake.snapshot(); await backup(600); } }));
vi.mock("../src/agent/sandbox/processes", () => ({
  capture: async (_container: unknown, argv: string[]) => argv.join(" ").includes("cpu.stat") ? "boot\nusage_usec 0" : "",
}));
vi.mock("../src/agent/sandbox/exec", () => ({ execStream: (...args: unknown[]) => { fake.exec(...args); return new ReadableStream(); } }));
vi.mock("../src/agent/sandbox/terminal", () => ({ openTerminal: async () => new Response("terminal") }));

vi.resetModules();
const { Sandbox } = await import("../src/agent/sandbox/do");

function fixture() {
  const values = new Map<string, unknown>();
  let alarm: number | null = null;
  const pending: Promise<unknown>[] = [];
  const initializing: Promise<void>[] = [];
  const context = {
    storage: {
      get: async (key: string) => structuredClone(values.get(key)),
      put: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
      getAlarm: async () => alarm,
      setAlarm: async (at: number) => { alarm = at; },
      deleteAlarm: async () => { alarm = null; },
      deleteAll: async () => { values.clear(); },
    },
    container: {
      get running() { return fake.running; },
      setInactivityTimeout: async () => {},
      monitor: () => new Promise<void>((resolve) => { fake.resolveMonitor = resolve; }),
      destroy: async () => { fake.running = false; fake.resolveMonitor(); },
    },
    exports: {},
    blockConcurrencyWhile: (run: () => Promise<void>) => { initializing.push(run()); },
    waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
  } as unknown as DurableObjectState;
  const env = { AI_CREDIT_RULES_JSON: { costMultiplier: 1.2, minimumUsdPerRun: 0, roundingDecimalPlaces: 6 } } as unknown as Env;
  const create = () => new Sandbox(context, env);
  const sandbox = create();
  return {
    sandbox, create, pending,
    start: () => sandbox.prepareWorkspace({ userId: "user", sandboxKey: "wb-user" }, null),
    alarm: async (instance = sandbox) => { await Promise.all(initializing); alarm = null; await instance.alarm(); },
    hasAlarm: () => alarm != null,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  fake.credits = 1;
  fake.failSettlement = false;
  fake.depleteOnSettlement = false;
  fake.running = false;
  fake.windows = [];
  vi.clearAllMocks();
});
afterEach(() => { vi.useRealTimers(); });

describe("Sandbox billing lifecycle", () => {
  it("checks Credits before starting a container", async () => {
    const f = fixture();
    fake.credits = 0;
    await expect(f.start()).rejects.toThrow("AI credit quota exhausted");
    expect(fake.sync).not.toHaveBeenCalled();
    expect(fake.running).toBe(false);
    expect(fake.windows).toEqual([]);
  });

  it("settles background runtime and stops with a snapshot when Credits run out", async () => {
    const f = fixture();
    await f.start();
    fake.depleteOnSettlement = true;
    vi.setSystemTime(60_000);
    await f.alarm();
    expect(fake.windows).toHaveLength(1);
    expect(fake.windows[0]).toMatchObject({ from: 0, to: 60000 });
    expect(fake.running).toBe(false);
    expect(fake.snapshot).toHaveBeenCalledOnce();
    expect(f.hasAlarm()).toBe(false);
  });

  it("allows stopping and saving files after Credits are exhausted, including partial usage", async () => {
    const f = fixture();
    await f.start();
    const checks = fake.gate.mock.calls.length;
    fake.credits = 0;
    vi.setSystemTime(20_000);
    await f.sandbox.stop();
    expect(fake.gate).toHaveBeenCalledTimes(checks);
    expect(fake.snapshot).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
    expect(fake.windows[0]).toMatchObject({ from: 0, to: 20000 });
    expect(fake.running).toBe(false);
  });

  it("stops compute on settlement failure and retries persisted charges without billing offline time", async () => {
    const f = fixture();
    await f.start();
    fake.failSettlement = true;
    vi.setSystemTime(60_000);
    await expect(f.alarm()).rejects.toThrow("database unavailable");
    expect(fake.running).toBe(false);
    expect(f.hasAlarm()).toBe(true);
    fake.failSettlement = false;
    vi.setSystemTime(600_000);
    await f.alarm(f.create());
    expect(fake.windows.every((window) => window.from === 0 && window.to === 60000)).toBe(true);
    expect(f.hasAlarm()).toBe(false);
  });

  it("stops idle containers even though billing alarms keep their Durable Object awake", async () => {
    const f = fixture();
    await f.start();
    vi.setSystemTime(600_000);
    await f.alarm();
    expect(fake.running).toBe(false);
    expect(fake.windows[0]).toMatchObject({ from: 0, to: 600000 });
  });

  it("does not stop an active command as idle or restart compute from its completion callback", async () => {
    const f = fixture();
    await f.start();
    await f.sandbox.execStream("long command");
    vi.setSystemTime(600_000);
    await f.alarm();
    expect(fake.running).toBe(true);
    await f.sandbox.stop();
    const syncs = fake.sync.mock.calls.length;
    const [, , , synchronize, settled] = fake.exec.mock.calls[0];
    await synchronize();
    settled();
    expect(fake.sync).toHaveBeenCalledTimes(syncs);
    expect(fake.running).toBe(false);
  });
});
