import { z } from "zod";

// === Enums ===

export const ProjectRole = z.enum(["admin", "editor", "viewer"]);
export type ProjectRole = z.infer<typeof ProjectRole>;

export const ActionType = z.enum([
  "task.create",
  "task.update",
  "task.move",
  "task.delete",
  "comment.create",
  "member.add",
  "member.remove",
]);
export type ActionType = z.infer<typeof ActionType>;

// === GTD core schemas ===

export const ProjectStatus = z.enum([
  "active",
  "someday",
  "waiting",
  "archived",
  // Soft-delete sentinel. Paired with the projects.deletedAt
  // timestamp; either signal alone is enough for read paths to treat
  // the row as gone, the pair makes the intent unambiguous in audits.
  "delete",
]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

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

/** Statuses that count as "open" — i.e. still on someone's plate.
 *  Used as the default chip selection in every list view across
 *  cloud/web/mobile. */
export const OPEN_TASK_STATUSES: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
];

/** Statuses that count as "closed" — done or archived. */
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
  // Workspace deep-link coordinates for kind="file" attachments living
  // in a ProjectWorkspace. Stored alongside the canonical `uri` so the
  // UI can render the chip and route a click without re-parsing the URI.
  projectId: z.string().optional(),
  path: z.string().optional(),
  // Provenance. Agent-generated attachments stamp these at attach time;
  // future manual uploads will leave them undefined / use
  // source="manual_upload".
  source: z.enum(["agent_write", "manual_upload"]).optional(),
  agentId: z.string().optional(),
  agentTaskId: z.string().optional(),
  // Snapshot of the agent's display name at attach time — survives a
  // later rename so the UI doesn't need to re-resolve every render.
  agentName: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type TaskAttachment = z.infer<typeof TaskAttachmentSchema>;

