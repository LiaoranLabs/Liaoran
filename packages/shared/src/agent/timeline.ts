import { formatLocalTime } from "../util/date.ts";

/**
 * Shared primitives for agent-run step logs. The old buildTimeline
 * derivation was replaced by run-view.ts (buildRunView); what remains
 * here is the step-log shape and the timestamp formatter both
 * platforms still consume.
 */

export interface AgentStepLog {
  step: number;
  type: "text" | "tool_call" | "tool_result" | "error";
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

/** Captured per tool part so file-producing chips (write/edit)
 * deep-link to the workspace the tool actually wrote to — even when
 * the agent flipped `set_workspace` mid-turn. */
export interface WorkspaceBinding {
  projectId: string | null;
  projectName: string | null;
}

export function formatStepTimestamp(timestamp: string): string {
  const d = new Date(timestamp);
  return formatLocalTime(d, { seconds: true });
}
