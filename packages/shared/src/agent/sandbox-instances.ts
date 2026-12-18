const instance = (vcpu: number, memoryGib: number) =>
  ({ vcpu, memoryGib, diskGb: 20 } as const);

export const SANDBOX_INSTANCES = {
  lite: instance(1 / 16, 0.25),
  basic: instance(0.25, 1),
  "standard-1": instance(0.5, 4),
  "standard-2": instance(1, 6),
  "standard-3": instance(2, 8),
  "standard-4": instance(4, 12),
} as const;

export type SandboxInstanceType = keyof typeof SANDBOX_INSTANCES;
export const SANDBOX_INSTANCE_TYPES = Object.keys(SANDBOX_INSTANCES) as SandboxInstanceType[];
export const DEFAULT_SANDBOX_INSTANCE = "basic" satisfies SandboxInstanceType;
