import { describe, expect, it, vi } from "vitest";
import type { SandboxInstanceType } from "@liaoran/shared/agent/sandbox-instances";
import { sandboxAllocation } from "../src/agent/sandbox/allocation";
import { parseCpuSample, priceSandboxUsage, SandboxUsageMeter, type SandboxUsageWindow } from "../src/agent/sandbox/usage";
import { SANDBOX_BASELINE_PRICE } from "../src/lib/billing/sandbox-pricing";

const rules = { costMultiplier: 1.2, minimumUsdPerRun: 0, roundingDecimalPlaces: 6 };
const sample = (seconds: number, bootId = "boot") => ({ seconds, bootId });
const window = (overrides: Partial<SandboxUsageWindow> = {}): SandboxUsageWindow => ({
  sessionId: "session", from: 0, to: 3_600_000, cpuSeconds: 90,
  cpuSource: "measured", costBefore: 0, rules, ...overrides,
});

function fixture(
  settle = vi.fn(async (_window: SandboxUsageWindow) => {}),
  price = async () => SANDBOX_BASELINE_PRICE,
  instanceType: () => SandboxInstanceType = () => "basic",
) {
  const values = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => structuredClone(values.get(key)),
    put: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
  } as unknown as DurableObjectStorage;
  const create = () => new SandboxUsageMeter(storage, () => rules, settle, price, () => sandboxAllocation(instanceType()));
  return { create, meter: create(), settle, values };
}

describe("Sandbox resource prices", () => {
  it.each([
    ["lite", 1 / 16, 0.25, 2],
    ["basic", 0.25, 1, 4],
    ["standard-1", 0.5, 4, 8],
    ["standard-2", 1, 6, 12],
    ["standard-3", 2, 8, 16],
    ["standard-4", 4, 12, 20],
  ] as const)("caps CPU and prices the current and legacy disks for %s", (instanceType, cpu, memory, legacyDisk) => {
    const price = priceSandboxUsage("key", window({ ...sandboxAllocation(instanceType), to: 1000 }));
    expect(price.model).toBe(`sandbox/${instanceType}`);
    expect(price.sandbox).toMatchObject({ cpuSeconds: cpu, memoryGibSeconds: memory, diskGbSeconds: 20 });
    expect(price.totalUsd).toBeCloseTo(
      cpu * 0.00002 + memory * 0.0000025 + 20 * 0.00000007 + 0.128 * 0.0000125, 12,
    );
    const legacy = priceSandboxUsage("key", window({ instanceType, to: 1000 }));
    expect(legacy.sandbox.diskGbSeconds).toBe(legacyDisk);
    expect(price.totalUsd - legacy.totalUsd).toBeCloseTo((20 - legacyDisk) * 0.00000007, 12);
  });

  it("prices windows without a recorded size as standard-2", () => {
    const price = priceSandboxUsage("wb-user", window());
    expect(price).toMatchObject({ kind: "sandbox", method: "estimated", provider: "cloudflare", model: "sandbox/standard-2" });
    expect(price.totalUsd).toBeCloseTo(0.064584, 10);
    expect(price.sandbox).toMatchObject({ memoryGibSeconds: 21600, diskGbSeconds: 43200, durableObjectGbSeconds: 460.8, credits: 0.077501 });
    expect(priceSandboxUsage("key", window({ cpuSeconds: 0 })).sandbox.credits).toBe(0.075341);
    expect(priceSandboxUsage("key", window({ cpuSeconds: 900 })).sandbox.credits).toBe(0.096941);
  });

  it("caps CPU to allocated vCPUs and excludes the model per-run minimum", () => {
    const full = priceSandboxUsage("key", window({ cpuSeconds: 3600 }));
    expect(priceSandboxUsage("key", window({ cpuSeconds: 999999 })).totalUsd).toBe(full.totalUsd);
    expect(priceSandboxUsage("key", window({ rules: { ...rules, minimumUsdPerRun: 10 } })).sandbox.credits).toBe(0.077501);
    expect(() => priceSandboxUsage("key", window({ to: 0 }))).toThrow();
    expect(() => priceSandboxUsage("key", window({ cpuSeconds: NaN }))).toThrow();
  });

  it("parses cgroup v2 CPU counters and rejects unavailable counters", () => {
    expect(parseCpuSample("boot\nusage_usec 1234567\nuser_usec 1000000")).toEqual(sample(1.234567));
    expect(parseCpuSample("boot\n")).toBeNull();
  });
});

