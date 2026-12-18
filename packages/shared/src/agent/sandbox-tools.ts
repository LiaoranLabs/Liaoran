import type { SandboxInstanceType } from "./sandbox-instances.ts";

export const SANDBOX_OPT_IN_TOOL = "sandbox";

export function agentSandboxEnabled(
  tools: string[] | null | undefined,
): boolean {
  return !tools || tools.length === 0 || tools.includes(SANDBOX_OPT_IN_TOOL);
}

export const SANDBOX_API = "/sandbox";
export const SANDBOX_STATUS_KEY = ["sandbox-status"] as const;
export const SANDBOX_JOB_LIST_API = `${SANDBOX_API}/jobs`;

export type SandboxJobStatus = "running" | "stopping" | "completed" | "cancelled" | "failed";

export const isSandboxJobPending = (status: SandboxJobStatus | undefined) =>
  status === "running" || status === "stopping";

export const SANDBOX_JOB_STATUS_LABEL_KEYS = {
  running: "sandbox.panel.statusRunning",
  stopping: "sandbox.panel.statusStopping",
  completed: "agentTask.status.completed",
  cancelled: "agentTask.status.stopped",
  failed: "agentTask.status.failed",
} as const satisfies Record<SandboxJobStatus, string>;

export interface SandboxJobSummary {
  jobId: string;
  agentTaskId: string;
  command: string;
  startedAt: number;
  status: SandboxJobStatus;
  exitCode: number | null;
}

export interface SandboxJobOutput {
  status: SandboxJobStatus;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface SandboxStartProgress {
  stage: "container" | "upload" | "download" | "dependencies";
  fraction?: number;
}

export const SANDBOX_START_STAGE_LABEL_KEYS = {
  container: "sandbox.start.container",
  upload: "sandbox.start.upload",
  download: "sandbox.start.download",
  dependencies: "sandbox.start.dependencies",
} as const satisfies Record<SandboxStartProgress["stage"], string>;

const SANDBOX_START_STAGE_SPANS = {
  container: [0, 10],
  upload: [10, 45],
  download: [45, 60],
  dependencies: [60, 100],
} as const satisfies Record<SandboxStartProgress["stage"], readonly [number, number]>;

export function sandboxStartPercent(progress?: SandboxStartProgress): number {
  const [from, to] = SANDBOX_START_STAGE_SPANS[progress?.stage ?? "container"];
  const fraction = Math.min(1, Math.max(0, progress?.fraction ?? 0));
  return Math.round(from + (to - from) * fraction);
}

export interface SandboxStatus {
  status: "none" | "starting" | "running" | "stopping" | "stopped";
  instanceType: SandboxInstanceType;
  activeInstanceType: SandboxInstanceType | null;
  activeDiskGb: number | null;
  hasSnapshot: boolean;
  lastUsedAt: string | null;
  progress?: SandboxStartProgress;
}

export type SandboxRunState = Exclude<SandboxStatus["status"], "none">;

export const canChangeSandboxPerformance = (status: SandboxStatus["status"] | undefined) =>
  status === "none" || status === "stopped";

export const isSandboxUp = (status: SandboxStatus["status"] | undefined) =>
  status === "starting" || status === "running";

export const SANDBOX_STATUS_LABEL_KEYS = {
  none: "sandbox.panel.statusNone",
  stopped: "sandbox.panel.statusStopped",
  starting: "sandbox.panel.statusStarting",
  running: "sandbox.panel.statusRunning",
  stopping: "sandbox.panel.statusStopping",
} as const satisfies Record<SandboxStatus["status"], string>;