export const TaskRecurrenceSchema = z.object({
  rule: z.enum(["daily", "weekly", "monthly", "yearly"]),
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
  // Soft-archived sections set this; the row stays in the DB so an
  // un-archive flow can restore them. The kanban hides archived
  // sections unless the user toggles the Archived status filter.
  archivedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Section = z.infer<typeof SectionSchema>;

export const LabelKindSchema = z.enum(["label", "context"]);
export type LabelKind = z.infer<typeof LabelKindSchema>;

export const LabelSchema = z.object({
  projectId: z.string().nullable().optional(), // null = global label
  kind: LabelKindSchema.default("label"),
  name: z.string().min(1).max(120),
  color: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Label = z.infer<typeof LabelSchema>;

export const CreateLabelInput = z.object({
  projectId: z.string().nullable().optional(),
  kind: LabelKindSchema.optional(),
  name: z.string().min(1).max(120),
  color: z.string().optional(),
  orderNum: z.number().optional(),
});

export const UpdateLabelInput = z.object({
  name: z.string().min(1).max(120).optional(),
  color: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
});

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: TaskStatus,
  /** "user" by default; reserved for future task kinds. Liaoran runs use agent_tasks.kind. */
  kind: z.string().default("user"),
  description: z.string().nullable().optional(),
  priority: TaskPriority.nullable().optional(),
  energyLevel: TaskEnergyLevel.nullable().optional(),
  isFocusedToday: z.boolean().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  reviewAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  // Defensive parse: contexts is stored as TEXT (JSON-stringified) in
  // D1; an older cloud build (or a future serialization regression)
  // sends the raw string instead of an array. Don't poison the whole
  // task list — unwrap the string before validating.
  contexts: z
    .preprocess((v) => {
      if (typeof v !== "string") return v;
      try {
        const parsed = JSON.parse(v);
        return Array.isArray(parsed) ? parsed : v;
      } catch {
        return v;
      }
    }, z.array(z.string()))
    .nullable()
    .optional(),
  recurrence: TaskRecurrenceSchema.nullable().optional(),
  attachments: z.array(TaskAttachmentSchema).nullable().optional(),
  checklist: z.array(ChecklistItemSchema).nullable().optional(),
  projectId: z.string().nullable().optional(),
  sectionId: z.string().nullable().optional(),
  parentTaskId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  clarifyLastRunId: z.string().nullable().optional(),
  clarifyLastTouchedAt: z.coerce.date().nullable().optional(),
  clarifyReviewedAt: z.coerce.date().nullable().optional(),
  blockerReason: z.string().nullable().optional(),
  blockedBy: z.array(z.string()).nullable().optional(),
  blocks: z.array(z.string()).nullable().optional(),
  orderNums: z.record(z.string(), z.number()).nullable().optional(),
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
export type TaskQuerySort = z.infer<typeof TaskQuerySort>;

export const TaskQueryInput = z.object({
  search: z.string().optional(),
  statuses: z.array(TaskStatus).optional(),
  priorities: z.array(TaskPriority).optional(),
  projectIds: z.array(z.string()).optional(),
  labels: z.array(z.string()).optional(),
  contexts: z.array(z.string()).optional(),
  builtInFilterKey: BuiltInTaskFilterKey.nullable().optional(),
  labelName: z.string().nullable().optional(),
  contextName: z.string().nullable().optional(),
  includeArchived: z.boolean().optional(),
  kind: z.enum(["user", "all"]).optional(),
  sort: TaskQuerySort.optional(),
  limit: z.number().int().min(0).optional(),
  offset: z.number().int().min(0).optional(),
  includeFacets: z.boolean().optional(),
});
export type TaskQueryInput = z.infer<typeof TaskQueryInput>;


// === Entity Schemas ===

export const UserSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string().min(1).max(255),
  emailVerified: z.boolean(),
  image: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isAdmin: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type User = z.infer<typeof UserSchema>;

export const UserPublicSchema = UserSchema.omit({ emailVerified: true });
export type UserPublic = z.infer<typeof UserPublicSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  status: ProjectStatus.default("active"),
  supportNotes: z.string().nullable().optional(),
  isSequential: z.boolean().nullable().optional(),
  isFocused: z.boolean().nullable().optional(),
  // User-controlled sort order. Lower numbers appear first; null sorts
  // last (legacy rows pre-dating the column), with createdAt as the
  // tiebreaker. Set via drag-to-reorder in web sidebar / mobile
  // "Manage projects".
  orderNum: z.number().nullable().optional(),
  archivedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const AppSettingsSchema = z.object({
  sandboxEnabled: z.boolean(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const UpdateAppSettingsInput = AppSettingsSchema;

// R2 prefix used as the project workspace location — drives the agent's
// `Workspace` r2Prefix at run time. Lowercase letters/digits/dashes/dots,
// slash-separated segments, no leading/trailing slash, no `..`. Read
// schemas keep `path` loose because legacy rows may hold filesystem paths
// from before the cloud rebuild — the agent ignores those at run time.
export const R2WorkspacePrefix = z
  .string()
  .min(1)
  .max(512)
  .regex(
    /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)*$/,
    "must be lowercase letters, digits, dots, dashes, slash-separated",
  )
  .refine((v) => !v.split("/").includes(".."), "must not contain ..");

export const ProjectWorkspaceSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  name: z.string().min(1).max(255),
  path: z.string().min(1),
  isDefault: z.boolean(),
  createdAt: z.coerce.date(),
});
export type ProjectWorkspace = z.infer<typeof ProjectWorkspaceSchema>;

export const CreateProjectWorkspaceInput = z.object({
  name: z.string().min(1).max(255),
  path: R2WorkspacePrefix,
  isDefault: z.boolean().optional(),
});

export const UpdateProjectWorkspaceInput = z.object({
  name: z.string().min(1).max(255).optional(),
  path: R2WorkspacePrefix.optional(),
  isDefault: z.boolean().optional(),
});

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

export const NotificationKindSchema = z.enum([
  "clarify",
  "agent_comment",
  "task_assigned",
  "mention",
  "task_reminder",
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export const PushPlatformSchema = z.enum(["ios", "android"]);
export type PushPlatform = z.infer<typeof PushPlatformSchema>;

export const RegisterPushTokenInput = z.object({
  token: z
    .string()
    .min(1)
    .max(512)
    .regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: PushPlatformSchema,
  deviceId: z.string().min(1).max(128).nullable().optional(),
  appVersion: z.string().min(1).max(64).nullable().optional(),
});
export type RegisterPushTokenInput = z.infer<typeof RegisterPushTokenInput>;

// Per-user D1 means every notification row is implicitly for the DB
// owner — no userId. `kind` discriminates the payload shape:
//   clarify        → entityId = agent_tasks.id, payload snapshots run state
//   agent_comment  → entityId = comments.id, payload has preview/title
//   task_assigned  → entityId = tasks.id,    payload has task title
//   mention        → entityId = comments.id, payload has preview/title
//   task_reminder  → entityId = task_reminder:<source>:<taskId>:<triggerAt>
//
// `payload` is intentionally loose here — each emitter writes the
// shape the bell row needs and the renderer reads what it knows.
export const NotificationSchema = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  taskId: z.string().uuid().nullable(),
  entityId: z.string().nullable(),
  actorId: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  readAt: z.coerce.date().nullable(),
  dismissedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const ActionSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  userId: z.string(),
  type: ActionType,
  data: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.coerce.date(),
});
export type Action = z.infer<typeof ActionSchema>;

// === Input Schemas (for create/update) ===

export const CreateProjectInput = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2000).nullable().optional(),
  // Cloud auto-derives `liaoran-projects/<projectId>` when omitted. Legacy
  // local-first apps/server still expects an absolute filesystem path, so
  // it validates required at its own route layer.
  workspacePath: z.string().min(1).optional(),
  status: ProjectStatus.optional(),
  supportNotes: z.string().nullable().optional(),
  isSequential: z.boolean().optional(),
  isFocused: z.boolean().optional(),
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  personas: z.array(z.string().min(1)).optional(),
});

export const UpdateProjectInput = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullable().optional(),
  status: ProjectStatus.optional(),
  supportNotes: z.string().nullable().optional(),
  isSequential: z.boolean().optional(),
  isFocused: z.boolean().optional(),
  backgroundUrl: z.string().nullable().optional(),
  pmAgentId: z.string().nullable().optional(),
  workspacePath: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
});

