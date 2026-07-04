/**
 * Single source of truth for plan-gated agent tools.
 *
 * Policy: gated tools stay REGISTERED and visible to the model on every
 * plan; entitlement is enforced at call time via `beforeToolCall`
 * returning a block decision. The block is a tool result, not an error
 * — the run keeps going, and the reason text directs the model to
 * surface the upgrade path to the user instead of silently dropping
 * the requirement.
 *
 * Exception: MCP tools are per-user dynamic (listed from the user's
 * own MCP servers), so there is nothing meaningful to register for a
 * non-entitled user — they stay absent under the existing mcpAccess
 * gate rather than appearing here.
 *
 * The codemode sandbox bypasses beforeToolCall (tools are handed to
 * the runtime before Think wraps them), so the sandbox's tools.* set
 * must be pre-filtered with `isPlanGateOpen` — see beforeTurn.
 */
import type { BillingPlanFeatures } from "../lib/billing/config";
import type { BillingFeature } from "../lib/billing/plan-features";

export interface PlanGate {
  feature: BillingFeature;
  label: string;
  labelZh: string;
}

export const PLAN_GATED_TOOLS: Record<string, PlanGate> = {
  web_search: { feature: "webAccess", label: "web search", labelZh: "联网搜索" },
  fetch_url: { feature: "webAccess", label: "web fetch", labelZh: "网页抓取" },
  execute_code: {
    feature: "codeExecution",
    label: "agent code execution",
    labelZh: "代码执行",
  },
  activate_skill: { feature: "skills", label: "agent skills", labelZh: "技能" },
  read_skill_resource: {
    feature: "skills",
    label: "agent skills",
    labelZh: "技能",
  },
  run_skill_script: { feature: "skills", label: "agent skills", labelZh: "技能" },
};

/** True when `toolName` is not plan-gated or its feature is on. */
export function isPlanGateOpen(
  toolName: string,
  features: BillingPlanFeatures | null,
): boolean {
  const gate = PLAN_GATED_TOOLS[toolName];
  if (!gate) return true;
  return features?.[gate.feature] ?? false;
}

/**
 * Block-decision reason for a gated tool call. A stop-and-ask
 * directive: the run must NOT keep grinding against the gate or
 * improvise a workaround on its own — it parks the decision with the
 * user (the existing question-parking flow keeps the run resumable in
 * place once the user replies).
 */
/**
 * Machine-readable first line of every plan-gate block result. The
 * terminal feed keys on it to render the blocked call as an upgrade
 * card (message + billing link) instead of raw directive text.
 */
export const PLAN_GATE_BLOCK_MARKER = "[plan-upgrade-required]";

export function planGateBlockReason(gate: PlanGate): string {
  const { label } = gate;
  return [
    `${PLAN_GATE_BLOCK_MARKER} feature=${gate.feature}`,
    `${label[0]?.toUpperCase()}${label.slice(1)} is required for this step but is not included in the user's current plan; upgrading enables it.`,
    "STOP working toward this step. Do NOT retry this tool, do NOT call any other plan-gated tool, and do NOT improvise a workaround (no substitute APIs, no imitation via other tools).",
    "Your NEXT action must be asking the user ONE clear question — via task_comment when this run is attached to a task, otherwise in your reply — in the user's language, that:",
    `- names the step that needs ${label} and notes it is available on an upgraded plan;`,
    "- offers the choice: (a) you continue with a concrete alternative approach you briefly propose, or (b) they upgrade and tell you to continue, and you will pick up exactly here.",
    "Anything already completed stays done — summarize it in one line. Then end your turn and wait for the user's decision.",
    "If you call another plan-gated tool instead, the run will be stopped for you.",
  ].join("\n");
}

/**
 * Result text for the hard stop: the model ignored the stop directive
 * and called a second gated tool, so the host is parking the run
 * itself (canned question + discussion status) and cancelling the
 * turn. This text mostly serves the transcript/terminal — the model
 * usually never reads it because the turn is being aborted.
 */
export function planGateHardStopReason(gate: PlanGate): string {
  return [
    `${PLAN_GATE_BLOCK_MARKER} feature=${gate.feature}`,
    "Plan-gated tools remain unavailable and you were instructed to stop. This run has been paused for the user's decision (alternative approach vs upgrade). Do not take further actions.",
  ].join("\n");
}

/**
 * The canned ask-the-user question posted when the model ignores the
 * stop directive and the host parks the run itself (hard stop).
 */
export function planGateUserQuestion(
  gate: PlanGate,
  preferChinese: boolean,
): string {
  if (preferChinese) {
    return `这一步需要「${gate.labelZh}」能力，当前套餐未包含（升级后可用）。你想让我：(a) 改用其他方案继续 —— 直接回复告诉我你的偏好；还是 (b) 升级套餐后回复「继续」，我会从这里接着做？`;
  }
  return `This step needs ${gate.label}, which isn't included in the current plan (upgrading unlocks it). Would you like me to (a) continue with an alternative approach — just reply with your preference — or (b) upgrade and reply "continue", and I'll pick up right here?`;
}
