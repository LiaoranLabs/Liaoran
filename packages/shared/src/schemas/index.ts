import { z } from "zod";

// === Enums ===

export const ProjectRole = z.enum(["admin", "editor", "viewer"]);
export type ProjectRole = z.infer<typeof ProjectRole>;

export const ActionType = z.enum([
  "card.create",
  "card.update",
  "card.move",
  "card.delete",
  "list.create",
  "list.update",
  "list.delete",
  "comment.create",
  "member.add",
  "member.remove",
]);
export type ActionType = z.infer<typeof ActionType>;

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
  id: z.string().uuid(),
  name: z.string().min(1).max(255),
  description: z.string().nullable(),
  backgroundUrl: z.string().nullable(),
  pmAgentId: z.string().nullable(),
  archivedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const AppSettingsSchema = z.object({
  sandboxEnabled: z.boolean(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const UpdateAppSettingsInput = AppSettingsSchema;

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
  path: z.string().min(1),
  isDefault: z.boolean().optional(),
});

export const UpdateProjectWorkspaceInput = z.object({
  name: z.string().min(1).max(255).optional(),
  path: z.string().min(1).optional(),
  isDefault: z.boolean().optional(),
});

export const LabelSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  name: z.string().min(1).max(50),
  color: z.string(),
  createdAt: z.coerce.date(),
});
export type Label = z.infer<typeof LabelSchema>;

export const CardLabelSchema = z.object({
  id: z.string().uuid(),
  cardId: z.string().uuid(),
  labelId: z.string().uuid(),
  createdAt: z.coerce.date(),
});
export type CardLabel = z.infer<typeof CardLabelSchema>;

export const CreateLabelInput = z.object({
  name: z.string().min(1).max(50),
});

export const UpdateLabelInput = z.object({
  name: z.string().min(1).max(50).optional(),
  color: z.string().optional(),
});

export const ProjectMemberSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  userId: z.string(),
  role: ProjectRole,
  createdAt: z.coerce.date(),
});
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

export const ProjectMemberWithUserSchema = ProjectMemberSchema.extend({
  user: UserPublicSchema,
});
export type ProjectMemberWithUser = z.infer<typeof ProjectMemberWithUserSchema>;

export const BoardSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  name: z.string().min(1).max(255),
  position: z.number(),
  archivedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Board = z.infer<typeof BoardSchema>;

export const ListKind = z.enum(["standard", "chat"]);
export type ListKind = z.infer<typeof ListKind>;

