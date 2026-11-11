import { getTaskReminderTriggerAt } from "./task-reminders.ts";
import { getTaskEventTrigger } from "./task-events.ts";
import {
  recurringSchedulePatch,
  taskDueDate,
  type TaskSchedule,
} from "./task-schedule.ts";
import { z } from "zod";

import type { CreateLocalTaskInput } from "./local-db/actions.ts";
import type { TranslationKey } from "./locales/schema.ts";
import { nextRecurrenceOccurrenceAfter } from "./recurrence.ts";
import {
  TaskEnergyLevel,
  TaskPriority,
  TaskTimeSchema,
  TaskTimezoneSchema,
  TaskTriggerSchema,
  type Task,
  type TaskRecurrence,
} from "./schemas/index.ts";
import {
  endOfDay,
  formatLocalDate,
  isEndOfDay,
  parseDateOrNull,
} from "./util/date.ts";

export const TASK_EXPORT_KIND = "liaoran.task" as const;
export const TASK_EXPORT_VERSION = 1 as const;
export const TASK_EXPORT_MAX_DECODED_BYTES = 1024 * 1024;
export const TASK_EXPORT_MAX_BASE64_CHARACTERS =
  Math.ceil(TASK_EXPORT_MAX_DECODED_BYTES / 3) * 4;

const INTERNAL_MARKER_PATTERN = /<!--\s*liaoran:[\s\S]*?-->/gi;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const IsoDateSchema = z.iso.date();
const IsoDateTimeSchema = z.iso.datetime({ offset: true });
const ExportedDateSchema = z.union([IsoDateSchema, IsoDateTimeSchema]);

const ExportedRecurrenceSchema = z
  .strictObject({
    rule: z.enum(["daily", "weekly", "monthly", "yearly", "interval"]),
    intervalMinutes: z.number().int().positive().optional(),
    strategy: z.enum(["strict", "fluid"]),
    until: ExportedDateSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.rule === "interval" && value.intervalMinutes === undefined) {
      context.addIssue({
        code: "custom",
        path: ["intervalMinutes"],
        message: "interval recurrence requires intervalMinutes",
      });
    }
    if (value.rule !== "interval" && value.intervalMinutes !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["intervalMinutes"],
        message: "intervalMinutes only applies to interval recurrence",
      });
    }
  });

export const TaskExportPayloadSchema = z
  .strictObject({
    kind: z.literal(TASK_EXPORT_KIND),
    version: z.literal(TASK_EXPORT_VERSION),
    owner: z.enum(["user", "liaoran"]),
    task: z.strictObject({
      title: z.string(),
      description: z.string().nullable(),
      priority: TaskPriority.nullable(),
      energyLevel: TaskEnergyLevel.nullable(),
      dueDate: ExportedDateSchema.nullable(),
      time: TaskTimeSchema.nullable().optional(),
      timezone: TaskTimezoneSchema.nullable().optional(),
      recurrence: ExportedRecurrenceSchema.nullable(),
      trigger: TaskTriggerSchema.nullable().optional(),
    }),
  })
  .superRefine((value, context) => {
    if (value.task.recurrence && !value.task.dueDate) {
      context.addIssue({
        code: "custom",
        path: ["task", "dueDate"],
        message: "recurring tasks require a due date",
      });
    }
  });

export type TaskExportPayload = z.infer<typeof TaskExportPayloadSchema>;
export type TaskExportOwner = TaskExportPayload["owner"];
export interface EncodeTaskExportOptions {
  owner?: TaskExportOwner;
}
export type TaskImportWarning = "past_one_shot" | "expired_recurrence";
export type TaskImportExportErrorCode =
  "invalid" | "unsupported_version" | "too_large" | "agent_required";

export const TASK_IMPORT_WARNING_KEYS = {
  past_one_shot: "task.automation.pastOneShot",
  expired_recurrence: "task.automation.expiredRecurrence",
} as const satisfies Record<TaskImportWarning, TranslationKey>;

export const TASK_IMPORT_ERROR_KEYS = {
  invalid: "task.automation.invalid",
  unsupported_version: "task.automation.unsupported",
  too_large: "task.automation.tooLarge",
  agent_required: "task.automation.noAgent",
} as const satisfies Record<TaskImportExportErrorCode, TranslationKey>;

export class TaskImportExportError extends Error {
  readonly code: TaskImportExportErrorCode;

  constructor(
    code: TaskImportExportErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "TaskImportExportError";
    this.code = code;
  }
}