export const CreateCommentInput = z.object({
  id: z.string().uuid().optional(),
  text: z.string().min(1),
  agentTaskId: z.string().uuid().optional(),
});

export const UpdateCommentInput = z.object({
  text: z.string().min(1),
});

// === GTD input schemas ===

export const CreateSectionInput = z.object({
  projectId: z.string(),
  title: z.string().min(1).max(255),
  description: z.string().nullable().optional(),
  orderNum: z.number().optional(),
});

export const UpdateSectionInput = z.object({
  title: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  orderNum: z.number().nullable().optional(),
  isCollapsed: z.boolean().nullable().optional(),
});

export const CreateTaskInput = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(1),
  status: TaskStatus.default("inbox"),
  description: z.string().nullable().optional(),
  priority: TaskPriority.nullable().optional(),
  energyLevel: TaskEnergyLevel.nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  reviewAt: z.coerce.date().nullable().optional(),
  contexts: z.array(z.string()).optional(),
  recurrence: TaskRecurrenceSchema.nullable().optional(),
  attachments: z.array(TaskAttachmentSchema).optional(),
  checklist: z.array(ChecklistItemSchema).optional(),
  projectId: z.string().nullable().optional(),
  sectionId: z.string().nullable().optional(),
  orderNums: z.record(z.string(), z.number()).nullable().optional(),
  parentTaskId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
});

export const UpdateTaskInput = z.object({
  title: z.string().min(1).optional(),
  status: TaskStatus.optional(),
  description: z.string().nullable().optional(),
  priority: TaskPriority.nullable().optional(),
  energyLevel: TaskEnergyLevel.nullable().optional(),
  isFocusedToday: z.boolean().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  reviewAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  contexts: z.array(z.string()).nullable().optional(),
  recurrence: TaskRecurrenceSchema.nullable().optional(),
  attachments: z.array(TaskAttachmentSchema).nullable().optional(),
  checklist: z.array(ChecklistItemSchema).nullable().optional(),
  projectId: z.string().nullable().optional(),
  sectionId: z.string().nullable().optional(),
  parentTaskId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  blockerReason: z.string().nullable().optional(),
  blockedBy: z.array(z.string()).nullable().optional(),
  blocks: z.array(z.string()).nullable().optional(),
  orderNums: z.record(z.string(), z.number()).nullable().optional(),
});

export const QuickCaptureInput = z.object({
  id: z.string().uuid().optional(),
  raw: z.string().min(1).max(2000),
});

