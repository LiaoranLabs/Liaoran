import type { UIMessage } from "ai";
import { isBriefMessage, userBubbleDisplayText } from "./brief-display.ts";
import { formatLocalTime } from "../util/date.ts";
import { formatCommand } from "./tool-format.ts";
import type { AgentStepLog, WorkspaceBinding } from "./timeline.ts";

export type { WorkspaceBinding } from "./timeline.ts";

export type ToolStatus = "pending" | "running" | "done" | "error";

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

      label: string;

      activeForm: string;
      args: Record<string, unknown>;

      result?: string;
      workspaceBinding: WorkspaceBinding;
      timestamp: string;
    }
  | {
      kind: "error";
      key: string;
      text: string;
      timestamp: string;
    };

export interface RunView {
  parts: RunPart[];

  plan: PlanItem[];
}

export interface BuildRunViewOpts {
  agentName: string;

  taskId: string | null;

  initialWorkspaceBinding: WorkspaceBinding;
  initialPlan?: PlanItem[];
}

export interface RunHistoryContext {
  plan: PlanItem[];
  workspaceBinding?: WorkspaceBinding;
}

export type StampFn = (key: string) => string;

interface RawPart {
  type: string;
  toolCallId?: string;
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

function parseSetWorkspaceResult(resultText: string): WorkspaceBinding | null {
  if (!resultText || resultText.startsWith("ERROR:")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(resultText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as { ok?: unknown; bound?: unknown };
  if (obj.ok !== true) return null;
  if (obj.bound === null) return { projectId: null, projectName: null };
  if (obj.bound && typeof obj.bound === "object") {
    const bound = obj.bound as { id?: unknown; name?: unknown };
    if (typeof bound.id === "string") {
      return {
        projectId: bound.id,
        projectName: typeof bound.name === "string" ? bound.name : null,
      };
    }
  }
  return null;
}

export function runHistoryContext(
  messages: readonly UIMessage[],
  initial: RunHistoryContext = { plan: [] },
): RunHistoryContext {
  let { plan, workspaceBinding } = initial;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts as RawPart[]) {
      const name = partToolName(part);
      if (name === "update_plan") {
        plan = coercePlan(asArgs(part.input).plan) ?? plan;
      } else if (name === "set_workspace") {
        workspaceBinding =
          parseSetWorkspaceResult(asResultText(part.output)) ?? workspaceBinding;
      }
    }
  }
  return { plan, ...(workspaceBinding ? { workspaceBinding } : {}) };
}

const ACTIVE_VERB: Record<string, string> = {
  Update: "Updating",
  Create: "Creating",
  View: "Viewing",
  Comment: "Commenting",
  Assign: "Assigning",
  List: "Listing",
  Delegate: "Delegating",
  read: "Reading",
  write: "Writing",
  edit: "Editing",
  ls: "Listing",
  glob: "Searching",
  grep: "Searching",
  rm: "Deleting",
};

function toActiveForm(label: string): string {
  const match = label.match(/^([A-Za-z]+)(.*)$/);
  if (match) {
    const verb = ACTIVE_VERB[match[1]];
    if (verb) return `${verb}${match[2]}…`;
  }
  return label.endsWith("…") ? label : `${label}…`;
}

function toolLabel(toolName: string, args: Record<string, unknown>): string {
  return formatCommand({
    step: 0,
    type: "tool_call",
    toolName,
    args,
    timestamp: "",
  } as AgentStepLog);
}

export function buildRunView(
  messages: UIMessage[],
  stamp: StampFn,
  opts: BuildRunViewOpts,
): RunView {
  const parts: RunPart[] = [];
  let plan: PlanItem[] = opts.initialPlan ?? [];
  let currentBinding: WorkspaceBinding = opts.initialWorkspaceBinding;

  for (const message of messages) {
    const messageTs = messageCreatedAt(message);

    if (message.role === "user") {
      const text = (message.parts as RawPart[])
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("\n")
        .trim();
      const display =
        text && userBubbleDisplayText(text, isBriefMessage(message.metadata));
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

    if (message.role !== "assistant") continue;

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

      const status: ToolStatus = hasError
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

      const label = toolLabel(toolName, args);

      parts.push({
        kind: "tool",
        key: `tool:${baseKey}`,
        toolName,
        status,
        label,
        activeForm: toActiveForm(label),
        args,
        result,
        workspaceBinding: currentBinding,
        timestamp: messageTs ?? stamp(`${baseKey}:call`),
      });

      if (toolName === "set_workspace" && result) {
        const next = parseSetWorkspaceResult(result);
        if (next) currentBinding = next;
      }
    }
  }

  return { parts, plan };
}

export function formatRunTimestamp(timestamp: string): string {
  return formatLocalTime(new Date(timestamp), { seconds: true });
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
  const start = input.startedAt ?? input.createdAt ?? null;
  if (start) segments.push(`started ${formatRunTimestamp(start)}`);
  if (input.startedAt && input.completedAt) {
    const ms =
      new Date(input.completedAt).getTime() -
      new Date(input.startedAt).getTime();
    if (ms >= 0) segments.push(formatDuration(ms));
  }
  if (input.projectName) segments.push(input.projectName);
  return segments;
}
