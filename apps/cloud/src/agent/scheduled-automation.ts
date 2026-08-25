import type { BillingFeature } from "../lib/billing/plan-features";
import {
  planGateBlockReason,
  planGateHardStopReason,
  planGateReasonHeader,
} from "./plan-gated-tools";

const SCHEDULED_AUTOMATION_CONTRACT = [
  "## Scheduled Recurring Automation Contract",
  "This run is one occurrence of a recurring automation. These rules override any conflicting default instruction above:",
  "- The attached recurring task is a scheduler control task. Never update, complete, reassign, or comment on that control task; the scheduler advances its execution time and recurrence after this run settles.",
  "- Do not post routine progress, empty-result, or completion comments. Never call task_comment merely to say there were no changes, no Inbox items, no replies, or that the run is ending quietly. Do not call update_plan merely to narrate this recurring check. If nothing useful needs attention, finish silently with no user-visible message.",
  "- You may ask at most one focused clarification, only on a different relevant target task via task_comment and only when that decision is essential for useful work. End this run immediately after posting it; never wait, park the run, or enter discussion. Do not repeat an unanswered question on later runs.",
  "- If an unavailable plan feature blocks the intended work, use an ungated alternative only when it remains genuinely useful. Otherwise end this run safely and quietly. At most one concise, actionable limitation or upgrade note may be posted on the relevant target task; never post it on the control task and never wait for a reply.",
].join("\n");

/** Append the stricter lifecycle rules used by the built-in task assistant. */
export function withScheduledAutomationContract(
  baseSystem: string,
  quietScheduledAutomation: boolean,
): string {
  if (!quietScheduledAutomation) return baseSystem;
  return `${baseSystem.trimEnd()}\n\n${SCHEDULED_AUTOMATION_CONTRACT}`;
}

/** Quiet is attached to the scheduler-created user message, not forever to
 * the durable run. Later terminal/comment messages are unmarked and visible. */
export function quietScheduledAutomationForMessage(options: {
  quietRun: boolean;
  quietMessage: boolean;
}): boolean {
  return options.quietRun && options.quietMessage;
}

export interface PlanGateRunPolicy {
  reason: string;
  /** Ordinary runs park on a repeated gated call. The marked assistant
   * must settle normally so its recurrence can advance. */
  parkForUserDecision: boolean;
}

function scheduledPlanGateReason(
  feature: BillingFeature,
  repeatedCall: boolean,
): string {
  return [
    ...planGateReasonHeader(feature),
    repeatedCall
      ? "Plan-gated tools are still unavailable. Stop calling tools and end this scheduled run now."
      : "Do not retry this tool or call another plan-gated tool. Continue only with a genuinely useful ungated alternative; otherwise end this scheduled run now.",
    "Do not pause, wait, or enter discussion. Do not ask an upgrade-only question and never comment on the recurring control task.",
    "If the limitation itself is actionable for a different target task, you may leave at most one concise note there, then finish the run.",
  ].join("\n");
}

/** Resolve the tool-block response and whether the host should park the run. */
export function planGateRunPolicy(
  feature: BillingFeature,
  options: {
    alreadyWarned: boolean;
    quietScheduledAutomation: boolean;
  },
): PlanGateRunPolicy {
  if (options.quietScheduledAutomation) {
    return {
      reason: scheduledPlanGateReason(feature, options.alreadyWarned),
      parkForUserDecision: false,
    };
  }
  return options.alreadyWarned
    ? {
        reason: planGateHardStopReason(feature),
        parkForUserDecision: true,
      }
    : {
        reason: planGateBlockReason(feature),
        parkForUserDecision: false,
      };
}