// === AI Agent Schemas ===

// Single source of truth for accepted providers across BotConfig +
// agent CRUD inputs. `workers-ai` is the cloud-only managed binding;
// `openai-codex` and `github-copilot` work only in apps/server (their
// OAuth flow needs a localhost callback the worker runtime can't bind).
export const PROVIDER_VALUES = [
  "ollama",
  "claude",
  "openai",
  "openrouter",
  "openai-codex",
  "github-copilot",
  "workers-ai",
] as const;
export const ProviderSchema = z.enum(PROVIDER_VALUES);
export type Provider = z.infer<typeof ProviderSchema>;

export const ThinkingLevelSchema = z.enum(["off", "minimal", "low", "medium", "high"]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const BotConfigSchema = z.object({
  // Provider/model start unbound — wired by the user via Settings or the
  // first-run wizard. Run paths must guard for both being set.
  provider: ProviderSchema.optional(),
  model: z.string().min(1).optional(),
  persona: z.string().min(1),
  systemPrompt: z.string(),
  tools: z.array(z.string()),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type BotConfig = z.infer<typeof BotConfigSchema>;

export const AgentTaskSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string(),
  taskId: z.string().uuid(),
  status: z.enum(["pending", "running", "completed", "failed"]),
  error: z.string().nullable(),
  startedAt: z.coerce.date().nullable(),
  completedAt: z.coerce.date().nullable(),
  totalInputTokens: z.number().nullable().optional(),
  totalOutputTokens: z.number().nullable().optional(),
  totalCacheReadTokens: z.number().nullable().optional(),
  totalCost: z.number().nullable().optional(),
  turnCount: z.number().nullable().optional(),
  resumeFromTaskId: z.string().nullable().optional(),
  createdAt: z.coerce.date(),
});
export type AgentTask = z.infer<typeof AgentTaskSchema>;

export const CreateAgentInput = z.object({
  name: z.string().min(1).max(255),
  persona: z.string().min(1),
  provider: ProviderSchema.optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

export const UpdateAgentInput = z.object({
  name: z.string().min(1).max(255).optional(),
  persona: z.string().min(1).optional(),
  provider: ProviderSchema.optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

export const RunAgentInput = z.object({
  taskId: z.string().uuid(),
});

export const CreateProjectAgentInput = z.object({
  name: z.string().min(1).max(255),
  persona: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  systemPrompt: z.string(),
  tools: z.array(z.string()),
  thinkingLevel: z.enum(["off", "minimal", "low", "medium", "high"]).optional(),
  ollamaBaseUrl: z.string().nullable().optional(),
});

// === Clarify (GTD-step agent run) summary ===

export const ClarifyTouchedTaskSchema = z.object({
  taskId: z.string(),
  fields: z.array(z.string()),
  assigneeChanged: z.boolean().optional(),
  assignedTo: z.string().nullable().optional(),
});

export const ClarifyCommentSchema = z.object({
  taskId: z.string(),
  preview: z.string(),
});

export const ClarifySummarySchema = z.object({
  touchedTasks: z.array(ClarifyTouchedTaskSchema),
  comments: z.array(ClarifyCommentSchema),
  completedAt: z.coerce.date(),
});
export type ClarifySummary = z.infer<typeof ClarifySummarySchema>;

export const ClarifySchema = z.object({
  id: z.string(),
  agentId: z.string(),
  agentName: z.string().nullable().optional(),
  kind: z.enum(["gtd-inbox", "gtd-task-triage"]),
  status: z.enum(["pending", "running", "completed", "failed"]),
  targetTaskId: z.string().nullable().optional(),
  // Wire-format field — matches DB column agent_tasks.clarify_summary.
  clarifySummary: ClarifySummarySchema.nullable().optional(),
  unreviewedCount: z.number().optional(),
  startedAt: z.coerce.date().nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  createdAt: z.coerce.date(),
});
export type Clarify = z.infer<typeof ClarifySchema>;

export {
  MemoryTypeSchema,
  AgentMemorySchema,
  AgentMemoryIndexEntry,
  CreateMemoryInput,
  UpdateMemoryInput,
} from "./memory.ts";
export type { MemoryType, AgentMemory } from "./memory.ts";
