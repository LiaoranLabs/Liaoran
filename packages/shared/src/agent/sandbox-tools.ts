export const SANDBOX_OPT_IN_TOOL = "sandbox";

export function agentSandboxEnabled(
  tools: string[] | null | undefined,
): boolean {
  return !tools || tools.length === 0 || tools.includes(SANDBOX_OPT_IN_TOOL);
}

export const SANDBOX_API = "/sandbox";
export const SANDBOX_STATUS_KEY = ["sandbox-status"] as const;

export interface SandboxStatus {
  status: "none" | "starting" | "running" | "stopping" | "stopped";
  hasSnapshot: boolean;
  lastUsedAt: string | null;
}

export type SandboxRunState = Exclude<SandboxStatus["status"], "none">;

export const isSandboxUp = (status: SandboxStatus["status"] | undefined) =>
  status === "starting" || status === "running";

export const SANDBOX_STATUS_LABEL_KEYS = {
  none: "sandbox.panel.statusNone",
  stopped: "sandbox.panel.statusStopped",
  starting: "sandbox.panel.statusStarting",
  running: "sandbox.panel.statusRunning",
  stopping: "sandbox.panel.statusStopping",
} as const satisfies Record<SandboxStatus["status"], string>;
