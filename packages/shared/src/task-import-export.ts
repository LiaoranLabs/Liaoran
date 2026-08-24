import { z } from "zod";

import type { CreateLocalTaskInput } from "./local-db/actions.ts";
import type { TranslationKey } from "./locales/schema.ts";
import { nextRecurrenceOccurrenceAfter } from "./recurrence.ts";
import {
  TaskEnergyLevel,
  TaskPriority,
  type Task,
  type TaskRecurrence,
} from "./schemas/index.ts";
import {
  endOfDay,
  formatLocalDate,
  isEndOfDay,
  parseDateOrNull,
  startOfDay,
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
    intervalMinutes: z
      .number()
      .int()
      .positive()
      .optional(),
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
      recurrence: ExportedRecurrenceSchema.nullable(),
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
  /** Override the binary ownership inferred from `task.assigneeId`. */
  owner?: TaskExportOwner;
}
export type TaskImportWarning = "past_one_shot" | "expired_recurrence";
export type TaskImportExportErrorCode =
  | "invalid"
  | "unsupported_version"
  | "too_large"
  | "agent_required";

/** User-facing message key per import warning — one copy for every
 * platform's import UI. */
export const TASK_IMPORT_WARNING_KEYS = {
  past_one_shot: "task.automation.pastOneShot",
  expired_recurrence: "task.automation.expiredRecurrence",
} as const satisfies Record<TaskImportWarning, TranslationKey>;

/** User-facing message key per import/export error code. Exhaustive by
 * type: adding a code without a key fails to compile. */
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
  const localUntil = recurrence.until
    ? localEndOfDay(recurrence.until)
    : null;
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

/** Bytes → binary string for btoa, chunked so a 1 MiB export doesn't
 * build the string one character at a time. */
function toBinaryString(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += CHUNK) {
    parts.push(
      String.fromCharCode(...bytes.subarray(index, index + CHUNK)),
    );
  }
  return parts.join("");
}

function decodeUtf8(bytes: Uint8Array): string {
  // Hermes ships TextEncoder but (unlike every other supported runtime)
  // may lack TextDecoder — fall back to percent-decoding there.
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
    throw new TaskImportExportError(
      "too_large",
      "Task export exceeds 1 MiB",
    );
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
  // Tolerate unpadded input; atob itself rejects any other bad padding.
  const padded = compact.padEnd(Math.ceil(compact.length / 4) * 4, "=");
  const binary = globalThis.atob(padded);
  const bytes = Uint8Array.from(binary, (character) =>
    character.charCodeAt(0),
  );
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
    throw new TaskImportExportError(
      "invalid",
      "Task has an invalid due date",
    );
  }
  if (!dueDate && task.recurrence) {
    // Mirrors TaskExportPayloadSchema's superRefine so an export can
    // never produce a payload its own import would reject.
    throw new TaskImportExportError(
      "invalid",
      "Recurring tasks require a due date",
    );
  }
  // Field-by-field construction plus portableRecurrence's schema check
  // already guarantee the shape; `satisfies` keeps it compile-checked
  // without re-parsing up to 1 MiB of description on every export.
  return {
    kind: TASK_EXPORT_KIND,
    version: TASK_EXPORT_VERSION,
    owner: options.owner ?? (task.assigneeId ? "liaoran" : "user"),
    task: {
      title: task.title,
      description: portableDescription(task.description),
      priority: task.priority ?? null,
      energyLevel: task.energyLevel ?? null,
      dueDate: dueDate ? portableDate(dueDate) : null,
      recurrence: portableRecurrence(task.recurrence),
    },
  } satisfies TaskExportPayload;
}

/** Encode the portable fields of a task as copyable Base64 text. */
export function encodeTaskExport(
  task: Task,
  options: EncodeTaskExportOptions = {},
): string {
  return encodeBase64Utf8(JSON.stringify(taskExportPayload(task, options)));
}

/** Decode Base64 text produced by {@link encodeTaskExport}. */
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

function scheduledInstant(date: Date): Date {
  return isEndOfDay(date) ? startOfDay(date) : date;
}

export function isTaskScheduleInFuture(
  dueDate: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!dueDate || !Number.isFinite(now.getTime())) return false;
  const date =
    dueDate instanceof Date ? new Date(dueDate) : importedDate(dueDate);
  return (
    date !== null &&
    Number.isFinite(date.getTime()) &&
    scheduledInstant(date).getTime() > now.getTime()
  );
}

export function prepareTaskImport(
  payload: TaskExportPayload,
  options: { liaoranAgentId?: string | null; now?: Date } = {},
): {
  input: CreateLocalTaskInput;
  warnings: TaskImportWarning[];
  /** Whether the exported task carried any schedule — callers need this
   * to re-check warnings after the user edits the draft, without
   * reaching back into the raw payload. */
  sourceHadSchedule: boolean;
} {
  // Trusts its typed input: the only producer is decodeTaskExport,
  // which just ran the full schema validation.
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

  let dueDate = importedDate(parsed.task.dueDate);
  let recurrence = importedRecurrence(parsed.task.recurrence);
  const warnings: TaskImportWarning[] = [];

  if (parsed.owner === "liaoran" && dueDate && recurrence) {
    const until = recurrence.until ? new Date(recurrence.until) : null;
    if (until && until.getTime() <= now.getTime()) {
      dueDate = null;
      recurrence = null;
      warnings.push("expired_recurrence");
    } else if (!isTaskScheduleInFuture(dueDate, now)) {
      const dateOnly = isEndOfDay(dueDate);
      const next = nextRecurrenceOccurrenceAfter(
        recurrence,
        scheduledInstant(dueDate),
        now,
      );
      dueDate =
        next && dateOnly && recurrence.rule !== "interval"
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
    !isTaskScheduleInFuture(dueDate, now)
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
      dueDate,
      recurrence,
      assigneeId: parsed.owner === "liaoran" ? liaoranAgentId : null,
    },
    warnings,
    sourceHadSchedule: parsed.task.dueDate !== null,
  };
}

/**
 * Warnings still blocking an automated import after the user may have
 * edited the drafted schedule: an automated task whose source had (or
 * whose import produced) a schedule must end up scheduled in the
 * future. Shared by every platform's import UI — render-time gating
 * and the submit-time re-check both call this.
 */
export function unresolvedImportWarnings(
  warnings: readonly TaskImportWarning[],
  sourceHadSchedule: boolean,
  dueDate: Date | null,
  recurrence: TaskRecurrence | null,
  now = new Date(),
): TaskImportWarning[] {
  if (!sourceHadSchedule && !dueDate && !recurrence) return [];
  if (!isTaskScheduleInFuture(dueDate, now)) {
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