describe("persistent Sandbox resource meter", () => {
  it("keeps a pending legacy charge and the rest of that session on the original disk", async () => {
    const f = fixture();
    f.values.set("liaoran:sandbox-usage", {
      sessionId: "session", instanceType: "basic", through: 0, observedAt: 60_000, activityAt: 0,
      cpu: null, lastCpu: null, cost: 0, rules,
      pending: window({ instanceType: "basic", to: 60_000, cpuSeconds: 1.5 }),
    });
    await f.create().close(90_000);
    const [pending, final] = f.settle.mock.calls.map(([w]) => priceSandboxUsage("key", w));
    expect(pending.sandbox).toMatchObject({ diskGbSeconds: 240, credits: 0.000352 });
    expect(final.sandbox.diskGbSeconds).toBe(120);
    expect(f.settle.mock.calls[1][0].costBefore).toBeCloseTo(0.0002928, 12);
  });

  it("keeps the original size for CPU estimates and unsettled charges after a preference change", async () => {
    let instance: SandboxInstanceType = "standard-4";
    const f = fixture(undefined, undefined, () => instance);
    await f.meter.update(0, null);
    instance = "lite";
    f.settle.mockRejectedValueOnce(new Error("offline"));
    await expect(f.meter.close(60_000)).rejects.toThrow("offline");
    await f.create().close(90_000);
    expect(f.settle.mock.calls[0][0]).toEqual(f.settle.mock.calls[1][0]);
    expect(f.settle.mock.calls[1][0]).toMatchObject({ instanceType: "standard-4", diskGb: 20, cpuSeconds: 24 });
    await f.meter.update(120_000, null);
    await f.meter.close(180_000);
    expect(f.settle.mock.calls[2][0]).toMatchObject({ instanceType: "lite", diskGb: 20, cpuSeconds: 0.375 });
  });

  it("applies new quotations from the next interval without repricing prior runtime", async () => {
    let quote = structuredClone(SANDBOX_BASELINE_PRICE);
    const f = fixture(undefined, async () => quote);
    await f.meter.update(0, sample(0));
    quote = { version: "updated", rates: { ...quote.rates, memory: quote.rates.memory * 2 } };
    await f.meter.update(60_000, sample(1));
    await f.meter.update(120_000, sample(2));
    const [first, next] = f.settle.mock.calls.map(([w]) => priceSandboxUsage("key", w));
    expect(first.version).toBe(SANDBOX_BASELINE_PRICE.version);
    expect(next.version).toBe("updated");
    expect(next.totalUsd! - first.totalUsd!).toBeCloseTo(0.00015, 10);
  });

  it("keeps pending and partial usage on the original quotation across a refresh and restart", async () => {
    let quote = structuredClone(SANDBOX_BASELINE_PRICE);
    const f = fixture(undefined, async () => quote);
    await f.meter.update(0, sample(0));
    f.settle.mockRejectedValueOnce(new Error("offline"));
    await expect(f.meter.close(30_000, sample(1))).rejects.toThrow();
    quote = { version: "new-price", rates: { ...quote.rates, cpu: 1 } };
    await f.create().close(600_000);
    expect(f.settle.mock.calls[0][0]).toEqual(f.settle.mock.calls[1][0]);
    expect(priceSandboxUsage("key", f.settle.mock.calls[1][0]).version).toBe(SANDBOX_BASELINE_PRICE.version);
  });

  it("shares one session across concurrent commands and settles only one interval", async () => {
    const f = fixture();
    await Promise.all(Array.from({ length: 5 }, () => f.meter.update(0, sample(10), true)));
    await Promise.all(Array.from({ length: 5 }, () => f.meter.update(60_000, sample(12))));
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0][0]).toMatchObject({ from: 0, to: 60_000, cpuSeconds: 2, cpuSource: "measured" });
  });

  it("settles partial intervals, then stops charging until a new session starts", async () => {
    const f = fixture();
    await f.meter.update(1000, sample(0));
    await f.meter.close(31_000, sample(3));
    await f.meter.close(99_000, sample(4));
    expect(await f.meter.active()).toBe(false);
    expect(f.settle).toHaveBeenCalledTimes(1);
    await f.create().update(600_000, sample(0, "next"));
    await f.meter.close(630_000, sample(2, "next"));
    expect(f.settle.mock.calls.map(([w]) => [w.from, w.to])).toEqual([[1000, 31000], [600000, 630000]]);
    expect(f.settle.mock.calls[0][0].sessionId).not.toBe(f.settle.mock.calls[1][0].sessionId);
  });

  it("replays the exact pending receipt after an ambiguous database failure", async () => {
    const settle = vi.fn(async (_window: SandboxUsageWindow) => {});
    settle.mockRejectedValueOnce(new Error("commit acknowledgement lost"));
    const f = fixture(settle);
    await f.meter.update(0, sample(0));
    await expect(f.meter.update(60_000, sample(1))).rejects.toThrow();
    await f.create().update(120_000, sample(3));
    expect(settle.mock.calls[0][0]).toEqual(settle.mock.calls[1][0]);
    expect(settle.mock.calls[2][0]).toMatchObject({ from: 60000, to: 120000, cpuSeconds: 2 });
  });

  it("persists the stop boundary even when settlement is temporarily unavailable", async () => {
    const f = fixture();
    await f.meter.update(0, sample(0));
    f.settle.mockRejectedValueOnce(new Error("offline"));
    await expect(f.meter.close(30_000, sample(1))).rejects.toThrow();
    await f.create().close(900_000, sample(20));
    expect(f.settle).toHaveBeenCalledTimes(2);
    expect(f.settle.mock.calls[0][0]).toEqual(f.settle.mock.calls[1][0]);
    expect(await f.meter.active()).toBe(false);
  });

  it("does not bill an unobserved offline gap or a container restart", async () => {
    const f = fixture();
    await f.meter.update(0, sample(0));
    await f.meter.update(30_000, sample(1));
    await f.create().update(600_000, sample(0, "restarted"));
    await f.meter.close(630_000, sample(2, "restarted"));
    expect(f.settle.mock.calls.map(([w]) => [w.from, w.to])).toEqual([[0, 30000], [600000, 630000]]);
  });

  it("estimates 10% of the allocated CPU when metrics cannot be read", async () => {
    const f = fixture();
    await f.meter.update(0, null);
    await f.meter.update(60_000, null);
    expect(f.settle.mock.calls[0][0]).toMatchObject({ instanceType: "basic", cpuSeconds: 1.5, cpuSource: "estimated" });
  });

  it("rounds cumulative session cost instead of adding rounding for each checkpoint", async () => {
    const f = fixture();
    await f.meter.update(0, sample(0));
    for (let minute = 1; minute <= 60; minute++) await f.meter.update(minute * 60_000, sample(minute * 1.5));
    const charged = f.settle.mock.calls.reduce((sum, [w]) => sum + priceSandboxUsage("key", w).sandbox.credits, 0);
    expect(charged).toBeCloseTo(0.02592, 8);
  });

  it("tracks terminal activity separately from billing checkpoints", async () => {
    const f = fixture();
    await f.meter.update(0, sample(0));
    await f.meter.touch(45_000);
    expect(await f.meter.update(60_000, sample(1))).toBe(45000);
    await f.meter.close();
    expect(f.settle).toHaveBeenCalledTimes(1);
  });
});
