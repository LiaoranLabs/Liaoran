import type { TranslationKey } from "../locales/schema.ts";
import { AGENT_TASK_STATUS_LABEL_KEYS } from "../task-review.ts";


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


export function agentRunIndicator(status: string): AgentRunIndicator | null {
  return (INDICATORS as Record<string, AgentRunIndicator>)[status] ?? null;
}


export function listAgentRunPill(status: string): AgentRunIndicator | null {
  const indicator = agentRunIndicator(status);
  return indicator && indicator.status !== "discussion" ? indicator : null;
}
