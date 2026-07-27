import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";

/** Trimmed string payload of a tool-result step, or null. */
export function getResultText(result?: { result?: unknown }): string | null {
  return typeof result?.result === "string" && result.result.trim()
    ? result.result.trim()
    : null;
}

/** A web tool renderer contributes only a custom result view — the
 * command line + fold behavior come from the shared tool-format
 * registry consumed by run-view. */
export interface ToolRenderer {
  /** Render a custom result view instead of raw text. */
  renderResult?: (call: AgentStepLog, result?: AgentStepLog) => React.ReactNode | null;
}
