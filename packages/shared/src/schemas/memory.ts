import { z } from "zod";

export const MemoryTypeSchema = z.enum(["project", "feedback", "reference", "context"]);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const AgentMemorySchema = z.object({
  filename: z.string(),
  name: z.string(),
  description: z.string(),
  type: MemoryTypeSchema,
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentMemory = z.infer<typeof AgentMemorySchema>;

export const AgentMemoryIndexEntry = z.object({
  filename: z.string(),
  name: z.string(),
  description: z.string(),
  type: MemoryTypeSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentMemoryIndexEntry = z.infer<typeof AgentMemoryIndexEntry>;

export const CreateMemoryInput = z.object({
  name: z.string().min(1).max(255),
  description: z.string().min(1).max(500),
  type: MemoryTypeSchema,
  content: z.string().min(1),
});
export type CreateMemoryInput = z.infer<typeof CreateMemoryInput>;

export const UpdateMemoryInput = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().min(1).max(500).optional(),
  type: MemoryTypeSchema.optional(),
  content: z.string().min(1).optional(),
});
export type UpdateMemoryInput = z.infer<typeof UpdateMemoryInput>;
