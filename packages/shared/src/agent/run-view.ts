import type { UIMessage } from "ai";
import {
  isBriefMessage,
  recurringBriefScheduledAt,
  userBubbleDisplayText,
} from "./brief-display.ts";
import { formatStepTimestamp } from "./timeline.ts";
import { toolOutputFailed } from "./tool-results.ts";

export type ToolStatus = "running" | "done" | "error";

export type PlanItemStatus = "pending" | "in_progress" | "done";
export interface PlanItem {
  label: string;
  status: PlanItemStatus;
}

const PLAN_STATUSES = new Set(["pending", "in_progress", "done"]);

function coercePlan(value: unknown): PlanItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: PlanItem[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as { label?: unknown; status?: unknown };
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    if (!label) continue;
    const status =
      typeof rec.status === "string" && PLAN_STATUSES.has(rec.status)
        ? (rec.status as PlanItemStatus)
        : "pending";
    items.push({ label, status });
  }
  return items.length > 0 ? items : null;
}

export type RunPart =
  | {
      kind: "recurring-trigger";
      key: string;
      scheduledAt: string;
      text: string;
    }
  | {
      kind: "message";
      key: string;
      role: "user" | "agent";

      author?: string;
      text: string;
      timestamp: string;
    }
  | {
      kind: "reasoning";
      key: string;
      text: string;
      timestamp: string;
    }
  | {
      kind: "tool";
      key: string;
      toolName: string;
      status: ToolStatus;

      args: Record<string, unknown>;

      result?: string;
      timestamp: string;
    };

export interface RunView {
  turns: RunTurn[];
  plan: PlanItem[];
}

export interface RunTurn {
  key: string;
  parts: RunPart[];
}

type CodeStep = Extract<RunPart, { kind: "tool" }> & {
  toolName: "execute_code";
  status: "done";
};

export interface RunCodeGroup {
  kind: "code-group";
  key: string;
  parts: CodeStep[];
}

function isCompletedCode(part: RunPart): part is CodeStep {
  return (
    part.kind === "tool" &&
    part.toolName === "execute_code" &&
    part.status === "done"
  );
}

export function groupCodeSteps(parts: RunPart[]): (RunPart | RunCodeGroup)[] {
  const rows: (RunPart | RunCodeGroup)[] = [];
  for (const part of parts) {
    const previous = rows.at(-1);
    if (!isCompletedCode(part)) {
      rows.push(part);
    } else if (previous?.kind === "code-group") {
      previous.parts.push(part);
    } else if (previous && isCompletedCode(previous)) {
      rows[rows.length - 1] = {
        kind: "code-group",
        key: previous.key,
        parts: [previous, part],
      };
    } else {
      rows.push(part);
    }
  }
  return rows;
}

export interface BuildRunViewOpts {
  agentName: string;

  taskId: string | null;

  initialPlan?: PlanItem[];
}

export interface RunHistoryContext {
  plan: PlanItem[];
}

export type StampFn = (key: string) => string;

interface RawPart {
  type: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  text?: string;
  toolName?: string;
}

function partToolName(part: RawPart): string | null {
  if (part.type === "dynamic-tool") {
    return typeof part.toolName === "string" ? part.toolName : "(unknown)";
  }
  if (part.type.startsWith("tool-")) return part.type.slice("tool-".length);
  return null;
}

function asArgs(input: unknown): Record<string, unknown> {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return { value: input };
}

function asResultText(output: unknown): string {
  if (typeof output === "string") return output;
  if (output == null) return "";
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

function messageCreatedAt(message: UIMessage): string | null {
  const meta = message.metadata;
  if (meta && typeof meta === "object" && "createdAt" in meta) {
    const ts = (meta as { createdAt?: unknown }).createdAt;
    if (typeof ts === "string") return ts;
  }
  return null;
}

export function runHistoryContext(
  messages: readonly UIMessage[],
  initial: RunHistoryContext = { plan: [] },
): RunHistoryContext {
  let { plan } = initial;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts as RawPart[]) {
      if (partToolName(part) === "update_plan") {
        plan = coercePlan(asArgs(part.input).plan) ?? plan;
      }
    }
  }
  return { plan };
}

