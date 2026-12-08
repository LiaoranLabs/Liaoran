import { isValidTimezone } from "../util/timezone.ts";
import { z } from "zod";

export const ProjectStatus = z.enum([
  "active",
  "someday",
  "waiting",
  "archived",

  "delete",
]);

export const TaskStatus = z.enum([
  "inbox",
  "next",
  "waiting",
  "in_progress",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const OPEN_TASK_STATUSES: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
];

export const TERMINAL_TASK_STATUSES: TaskStatus[] = ["done", "archived"];

export function isOpenStatus(status: TaskStatus): boolean {
  return !TERMINAL_TASK_STATUSES.includes(status);
}

export function isTerminalStatus(status: TaskStatus): boolean {
  return TERMINAL_TASK_STATUSES.includes(status);
}

export const TaskPriority = z.enum(["low", "medium", "high", "urgent"]);
export type TaskPriority = z.infer<typeof TaskPriority>;
export const TaskEnergyLevel = z.enum(["low", "medium", "high"]);

export const ChecklistItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  isCompleted: z.boolean(),
});

export const TaskAttachmentSchema = z.object({
  id: z.string(),
  kind: z.enum(["file", "link"]),
  title: z.string(),
  uri: z.string(),
  mimeType: z.string().optional(),
  size: z.number().optional(),

  projectId: z.string().optional(),
  path: z.string().optional(),

  source: z.enum(["agent_write", "manual_upload"]).optional(),
  agentId: z.string().optional(),
  agentTaskId: z.string().optional(),

  agentName: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const TaskTriggerSchema = z
  .object({
    event: z.enum(["task.created", "task.updated"]),
    enabled: z.boolean().optional(),
  })
  .loose();
export type TaskTrigger = z.infer<typeof TaskTriggerSchema>;

export const TaskRecurrenceSchema = z.object({
  rule: z.enum(["daily", "weekly", "monthly", "yearly", "interval"]),

  intervalMinutes: z.number().int().positive().optional(),
  strategy: z.enum(["strict", "fluid"]).default("fluid"),
  byDay: z.array(z.string()).optional(),
  count: z.number().optional(),
  until: z.string().optional(),
});
export type TaskRecurrence = z.infer<typeof TaskRecurrenceSchema>;

export const SectionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
  isCollapsed: z.boolean().nullable().optional(),

  archivedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Section = z.infer<typeof SectionSchema>;

export const LabelKindSchema = z.enum(["label", "context"]);
export type LabelKind = z.infer<typeof LabelKindSchema>;

export const LabelSchema = z.object({
  kind: LabelKindSchema.default("label"),
  name: z.string().min(1).max(120),
  color: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Label = z.infer<typeof LabelSchema>;

export const TaskTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const TaskTimezoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine(isValidTimezone, "Invalid time zone");

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: TaskStatus,

  kind: z.string().default("user"),
  description: z.string().nullable().optional(),
  priority: TaskPriority.nullable().optional(),
  energyLevel: TaskEnergyLevel.nullable().optional(),
  isFocusedToday: z.boolean().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  time: TaskTimeSchema.nullable().optional(),
  timezone: TaskTimezoneSchema.nullable().optional(),
  alarmEnabled: z.boolean().nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  reviewAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  archivedAt: z.coerce.date().nullable().optional(),
  recurrence: TaskRecurrenceSchema.nullable().optional(),
  trigger: TaskTriggerSchema.nullable().optional(),
  attachments: z.array(TaskAttachmentSchema).nullable().optional(),
  checklist: z.array(ChecklistItemSchema).nullable().optional(),
  projectId: z.string().nullable().optional(),
  sectionId: z.string().nullable().optional(),
  parentTaskId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  agentLastRunId: z.string().nullable().optional(),
  agentLastTouchedAt: z.coerce.date().nullable().optional(),
  agentReviewedAt: z.coerce.date().nullable().optional(),
  blockerReason: z.string().nullable().optional(),
  blockedBy: z.array(z.string()).nullable().optional(),
  blocks: z.array(z.string()).nullable().optional(),
  orderNums: z.record(z.string(), z.number()).nullable().optional(),
  deletedAt: z.coerce.date().nullable().optional(),
  purgedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  labels: z.array(LabelSchema).optional(),
});
export type Task = z.infer<typeof TaskSchema>;

export const BuiltInTaskFilterKey = z.enum([
  "high-priority",
  "in-progress",
  "blocked",
  "no-date",
  "to-review",
]);
export type BuiltInTaskFilterKey = z.infer<typeof BuiltInTaskFilterKey>;

export const TaskQuerySort = z.enum([
  "created-desc",
  "due-desc",
  "updated-desc",
]);

export const TaskOwnerFilter = z.union([
  z.enum(["all", "mine", "liaoran", "unassigned"]),
  z.custom<`member:${string}`>(
    (value) =>
      typeof value === "string" &&
      value.startsWith("member:") &&
      value.length > 7 &&
      value.length <= 207 &&
      !value.includes("\0"),
  ),
]);
export type TaskOwnerFilter = z.infer<typeof TaskOwnerFilter>;

/** An empty selection (or a selection containing "all") matches every owner. */
export const TaskOwnerFilterSelection = z.array(TaskOwnerFilter);
export type TaskOwnerFilterSelection = z.infer<typeof TaskOwnerFilterSelection>;
export const TaskOwnerFilterValue = z.union([TaskOwnerFilter, TaskOwnerFilterSelection]);
export type TaskOwnerFilterValue = z.infer<typeof TaskOwnerFilterValue>;

export const TaskQueryInput = z.object({
  search: z.string().optional(),
  statuses: z.array(TaskStatus).optional(),
  priorities: z.array(TaskPriority).optional(),
  projectIds: z.array(z.string()).optional(),
  owner: TaskOwnerFilterValue.optional(),
  energyLevels: z.array(TaskEnergyLevel).optional(),
  labels: z.array(z.string()).optional(),
  contexts: z.array(z.string()).optional(),
  includeArchived: z.boolean().optional(),
  kind: z.enum(["user", "all"]).optional(),
  sort: TaskQuerySort.optional(),
  limit: z.number().int().min(0).optional(),
  offset: z.number().int().min(0).optional(),
  includeFacets: z.boolean().optional(),
});
export type TaskQueryInput = z.infer<typeof TaskQueryInput>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  status: ProjectStatus.default("active"),
  supportNotes: z.string().nullable().optional(),
  isSequential: z.boolean().nullable().optional(),
  isFocused: z.boolean().nullable().optional(),

  orderNum: z.number().nullable().optional(),
  archivedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CommentSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  userId: z.string(),
  agentTaskId: z.string().uuid().nullable().optional(),
  text: z.string().min(1),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Comment = z.infer<typeof CommentSchema>;

export const CommentAuthorSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(255),
  avatarUrl: z.string().nullable(),
  isBot: z.boolean(),
});
export type CommentAuthor = z.infer<typeof CommentAuthorSchema>;

