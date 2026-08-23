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
import {
  defaultLocale,
  translate,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared/locales";
import { CLOUD_TOOL_INFO, type CloudToolInfo } from "../lib/ai-tools";
import type { BillingPlanFeatures } from "../lib/billing/config";
import type { BillingFeature } from "../lib/billing/plan-features";

/**
 * Enforcement map derived from the tool catalog — gating is DECLARED
 * on each tool's `planGate` in lib/ai-tools.ts, never here.
 *
 * Every gated tool's block result is the plain reason STRING — which
 * means every gated tool's `toModelOutput` must tolerate strings. Our
 * own tools do by convention (gtdToModelOutput passes strings
 * through); externally-authored tools must be wrapped to the same
 * convention before being exposed (see lib/agent-tools/fetch-url.ts —
 * an unwrapped shape-assuming toModelOutput turns one blocked call
 * into a permanently bricked run). When gating a new tool, check its
 * toModelOutput first.
 */
export const PLAN_GATED_TOOLS: Record<string, BillingFeature> =
  Object.fromEntries(
    Object.entries<Omit<CloudToolInfo, "name">>(CLOUD_TOOL_INFO).flatMap(
      ([name, info]) => (info.planGate ? [[name, info.planGate] as const] : []),
    ),
  );

/** True when `toolName` is not plan-gated or its feature is on. */
export function isPlanGateOpen(
  toolName: string,
  features: BillingPlanFeatures | null,
): boolean {
  const feature = PLAN_GATED_TOOLS[toolName];
  if (!feature) return true;
  return features?.[feature] ?? false;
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

/**
 * The gated capability's human name comes from the EXISTING billing
 * feature labels (the pricing compare table rows) — one label per
 * feature, no gate-specific copy. Typed against BillingFeature so a
 * future feature flag without a label row is a compile error.
 */
const FEATURE_LABEL_KEY: Record<BillingFeature, TranslationKey> = {
  webAccess: "landing.compare.row.webAccess",
  codeExecution: "landing.compare.row.codeExecution",
  skills: "landing.compare.row.skills",
  mcpAccess: "landing.compare.row.mcpAccess",
  customAgents: "landing.compare.row.customAgent",
  sandbox: "landing.compare.row.sandbox",
};

/**
 * The gated capability's human name, from the shared locale
 * dictionaries. Model-facing directives use the default (English)
 * locale; user-facing copy passes the run's locale.
 */
export function planGateLabel(
  feature: BillingFeature,
  locale: Locale = defaultLocale,
): string {
  return translate(locale, FEATURE_LABEL_KEY[feature]);
}

/** The marker line the terminal feed keys on plus the shared upgrade
 * sentence — one copy for every gate-reason variant. */
export function planGateReasonHeader(feature: BillingFeature): string[] {
  const label = planGateLabel(feature);
  return [
    `${PLAN_GATE_BLOCK_MARKER} feature=${feature}`,
    `${label[0]?.toUpperCase()}${label.slice(1)} is required for this step but is not included in the user's current plan; upgrading enables it.`,
  ];
}

export function planGateBlockReason(feature: BillingFeature): string {
  const label = planGateLabel(feature);
  return [
    ...planGateReasonHeader(feature),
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
export function planGateHardStopReason(feature: BillingFeature): string {
  return [
    `${PLAN_GATE_BLOCK_MARKER} feature=${feature}`,
    "Plan-gated tools remain unavailable and you were instructed to stop. This run has been paused for the user's decision (alternative approach vs upgrade). Do not take further actions.",
  ].join("\n");
}

/**
 * The canned ask-the-user question posted when the model ignores the
 * stop directive and the host parks the run itself (hard stop).
 */
export function planGateUserQuestion(
  feature: BillingFeature,
  preferChinese: boolean,
): string {
  const locale: Locale = preferChinese ? "zh-CN" : "en";
  return translate(locale, "agent.planGate.question").replace(
    "{label}",
    planGateLabel(feature, locale),
  );
}