export const ListSchema = z.object({
  id: z.string().uuid(),
  boardId: z.string().uuid(),
  name: z.string().min(1).max(255),
  kind: ListKind.default("standard"),
  position: z.number(),
  archivedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type List = z.infer<typeof ListSchema>;

export const CardKind = z.enum(["work", "execution", "chat"]);
export type CardKind = z.infer<typeof CardKind>;

export const ChecklistItemSchema = z.object({
  id: z.string(),
  text: z.string().min(1).max(500),
  done: z.boolean(),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const CardSchema = z.object({
  id: z.string().uuid(),
  listId: z.string().uuid(),
  kind: CardKind.default("work"),
  parentCardId: z.string().uuid().nullable().optional(),
  name: z.string().min(1).max(255),
  description: z.string().nullable(),
  position: z.number(),
  dueDate: z.coerce.date().nullable(),
  status: z.enum(["draft", "ready", "in_progress", "discussion", "blocked", "done", "drop"]).default("draft"),
  assigneeId: z.string().uuid().nullable().optional(),
  checklist: z.string().nullable().optional(),
  blocks: z.string().nullable().optional(),
  blockedBy: z.string().nullable().optional(),
  blockerReason: z.string().nullable().optional(),
  archivedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Card = z.infer<typeof CardSchema>;

export const CardMemberSchema = z.object({
  id: z.string().uuid(),
  cardId: z.string().uuid(),
  userId: z.string(),
  createdAt: z.coerce.date(),
});
export type CardMember = z.infer<typeof CardMemberSchema>;

export const CommentSchema = z.object({
  id: z.string().uuid(),
  cardId: z.string().uuid(),
  userId: z.string(),
  agentTaskId: z.string().uuid().nullable().optional(),
  text: z.string().min(1),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Comment = z.infer<typeof CommentSchema>;

export const NotificationSchema = z.object({
  id: z.string().uuid(),
  userId: z.string(),
  cardId: z.string().uuid().nullable(),
  actionType: z.string(),
  isRead: z.boolean(),
  createdAt: z.coerce.date(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const ActionSchema = z.object({
  id: z.string().uuid(),
  cardId: z.string().uuid(),
  userId: z.string(),
  type: ActionType,
  data: z.record(z.unknown()).nullable(),
  createdAt: z.coerce.date(),
});
export type Action = z.infer<typeof ActionSchema>;

// === Input Schemas (for create/update) ===

export const CreateProjectInput = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2000).nullable().optional(),
  workspacePath: z.string().min(1),
  agentTemplateIds: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    persona: z.string().optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    systemPrompt: z.string().optional(),
    tools: z.array(z.string()).optional(),
  })).optional(),
});

export const UpdateProjectInput = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullable().optional(),
  backgroundUrl: z.string().nullable().optional(),
  pmAgentId: z.string().nullable().optional(),
  workspacePath: z.string().nullable().optional(),
  archived: z.boolean().optional(),
});

export const CreateBoardInput = z.object({
  name: z.string().min(1).max(255).optional(),
  position: z.number(),
});

export const UpdateBoardInput = z.object({
  name: z.string().min(1).max(255).optional(),
  position: z.number().optional(),
  archived: z.boolean().optional(),
});

export const CreateListInput = z.object({
  name: z.string().min(1).max(255),
  position: z.number(),
  kind: ListKind.optional(),
});

export const UpdateListInput = z.object({
  name: z.string().min(1).max(255).optional(),
  position: z.number().optional(),
  archived: z.boolean().optional(),
});

export const CreateCardInput = z.object({
  name: z.string().min(1).max(255),
  position: z.number(),
  kind: CardKind.optional(),
  parentCardId: z.string().uuid().nullable().optional(),
});

export const CardStatus = z.enum(["draft", "ready", "in_progress", "discussion", "blocked", "done", "drop"]);
export type CardStatus = z.infer<typeof CardStatus>;

export const UpdateCardInput = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  position: z.number().optional(),
  listId: z.string().uuid().optional(),
  kind: CardKind.optional(),
  parentCardId: z.string().uuid().nullable().optional(),
  dueDate: z.coerce.date().nullable().optional(),
  status: CardStatus.optional(),
  assigneeId: z.string().nullable().optional(),
  checklist: z.string().nullable().optional(),
  blocks: z.string().nullable().optional(),
  blockedBy: z.string().nullable().optional(),
  blockerReason: z.string().nullable().optional(),
  archived: z.boolean().optional(),
});

export const CreateCommentInput = z.object({
  text: z.string().min(1),
});

export const UpdateCommentInput = z.object({
  text: z.string().min(1),
});

export const AddProjectMemberInput = z.object({
  userId: z.string(),
  role: ProjectRole,
});

export const UpdateProjectMemberInput = z.object({
  role: ProjectRole,
});

// === AI Agent Schemas ===

export const ThinkingLevelSchema = z.enum(["off", "minimal", "low", "medium", "high"]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const BotConfigSchema = z.object({
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]),
  model: z.string().min(1),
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
  cardId: z.string().uuid(),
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
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]).default("ollama"),
  model: z.string().min(1),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

export const UpdateAgentInput = z.object({
  name: z.string().min(1).max(255).optional(),
  persona: z.string().min(1).optional(),
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]).optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

export const RunAgentInput = z.object({
  cardId: z.string().uuid(),
});

export const AgentTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(255),
  persona: z.string().min(1),
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]),
  model: z.string().min(1),
  systemPrompt: z.string(),
  tools: z.array(z.string()),
  ollamaBaseUrl: z.string().nullable().optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type AgentTemplate = z.infer<typeof AgentTemplateSchema>;

export const CreateAgentTemplateInput = z.object({
  name: z.string().min(1).max(255),
  persona: z.string().min(1),
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]).default("ollama"),
  model: z.string().min(1),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
  defaultSkills: z.array(z.string()).optional(), // which default skills to install
});

export const UpdateAgentTemplateInput = z.object({
  name: z.string().min(1).max(255).optional(),
  persona: z.string().min(1).optional(),
  provider: z.enum(["ollama", "claude", "openai", "openrouter", "openai-codex", "github-copilot"]).optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
  ollamaBaseUrl: z.string().optional(),
});

export const CreateAgentFromTemplateInput = z.object({
  templateId: z.string().uuid(),
  name: z.string().min(1).max(255).optional(),
  persona: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  tools: z.array(z.string()).optional(),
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

export {
  MemoryTypeSchema,
  AgentMemorySchema,
  AgentMemoryIndexEntry,
  CreateMemoryInput,
  UpdateMemoryInput,
} from "./memory.js";
export type { MemoryType, AgentMemory } from "./memory.js";