function portableDescription(value: string | null | undefined): string | null {
  if (!value) return null;
  return (
    value
      .replace(INTERNAL_MARKER_PATTERN, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim() || null
  );
}

function portableDate(value: string | Date): string {
  if (typeof value === "string" && IsoDateSchema.safeParse(value).success) {
    return value;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TaskImportExportError("invalid", "Task has an invalid date");
  }
  return isEndOfDay(date) ? formatLocalDate(date) : date.toISOString();
}

function localEndOfDay(value: string): Date | null {
  if (!ISO_DATE_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return endOfDay(date);
}

function importedDate(value: string | null): Date | null {
  if (!value) return null;
  return localEndOfDay(value) ?? parseDateOrNull(value);
}

function importedRecurrence(
  recurrence: TaskExportPayload["task"]["recurrence"],
): TaskRecurrence | null {
  if (!recurrence) return null;
  const localUntil = recurrence.until ? localEndOfDay(recurrence.until) : null;
  return localUntil
    ? { ...recurrence, until: localUntil.toISOString() }
    : recurrence;
}

function portableRecurrence(
  recurrence: TaskRecurrence | null | undefined,
): TaskExportPayload["task"]["recurrence"] {
  if (!recurrence) return null;
  const result = ExportedRecurrenceSchema.safeParse({
    rule: recurrence.rule,
    ...(recurrence.rule === "interval"
      ? { intervalMinutes: recurrence.intervalMinutes }
      : {}),
    strategy: recurrence.strategy ?? "fluid",
    ...(recurrence.until ? { until: portableDate(recurrence.until) } : {}),
  });
  if (!result.success) {
    throw new TaskImportExportError(
      "invalid",
      "Task has an invalid repeat rule",
      { cause: result.error },
    );
  }
  return result.data;
}

function toBinaryString(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(index, index + CHUNK)));
  }
  return parts.join("");
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder === "function") {
    return new TextDecoder().decode(bytes);
  }
  const parts: string[] = [];
  for (const byte of bytes) {
    parts.push(`%${byte.toString(16).padStart(2, "0")}`);
  }
  return decodeURIComponent(parts.join(""));
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength > TASK_EXPORT_MAX_DECODED_BYTES) {
    throw new TaskImportExportError("too_large", "Task export exceeds 1 MiB");
  }
  return globalThis.btoa(toBinaryString(bytes));
}

function decodeBase64Utf8(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > TASK_EXPORT_MAX_BASE64_CHARACTERS) {
    throw new TaskImportExportError(
      "too_large",
      "Task export Base64 content is too large",
    );
  }
  const compact = trimmed.replace(/\s/g, "");
  if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new Error("Invalid Base64 content");
  }

  const padded = compact.padEnd(Math.ceil(compact.length / 4) * 4, "=");
  const binary = globalThis.atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (bytes.byteLength > TASK_EXPORT_MAX_DECODED_BYTES) {
    throw new TaskImportExportError(
      "too_large",
      "Task export decoded content exceeds 1 MiB",
    );
  }
  return decodeUtf8(bytes);
}

function validateTaskExportPayload(value: unknown): TaskExportPayload {
  if (value && typeof value === "object") {
    const candidate = value as { kind?: unknown; version?: unknown };
    if (
      candidate.kind === TASK_EXPORT_KIND &&
      candidate.version !== undefined &&
      candidate.version !== TASK_EXPORT_VERSION
    ) {
      throw new TaskImportExportError(
        "unsupported_version",
        `Unsupported task export version: ${String(candidate.version)}`,
      );
    }
  }
  const result = TaskExportPayloadSchema.safeParse(value);
  if (!result.success) {
    throw new TaskImportExportError("invalid", "Invalid task export", {
      cause: result.error,
    });
  }
  return result.data;
}

function taskExportPayload(
  task: Task,
  options: EncodeTaskExportOptions,
): TaskExportPayload {
  const dueDate = task.dueDate ? new Date(task.dueDate) : null;
  if (dueDate && !Number.isFinite(dueDate.getTime())) {
    throw new TaskImportExportError("invalid", "Task has an invalid due date");
  }
  if (!dueDate && task.recurrence) {
    throw new TaskImportExportError(
      "invalid",
      "Recurring tasks require a due date",
    );
  }

  return {
    kind: TASK_EXPORT_KIND,
    version: TASK_EXPORT_VERSION,
    owner: options.owner ?? (task.assigneeId ? "liaoran" : "user"),
    task: {
      title: task.title,
      description: portableDescription(task.description),
      priority: task.priority ?? null,
      energyLevel: task.energyLevel ?? null,
      dueDate: dueDate
        ? task.timezone
          ? dueDate.toISOString()
          : portableDate(dueDate)
        : null,
      ...(task.timezone
        ? { time: task.time ?? null, timezone: task.timezone }
        : {}),
      recurrence: portableRecurrence(task.recurrence),
      ...(task.trigger ? { trigger: task.trigger } : {}),
    },
  } satisfies TaskExportPayload;
}

export function encodeTaskExport(
  task: Task,
  options: EncodeTaskExportOptions = {},
): string {
  return encodeBase64Utf8(JSON.stringify(taskExportPayload(task, options)));
}

