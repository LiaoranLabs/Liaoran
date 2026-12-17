import {
  SANDBOX_INSTANCES,
  type SandboxInstanceType,
} from "@liaoran/shared/agent/sandbox-instances";
import type { AiUsageCost } from "../../lib/ai-provider/pricing/calculate";
import { calculateAiCredits, type AiCreditRules } from "../../lib/billing/config";
import {
  SANDBOX_BASELINE_PRICE,
  type SandboxPriceSnapshot,
} from "../../lib/billing/sandbox-pricing";

const DURABLE_OBJECT_GB = 0.128;
const ESTIMATED_CPU_SHARE = 0.1;
export const SANDBOX_BILLING_INTERVAL_MS = 60_000;
export const SANDBOX_IDLE_TIMEOUT_MS = 10 * 60_000;
export const LEGACY_SANDBOX_INSTANCE = "standard-2" satisfies SandboxInstanceType;
const USAGE_KEY = "liaoran:sandbox-usage";

export interface CpuSample {
  bootId: string;
  seconds: number;
}

export interface SandboxUsageWindow {
  sessionId: string;
  instanceType?: SandboxInstanceType;
  from: number;
  to: number;
  cpuSeconds: number;
  cpuSource: "measured" | "estimated";
  costBefore: number;
  rules: AiCreditRules;
  price?: SandboxPriceSnapshot;
}

interface UsageState {
  sessionId: string;
  instanceType?: SandboxInstanceType;
  through: number;
  observedAt: number;
  activityAt: number;
  cpu: CpuSample | null;
  lastCpu: CpuSample | null;
  bootId?: string;
  cost: number;
  rules: AiCreditRules;
  price?: SandboxPriceSnapshot;
  pending?: SandboxUsageWindow;
  end?: { at: number; cpu: CpuSample | null };
}

export function parseCpuSample(output: string): CpuSample | null {
  const [bootId] = output.trim().split("\n");
  const usage = /^usage_usec\s+(\d+)$/m.exec(output)?.[1];
  if (!bootId || usage == null) return null;
  const seconds = Number(usage) / 1_000_000;
  return Number.isFinite(seconds) ? { bootId, seconds } : null;
}

function measureWindow(window: SandboxUsageWindow) {
  const seconds = (window.to - window.from) / 1000;
  if (
    !Number.isFinite(seconds) || seconds <= 0 ||
    !Number.isFinite(window.cpuSeconds) || window.cpuSeconds < 0
  )
    throw new RangeError("Invalid sandbox usage window");
  const instanceType = window.instanceType ?? LEGACY_SANDBOX_INSTANCE;
  const spec = SANDBOX_INSTANCES[instanceType];
  const cpuSeconds = Math.min(window.cpuSeconds, seconds * spec.vcpu);
  const { rates } = window.price ?? SANDBOX_BASELINE_PRICE;
  const totalUsd = cpuSeconds * rates.cpu + seconds * (
    spec.memoryGib * rates.memory + spec.diskGb * rates.disk + DURABLE_OBJECT_GB * rates.durableObject
  );
  return { instanceType, spec, seconds, cpuSeconds, totalUsd };
}

export function priceSandboxUsage(key: string, window: SandboxUsageWindow) {
  const { instanceType, spec, seconds, cpuSeconds, totalUsd } = measureWindow(window);
  const { version, rates } = window.price ?? SANDBOX_BASELINE_PRICE;
  const rules = { ...window.rules, minimumUsdPerRun: 0 };
  const credits = Number((
    calculateAiCredits(window.costBefore + totalUsd, rules) -
    calculateAiCredits(window.costBefore, rules)
  ).toFixed(6));
  return {
    kind: "sandbox",
    status: "calculated",
    method: "estimated",
    provider: "cloudflare",
    model: `sandbox/${instanceType}`,
    version,
    source: "cloudflare",
    totalUsd,
    sandbox: {
      key,
      sessionId: window.sessionId,
      from: window.from,
      to: window.to,
      cpuSeconds,
      cpuSource: window.cpuSource,
      estimatedCpuSeconds: window.cpuSource === "estimated" ? cpuSeconds : 0,
      memoryGibSeconds: seconds * spec.memoryGib,
      diskGbSeconds: seconds * spec.diskGb,
      durableObjectGbSeconds: seconds * DURABLE_OBJECT_GB,
      rates,
      costMultiplier: rules.costMultiplier,
      credits,
    },
  } satisfies AiUsageCost;
}

type SandboxUsage = NonNullable<AiUsageCost["sandbox"]>;

