export const SANDBOX_INSTANCES = {
  lite: { vcpu: 1 / 16, memoryGib: 0.25, diskGb: 2 },
  basic: { vcpu: 0.25, memoryGib: 1, diskGb: 4 },
  "standard-1": { vcpu: 0.5, memoryGib: 4, diskGb: 8 },
  "standard-2": { vcpu: 1, memoryGib: 6, diskGb: 12 },
  "standard-3": { vcpu: 2, memoryGib: 8, diskGb: 16 },
  "standard-4": { vcpu: 4, memoryGib: 12, diskGb: 20 },
} as const;

export type SandboxInstanceType = keyof typeof SANDBOX_INSTANCES;
export const SANDBOX_INSTANCE_TYPES = Object.keys(SANDBOX_INSTANCES) as SandboxInstanceType[];
export const DEFAULT_SANDBOX_INSTANCE = "basic" satisfies SandboxInstanceType;
