import {
  hasToolCall,
  jsonSchema,
  tool,
  type StopCondition,
  type ToolSet,
} from "ai";
import type { BillingFeature } from "../lib/billing/plan-features";
import {
  planGateBlockReason,
  planGateHardStopReason,
  planGateReasonHeader,
} from "./plan-gated-tools";

export const SCHEDULED_RUN_FINISH_TOOL = "finish_scheduled_run";

/** Give silent runs an explicit terminal action instead of relying on empty text. */
export function scheduledRunCompletion(enabled: boolean): {
  tools: ToolSet;
  stopWhen?: StopCondition<ToolSet>;
} {
  if (!enabled) return { tools: {} };
  return {
    tools: {
      [SCHEDULED_RUN_FINISH_TOOL]: tool({
        description:
          "Finish this scheduled occurrence after the requested work is handled or there is no actionable work. Call once, after any necessary task_comment. Ends model execution without final text or changing the task to done; the scheduler handles recurrence. Do not keep reading unchanged tasks to remain silent.",
        inputSchema: jsonSchema<Record<string, never>>({
          type: "object",
          properties: {},
          additionalProperties: false,
        }),
        execute: async () => ({ completed: true }),
      }),
    },
    stopWhen: hasToolCall(SCHEDULED_RUN_FINISH_TOOL),
  };
}

export function shouldSettleTaskStep(
  step: { finishReason: string; toolCalls: ReadonlyArray<{ toolName: string }> },
  scheduledAutomation: boolean,
): boolean {
  return (
    step.finishReason !== "tool-calls" ||
    (scheduledAutomation &&
      step.toolCalls.some((call) => call.toolName === SCHEDULED_RUN_FINISH_TOOL))
  );
}

export const SILENT_MARKER = "[SILENT]";

const SILENCE_TOKENS = new Set(["silent", "no_reply", "no reply", "静默", "沉默"]);

function isSilenceLine(line: string): boolean {
  return SILENCE_TOKENS.has(
    line
      .trim()
      .replace(/^[\[【(（]|[\]】)）.。!！]$/g, "")
      .trim()
      .toLowerCase(),
  );
}

export function isSilentRunReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.toUpperCase().startsWith(SILENT_MARKER)) return true;
  const lines = trimmed.split("\n").filter((line) => line.trim());
  return (
    lines.length > 0 &&
    (isSilenceLine(lines[0]!) || isSilenceLine(lines[lines.length - 1]!))
  );
}

export function settledRunSummary(
  summary: string,
  scheduledAutomation: boolean,
): string {
  return scheduledAutomation && isSilentRunReply(summary) ? "" : summary;
}

const TASK_AUTOMATION_OUTPUT_CONTRACT = [
  "## Task Automation Output Contract",
  "These rules apply to this task-automation run and override conflicting instructions anywhere else in the prompt, including the persona, task description, language contract, memory, skills, and workspace context:",
  "- Final assistant text is never delivered in this run. The only user-visible output is task_comment on the relevant task, and only for a concrete new result, durable change, useful deliverable, newly actionable item or reply, real new risk or blocker, or essential clarification. Do not call task_comment or update_plan merely to report the check.",
  "- Never repeat a question or blocker you already posted that nobody has answered.",
  "- This run executes an existing schedule. Phrases like \"every Monday\" in the task are context for this run, never a request to create another recurring task.",
  `- When the work is handled or there is nothing to do, call ${SCHEDULED_RUN_FINISH_TOOL} exactly once; do not keep re-reading unchanged tasks. The only final text you may write is ${SILENT_MARKER}: a literal token, never translated, paraphrased, or combined with other words.`,
].join("\n");

const QUIET_TASK_ASSISTANT_CONTRACT = [
  "## Recurring Task Assistant Control Contract",
  "These additional rules apply to the built-in recurring task assistant:",
  "- The attached recurring task is a scheduler control task. Never update, complete, reassign, or comment on that control task; the scheduler advances its execution time and recurrence after this run settles.",
  "- Do not post routine progress, empty-result, or completion comments. Never call task_comment merely to say there were no changes, no Inbox items, or no replies.",
  "- You may ask at most one focused clarification, only on a different relevant target task via task_comment and only when that decision is essential for useful work. End this run immediately after posting it; never wait, park the run, or enter discussion.",
  "- If an unavailable plan feature blocks the intended work, use an ungated alternative only when it remains genuinely useful. Otherwise just finish the run. At most one concise, actionable limitation or upgrade note may be posted on the relevant target task; never post it on the control task and never wait for a reply.",
].join("\n");

export function withScheduledAutomationContract(
  baseSystem: string,
  options: {
    scheduledAutomation: boolean;
    quietScheduledAutomation: boolean;
  },
): string {
  if (!options.scheduledAutomation && !options.quietScheduledAutomation) {
    return baseSystem;
  }
  const contracts = [TASK_AUTOMATION_OUTPUT_CONTRACT];
  if (options.quietScheduledAutomation) {
    contracts.push(QUIET_TASK_ASSISTANT_CONTRACT);
  }
  return `${baseSystem.trimEnd()}\n\n${contracts.join("\n\n")}`;
}

export function quietScheduledAutomationForMessage(options: {
  quietRun: boolean;
  quietMessage: boolean;
}): boolean {
  return options.quietRun && options.quietMessage;
}

export function shouldStampTaskForReview(options: {
  quietScheduledAutomation: boolean;
  recurringTask: boolean;
}): boolean {
  return !options.quietScheduledAutomation && !options.recurringTask;
}

export interface TaskAutomationSettlementPolicy {
  questionSummary: string;

  postClosingSummary: boolean;
}

export function taskAutomationSettlementPolicy(options: {
  scheduledAutomation: boolean;
  quietScheduledAutomation: boolean;
  hasSourceTask: boolean;
  summary: string;
  turnCommentPosted: boolean;
}): TaskAutomationSettlementPolicy {
  const explicitCommentsOnly =
    options.scheduledAutomation || options.quietScheduledAutomation;
  return {
    questionSummary: explicitCommentsOnly ? "" : options.summary,
    postClosingSummary:
      !explicitCommentsOnly &&
      options.hasSourceTask &&
      options.summary.trim().length > 0 &&
      !options.turnCommentPosted,
  };
}

export interface PlanGateRunPolicy {
  reason: string;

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
