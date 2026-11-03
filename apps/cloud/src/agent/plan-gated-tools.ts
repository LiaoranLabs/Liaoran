import {
  defaultLocale,
  translate,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared/locales";
import { PLAN_GATE_BLOCK_MARKER } from "@liaoran/shared/agent/tool-results";
import { CLOUD_TOOL_INFO, type CloudToolInfo } from "../lib/ai-tools";
import type { BillingPlanFeatures } from "../lib/billing/config";
import type { BillingFeature } from "../lib/billing/plan-features";

export const PLAN_GATED_TOOLS: Record<string, BillingFeature> =
  Object.fromEntries(
    Object.entries<Omit<CloudToolInfo, "name">>(CLOUD_TOOL_INFO).flatMap(
      ([name, info]) => (info.planGate ? [[name, info.planGate] as const] : []),
    ),
  );

export function isPlanGateOpen(
  toolName: string,
  features: BillingPlanFeatures | null,
): boolean {
  const feature = PLAN_GATED_TOOLS[toolName];
  if (!feature) return true;
  return features?.[feature] ?? false;
}

const FEATURE_LABEL_KEY: Record<BillingFeature, TranslationKey> = {
  webAccess: "landing.compare.row.webAccess",
  codeExecution: "landing.compare.row.codeExecution",
  skills: "landing.compare.row.skills",
  mcpAccess: "landing.compare.row.mcpAccess",
  customAgents: "landing.compare.row.customAgent",
  sandbox: "landing.compare.row.sandbox",
};

export const BILLING_FEATURES = Object.keys(
  FEATURE_LABEL_KEY,
) as BillingFeature[];

export function planGateLabel(
  feature: BillingFeature,
  locale: Locale = defaultLocale,
): string {
  return translate(locale, FEATURE_LABEL_KEY[feature]);
}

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

export function planGateHardStopReason(feature: BillingFeature): string {
  return [
    `${PLAN_GATE_BLOCK_MARKER} feature=${feature}`,
    "Plan-gated tools remain unavailable and you were instructed to stop. This run has been paused for the user's decision (alternative approach vs upgrade). Do not take further actions.",
  ].join("\n");
}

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