export function decodeTaskExport(value: string): TaskExportPayload {
  try {
    return validateTaskExportPayload(JSON.parse(decodeBase64Utf8(value)));
  } catch (error) {
    if (error instanceof TaskImportExportError) throw error;
    throw new TaskImportExportError(
      "invalid",
      "Task export is not valid Base64 content",
      { cause: error },
    );
  }
}

export function isTaskScheduleInFuture(
  dueDate: Date | string | null | undefined,
  now: Date = new Date(),
  schedule: TaskSchedule = {},
): boolean {
  if (!dueDate || !Number.isFinite(now.getTime())) return false;
  const date =
    dueDate instanceof Date ? new Date(dueDate) : importedDate(dueDate);
  return (
    date !== null &&
    Number.isFinite(date.getTime()) &&
    getTaskReminderTriggerAt(date, schedule).getTime() > now.getTime()
  );
}

export function prepareTaskImport(
  payload: TaskExportPayload,
  options: { liaoranAgentId?: string | null; now?: Date } = {},
): {
  input: CreateLocalTaskInput;
  warnings: TaskImportWarning[];

  sourceHadSchedule: boolean;
} {
  const parsed = payload;
  const now = options.now ? new Date(options.now) : new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new TaskImportExportError("invalid", "Invalid import time");
  }

  const liaoranAgentId = options.liaoranAgentId?.trim() || null;
  if (parsed.owner === "liaoran" && !liaoranAgentId) {
    throw new TaskImportExportError(
      "agent_required",
      "A Liaoran agent is required to import this task",
    );
  }

  const schedule = parsed.task;
  let dueDate = importedDate(schedule.dueDate);
  if (
    schedule.timezone &&
    schedule.dueDate &&
    ISO_DATE_PATTERN.test(schedule.dueDate)
  ) {
    dueDate = taskDueDate(
      schedule.dueDate,
      schedule.time ?? null,
      schedule.timezone,
    );
  }
  const originalDueDate = dueDate;
  let recurrence = importedRecurrence(parsed.task.recurrence);
  const warnings: TaskImportWarning[] = [];

  if (parsed.owner === "liaoran" && dueDate && recurrence) {
    const until = recurrence.until ? new Date(recurrence.until) : null;
    if (until && until.getTime() <= now.getTime()) {
      dueDate = null;
      recurrence = null;
      warnings.push("expired_recurrence");
    } else if (!isTaskScheduleInFuture(dueDate, now, schedule)) {
      const dateOnly = isEndOfDay(dueDate);
      const next = nextRecurrenceOccurrenceAfter(
        recurrence,
        schedule.timezone ? dueDate : getTaskReminderTriggerAt(dueDate),
        now,
        schedule,
      );
      dueDate =
        next && !schedule.timezone && dateOnly && recurrence.rule !== "interval"
          ? endOfDay(next)
          : next;
      if (!dueDate || (until && dueDate.getTime() > until.getTime())) {
        dueDate = null;
        recurrence = null;
        warnings.push("expired_recurrence");
      }
    }
  } else if (
    parsed.owner === "liaoran" &&
    dueDate &&
    !isTaskScheduleInFuture(dueDate, now, schedule)
  ) {
    dueDate = null;
    warnings.push("past_one_shot");
  }

  return {
    input: {
      title: parsed.task.title,
      status: parsed.owner === "liaoran" ? "next" : "inbox",
      description: portableDescription(parsed.task.description),
      priority: parsed.task.priority,
      energyLevel: parsed.task.energyLevel,
      ...(schedule.timezone && dueDate
        ? recurringSchedulePatch(
            { ...schedule, dueDate: originalDueDate, recurrence },
            dueDate,
          )
        : { dueDate, time: null, timezone: null }),
      recurrence,
      ...(schedule.trigger ? { trigger: schedule.trigger } : {}),
      assigneeId: parsed.owner === "liaoran" ? liaoranAgentId : null,
    },
    warnings,
    sourceHadSchedule:
      parsed.task.dueDate !== null ||
      !!getTaskEventTrigger(parsed.task.trigger),
  };
}

export function unresolvedImportWarnings(
  warnings: readonly TaskImportWarning[],
  sourceHadSchedule: boolean,
  dueDate: Date | null,
  recurrence: TaskRecurrence | null,
  now = new Date(),
  schedule: TaskSchedule & { trigger?: unknown } = {},
): TaskImportWarning[] {
  if (getTaskEventTrigger(schedule.trigger)) return [];
  if (!sourceHadSchedule && !dueDate && !recurrence) return [];
  if (!isTaskScheduleInFuture(dueDate, now, schedule)) {
    return [
      recurrence || warnings.includes("expired_recurrence")
        ? "expired_recurrence"
        : "past_one_shot",
    ];
  }
  return warnings.includes("expired_recurrence") && !recurrence
    ? ["expired_recurrence"]
    : [];
}
