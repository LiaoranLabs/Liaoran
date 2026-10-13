import {
  formatInstantInTimezone,
  formatRecurrenceLabel,
  type TaskRecurrence,
  type TaskSchedule,
  type TaskSnapshot,
  type TaskSnapshotBucket,
} from "@liaoran/shared";
import { translate } from "@liaoran/shared/locales";
import type { ModelMessage } from "ai";
import type { BillingPlanFeatures } from "../lib/billing/config";
import { describeTaskSchedule } from "../lib/agent-tools/task-schedule-input";
import { BILLING_FEATURES, planGateLabel } from "./plan-gated-tools";

const PROJECT_LIMIT = 20;
const LABEL_LIMIT = 30;
const TITLE_LIMIT = 40;

function nameList(names: string[], limit: number): string {
  const shown = names.slice(0, limit).join(", ");
  return names.length > limit
    ? `${shown} (+${names.length - limit} more)`
    : shown;
}

export function currentTimeLine(now: Date, timezone: string): string {
  return `[Current time: ${formatInstantInTimezone(now, timezone)}]`;
}

function quoteTitle(title: string): string {
  const chars = Array.from(title.trim());
  return JSON.stringify(
    chars.length > TITLE_LIMIT
      ? `${chars.slice(0, TITLE_LIMIT - 1).join("")}…`
      : chars.join(""),
  );
}

function bucketText(label: string, bucket: TaskSnapshotBucket): string {
  const items = bucket.items.map(
    (item) => `${item.id} ${quoteTitle(item.title)}`,
  );
  if (bucket.count > items.length)
    items.push(`+${bucket.count - items.length} more`);
  return `${bucket.count} ${label} (${items.join(", ")})`;
}

export function todaySnapshotLine(snapshot: TaskSnapshot): string {
  const parts = [
    snapshot.overdue.count > 0 && bucketText("overdue", snapshot.overdue),
    snapshot.dueToday.count > 0 && bucketText("due today", snapshot.dueToday),
    snapshot.focused > 0 && `${snapshot.focused} focused`,
    snapshot.inbox > 0 && `${snapshot.inbox} in Inbox`,
  ].filter(Boolean);
  return `[Today: ${parts.length > 0 ? parts.join(", ") : "nothing overdue or due today, Inbox empty"}]`;
}

function assigneeText(assigneeId: string | null | undefined, agentId: string) {
  if (!assigneeId) return "unassigned";
  return assigneeId === agentId ? "assigned to you" : "assigned to the user";
}

export function currentTaskLine(
  task: TaskSchedule & {
    id: string;
    title: string;
    status: string;
    assigneeId?: string | null;
    recurrence?: Pick<TaskRecurrence, "rule" | "intervalMinutes"> | null;
  },
  { projectName, agentId }: { projectName?: string | null; agentId: string },
): string {
  const due = describeTaskSchedule(task);
  const parts = [
    `${task.id} ${quoteTitle(task.title)}`,
    task.status,
    due ? `due ${due}` : "no due date",
    projectName && `project ${projectName}`,
    assigneeText(task.assigneeId, agentId),
    task.recurrence &&
      `repeats ${formatRecurrenceLabel(task.recurrence, (key) => translate("en", key)).toLowerCase()}`,
  ].filter(Boolean);
  return `[Current task: ${parts.join(" · ")}]`;
}

export function withTurnContext(
  messages: ModelMessage[],
  lines: string[],
): ModelMessage[] {
  const text = lines.join("\n");
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const content =
      typeof message.content === "string"
        ? `${text}\n${message.content}`
        : [{ type: "text" as const, text }, ...message.content];
    const stamped = [...messages];
    stamped[index] = { ...message, content };
    return stamped;
  }
  return messages;
}

export function buildRuntimeContext(input: {
  timezone: string;
  planFeatures?: BillingPlanFeatures | null;
  projects?: string[];
  labels?: string[];
  contexts?: string[];
}): string {
  const lines = [
    "## Runtime Context",
    `- User time zone: ${input.timezone}. The latest user message starts with a [Current time] line, and may add a [Today] snapshot of overdue, due-today, focused and Inbox tasks and a [Current task] summary. Pass relative dates such as "tomorrow 3pm" to dueDate as written; the tool resolves them against the exact current time in this zone.`,
  ];
  const features = input.planFeatures;
  if (features) {
    const unavailable = BILLING_FEATURES.filter(
      (feature) => !features[feature],
    ).map((feature) => planGateLabel(feature));
    if (unavailable.length > 0)
      lines.push(
        `- Not included in the user's plan: ${unavailable.join(", ")}. Don't plan work that depends on them.`,
      );
  }
  if (input.projects?.length)
    lines.push(`- Projects: ${nameList(input.projects, PROJECT_LIMIT)}.`);
  if (input.labels?.length)
    lines.push(`- Labels: ${nameList(input.labels, LABEL_LIMIT)}.`);
  if (input.contexts?.length)
    lines.push(
      `- Contexts: ${nameList(input.contexts, LABEL_LIMIT)}. Prefer these over inventing new ones.`,
    );
  return lines.join("\n");
}