export function mergeSandboxUsage(
  previous: SandboxUsage,
  next: ReturnType<typeof priceSandboxUsage>["sandbox"],
): SandboxUsage {
  return {
    ...previous,
    to: next.to,
    cpuSeconds: previous.cpuSeconds + next.cpuSeconds,
    cpuSource: previous.cpuSource === next.cpuSource ? next.cpuSource : "mixed",
    estimatedCpuSeconds:
      (previous.estimatedCpuSeconds ?? 0) + next.estimatedCpuSeconds,
    memoryGibSeconds: previous.memoryGibSeconds + next.memoryGibSeconds,
    diskGbSeconds: previous.diskGbSeconds + next.diskGbSeconds,
    durableObjectGbSeconds:
      previous.durableObjectGbSeconds + next.durableObjectGbSeconds,
    credits: Number((previous.credits + next.credits).toFixed(6)),
  };
}

export class SandboxUsageMeter {
  private serial: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: Pick<DurableObjectStorage, "get" | "put">,
    private readonly rules: () => AiCreditRules,
    private readonly settle: (window: SandboxUsageWindow) => Promise<void>,
    private readonly price: () => Promise<SandboxPriceSnapshot>,
    private readonly instanceType: () => SandboxInstanceType,
  ) {}

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.serial.then(run);
    this.serial = next.catch(() => {});
    return next;
  }

  private async save(state: UsageState | null) {
    await this.storage.put(USAGE_KEY, state);
  }

  private async flush(state: UsageState) {
    if (!state.pending) return;
    await this.settle(state.pending);
    state.cost += measureWindow(state.pending).totalUsd;
    state.through = state.pending.to;
    delete state.pending;
    await this.save(state);
  }

  private async charge(state: UsageState, at: number, cpu: CpuSample | null) {
    await this.flush(state);
    if (at <= state.through) return;
    const measured = cpu && state.cpu &&
      cpu.bootId === state.cpu.bootId && cpu.seconds >= state.cpu.seconds;
    const instanceType = state.instanceType ?? LEGACY_SANDBOX_INSTANCE;
    state.pending = {
      sessionId: state.sessionId,
      instanceType,
      from: state.through,
      to: at,
      cpuSeconds: measured
        ? cpu.seconds - state.cpu!.seconds
        : (at - state.through) / 1000 * SANDBOX_INSTANCES[instanceType].vcpu * ESTIMATED_CPU_SHARE,
      cpuSource: measured ? "measured" : "estimated",
      costBefore: state.cost,
      rules: state.rules,
      price: state.price ?? SANDBOX_BASELINE_PRICE,
    };
    state.cpu = cpu;
    await this.save(state);
    await this.flush(state);
  }

  private async finish(state: UsageState) {
    await this.charge(state, state.end!.at, state.end!.cpu);
    await this.save(null);
  }

  active() {
    return this.enqueue(async () => !!(await this.storage.get(USAGE_KEY)));
  }

  touch(now: number) {
    return this.enqueue(async () => {
      const state = await this.storage.get<UsageState | null>(USAGE_KEY);
      if (state && !state.end) {
        state.activityAt = now;
        await this.save(state);
      }
    });
  }

  update(now: number, cpu: CpuSample | null, activity = false, startedAt = now) {
    return this.enqueue(async () => {
      let state = await this.storage.get<UsageState | null>(USAGE_KEY);
      if (state?.end) {
        await this.finish(state);
        state = null;
      }
      if (state && now < state.observedAt) return;
      if (state && cpu && state.bootId && cpu.bootId !== state.bootId) {
        state.end = { at: state.observedAt, cpu: state.lastCpu };
        await this.save(state);
        await this.finish(state);
        state = null;
        startedAt = now;
      }
      state ??= {
        sessionId: crypto.randomUUID(),
        instanceType: this.instanceType(),
        through: startedAt,
        observedAt: now,
        activityAt: now,
        cpu,
        lastCpu: cpu,
        bootId: cpu?.bootId,
        cost: 0,
        rules: this.rules(),
        price: await this.price(),
      };
      state.observedAt = now;
      state.lastCpu = cpu;
      state.bootId ??= cpu?.bootId;
      if (activity) state.activityAt = now;
      await this.save(state);
      await this.flush(state);
      if (now - state.through >= SANDBOX_BILLING_INTERVAL_MS) {
        await this.charge(state, now, cpu);
        state.price = await this.price();
        await this.save(state);
      }
      return state.activityAt;
    });
  }

  close(now?: number, cpu: CpuSample | null = null) {
    return this.enqueue(async () => {
      const state = await this.storage.get<UsageState | null>(USAGE_KEY);
      if (!state) return;
      state.end ??= {
        at: now ?? state.observedAt,
        cpu: now == null ? state.lastCpu : cpu,
      };
      await this.save(state);
      await this.finish(state);
    });
  }
}
