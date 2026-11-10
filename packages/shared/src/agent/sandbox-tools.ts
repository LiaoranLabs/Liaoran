export const SANDBOX_OPT_IN_TOOL = "sandbox";

export function agentSandboxEnabled(
  tools: string[] | null | undefined,
): boolean {
  return !tools || tools.length === 0 || tools.includes(SANDBOX_OPT_IN_TOOL);
}

export const SANDBOX_API = "/sandbox";
export const SANDBOX_STATUS_KEY = ["sandbox-status"] as const;

export interface SandboxStatus {
  status: "none" | "running" | "stopped";
  hasSnapshot: boolean;
  lastUsedAt: string | null;
}

export const SANDBOX_STATUS_LABEL_KEYS = {
  none: "sandbox.panel.statusNone",
  stopped: "sandbox.panel.statusStopped",
  running: "sandbox.panel.statusRunning",
} as const satisfies Record<SandboxStatus["status"], string>;
