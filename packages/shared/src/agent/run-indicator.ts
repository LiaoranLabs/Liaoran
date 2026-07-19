import type { TranslationKey } from "../locales/schema.ts";
import { AGENT_TASK_STATUS_LABEL_KEYS } from "../task-review.ts";

/**
 * The one visual contract for "an agent run is open on this task",
 * shared by every status pill and dispatch button on web and mobile.
 *
 * The rules the surfaces kept getting wrong independently:
 * - Only `running` spins. Queued waits, discussion/approval wait on
 *   the HUMAN — an animated spinner on those states signals work that
 *   is not happening.
 * - Tones: in-flight work reads warning; states waiting on the user
 *   read info; queued reads neutral.
 * - Labels come from the generic agentTask.status.* set, so a pill, a
 *   button, and the terminal never disagree on wording.
 *
 * Icons are semantic tokens (each platform maps them to its own icon
 * set); `spin` is only ever true for the spinner token.
 */
export type AgentRunIndicatorStatus =
  | "pending"
  | "running"
  | "discussion"
  | "awaiting_approval";

export interface AgentRunIndicator {
  status: AgentRunIndicatorStatus;
  tone: "neutral" | "warning" | "info";
  icon: "queued" | "spinner" | "reply" | "approval";
  spin: boolean;
  labelKey: TranslationKey;
}

const INDICATORS: Record<AgentRunIndicatorStatus, AgentRunIndicator> = {
  pending: {
    status: "pending",
    tone: "neutral",
    icon: "queued",
    spin: false,
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.pending,
  },
  running: {
    status: "running",
    tone: "warning",
    icon: "spinner",
    spin: true,
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.running,
  },
  discussion: {
    status: "discussion",
    tone: "info",
    icon: "reply",
    spin: false,
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.discussion,
  },
  awaiting_approval: {
    status: "awaiting_approval",
    tone: "info",
    icon: "approval",
    spin: false,
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.awaiting_approval,
  },
};

/** Indicator for an open (non-terminal) run status; null for terminal
 * or unknown statuses — render nothing. The status set matches
 * ACTIVE_AGENT_TASK_STATUSES / isActiveAgentTaskStatus in
 * task-review.ts — use that for activeness checks. */
export function agentRunIndicator(status: string): AgentRunIndicator | null {
  return (INDICATORS as Record<string, AgentRunIndicator>)[status] ?? null;
}

/** Indicator for LIST surfaces (task rows, kanban cards). Discussion is
 * hidden there by product decision: a parked "waiting for your reply"
 * pill on every list row is nagging, not glanceable status — that state
 * belongs to the task detail's agent cluster. */
export function listAgentRunPill(status: string): AgentRunIndicator | null {
  const indicator = agentRunIndicator(status);
  return indicator && indicator.status !== "discussion" ? indicator : null;
}
