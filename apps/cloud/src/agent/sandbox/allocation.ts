import type { ContainerInstanceSize } from "@cloudflare/computer/backends/container";
import {
  SANDBOX_INSTANCES,
  type SandboxInstanceType,
} from "@liaoran/shared/agent/sandbox-instances";

export interface SandboxAllocation {
  instanceType: SandboxInstanceType;
  diskGb: number;
}

const LEGACY_DISK_GB = {
  lite: 2,
  basic: 4,
  "standard-1": 8,
  "standard-2": 12,
  "standard-3": 16,
  "standard-4": 20,
} satisfies Record<SandboxInstanceType, number>;

export function sandboxAllocation(instanceType: SandboxInstanceType): SandboxAllocation {
  return { instanceType, diskGb: SANDBOX_INSTANCES[instanceType].diskGb };
}

export function storedSandboxAllocation(stored: Partial<SandboxAllocation> | null): SandboxAllocation {
  const instanceType = stored?.instanceType ?? "standard-2";
  return { instanceType, diskGb: stored?.diskGb ?? LEGACY_DISK_GB[instanceType] };
}

export function containerInstance(stored: Partial<SandboxAllocation> | null): ContainerInstanceSize {
  const { instanceType, diskGb } = storedSandboxAllocation(stored);
  if (stored?.diskGb == null) return instanceType;
  const { vcpu, memoryGib } = SANDBOX_INSTANCES[instanceType];
  return { vcpu, memoryMib: memoryGib * 1024, diskMb: diskGb * 1000 };
}