export const CommentWithAuthorSchema = CommentSchema.extend({
  author: CommentAuthorSchema.nullable(),
});
export type CommentWithAuthor = z.infer<typeof CommentWithAuthorSchema>;

export const PushPlatformSchema = z.enum(["ios", "android"]);
export type PushPlatform = z.infer<typeof PushPlatformSchema>;

export const RegisterPushTokenInput = z.object({
  token: z
    .string()
    .min(1)
    .max(512)
    .regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: PushPlatformSchema,
  deviceId: z.string().min(1).max(128),
  appVersion: z.string().min(1).max(64).nullable().optional(),
});
export type RegisterPushTokenInput = z.infer<typeof RegisterPushTokenInput>;

export const RegisterPushTokenOutput = z.object({
  ok: z.literal(true),
  id: z.uuid(),
  deviceId: z.string().min(1).max(128),
  claimId: z.uuid(),
});
export type RegisterPushTokenOutput = z.infer<typeof RegisterPushTokenOutput>;

export const RevokePushTokenInput = z.object({
  deviceId: z.string().min(1).max(128),
  claimId: z.uuid(),
});
export type RevokePushTokenInput = z.infer<typeof RevokePushTokenInput>;

export const NotificationSchema = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  taskId: z.string().nullable(),
  entityId: z.string().nullable(),
  actorId: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  readAt: z.coerce.date().nullable(),
  dismissedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const PROVIDER_VALUES = [
  "cloudflare",
  "custom",
  "ollama",
  "claude",
  "openai",
  "openai-compatible",
  "openrouter",
  "openai-codex",
  "github-copilot",
  "workers-ai",
] as const;
export const ProviderSchema = z.enum(PROVIDER_VALUES);

export const ThinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
]);

export const BotConfigSchema = z.object({
  provider: ProviderSchema.optional(),
  model: z.string().min(1).optional(),
  persona: z.string().min(1),
  systemPrompt: z.string(),
  tools: z.array(z.string()),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type BotConfig = z.infer<typeof BotConfigSchema>;