export function buildRunView(
  messages: UIMessage[],
  stamp: StampFn,
  opts: BuildRunViewOpts,
): RunView {
  const turns: RunTurn[] = [];
  let turn: RunTurn | undefined;
  let plan: PlanItem[] = opts.initialPlan ?? [];

  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.role === "user" || !turn) {
      turn = { key: `turn:${message.id}`, parts: [] };
      turns.push(turn);
    }
    const parts = turn.parts;
    const messageTs = messageCreatedAt(message);

    if (message.role === "user") {
      const text = (message.parts as RawPart[])
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("\n")
        .trim();
      const brief = isBriefMessage(message.metadata);
      const scheduledAt = brief ? recurringBriefScheduledAt(text) : null;
      if (scheduledAt) {
        parts.push({
          kind: "recurring-trigger",
          key: `trigger:${message.id}`,
          scheduledAt,
          text,
        });
        continue;
      }
      const display = text && userBubbleDisplayText(text, brief);
      if (!display) continue;
      parts.push({
        kind: "message",
        key: `user:${message.id}`,
        role: "user",

        text: display,
        timestamp: messageTs ?? stamp(`user:${message.id}`),
      });
      continue;
    }

    let partIndex = 0;
    for (const rawPart of message.parts as RawPart[]) {
      const baseKey = `${message.id}:${partIndex}`;
      partIndex += 1;

      if (rawPart.type === "reasoning") {
        const text = (rawPart.text ?? "").trim();
        if (!text) continue;
        parts.push({
          kind: "reasoning",
          key: `reason:${baseKey}`,
          text,
          timestamp: messageTs ?? stamp(`${baseKey}:reason`),
        });
        continue;
      }

      if (rawPart.type === "text") {
        const text = rawPart.text ?? "";
        if (!text.trim()) continue;
        parts.push({
          kind: "message",
          key: `text:${baseKey}`,
          role: "agent",
          author: opts.agentName,
          text,
          timestamp: messageTs ?? stamp(`${baseKey}:text`),
        });
        continue;
      }

      const toolName = partToolName(rawPart);
      if (!toolName) continue;

      const args = asArgs(rawPart.input);

      if (toolName === "task_comment") {
        const text = typeof args.text === "string" ? args.text.trim() : "";
        const targetTaskId =
          typeof args.taskId === "string" ? args.taskId : null;
        if (text && (!targetTaskId || targetTaskId === opts.taskId)) {
          parts.push({
            kind: "message",
            key: `bubble:${baseKey}`,
            role: "agent",
            author: opts.agentName,
            text,
            timestamp: messageTs ?? stamp(`${baseKey}:call`),
          });
        }
        continue;
      }

      if (toolName === "update_plan") {
        const next = coercePlan(args.plan);
        if (next) plan = next;
        continue;
      }

      const hasError =
        rawPart.state === "output-error" ||
        (typeof rawPart.errorText === "string" && rawPart.errorText.length > 0);
      const hasOutput =
        rawPart.state === "output-available" || rawPart.output !== undefined;

      const status: ToolStatus =
        hasError || toolOutputFailed(toolName, rawPart.output)
          ? "error"
          : hasOutput
            ? "done"
            : "running";

      const result =
        hasError || hasOutput
          ? hasError
            ? `ERROR: ${rawPart.errorText ?? "tool errored"}`
            : asResultText(rawPart.output)
          : undefined;

      parts.push({
        kind: "tool",
        key: `tool:${baseKey}`,
        toolName,
        status,
        args,
        result,
        timestamp: messageTs ?? stamp(`${baseKey}:call`),
      });
    }
  }

  return { turns, plan };
}

const RUN_KIND_LABELS: Record<string, string> = {
  task: "Task run",
  chat: "Chat",
};

export interface RunHeaderInput {
  kind?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  projectName?: string | null;
}

function formatDuration(ms: number): string {
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins < 60) return rem ? `${mins}m ${rem}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function runHeaderSegments(input: RunHeaderInput): string[] {
  const segments: string[] = [];
  if (input.kind) segments.push(RUN_KIND_LABELS[input.kind] ?? input.kind);
  const start =
    formatStepTimestamp(input.startedAt) ||
    formatStepTimestamp(input.createdAt);
  if (start) segments.push(`started ${start}`);
  if (input.startedAt && input.completedAt) {
    const ms =
      new Date(input.completedAt).getTime() -
      new Date(input.startedAt).getTime();
    if (ms >= 0) segments.push(formatDuration(ms));
  }
  if (input.projectName) segments.push(input.projectName);
  return segments;
}
