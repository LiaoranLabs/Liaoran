import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";

export function getResultText(result?: { result?: unknown }): string | null {
  return typeof result?.result === "string" && result.result.trim()
    ? result.result.trim()
    : null;
}

export interface ToolRenderer {
  renderResult?: (
    call: AgentStepLog,
    result?: AgentStepLog,
  ) => React.ReactNode | null;
}
