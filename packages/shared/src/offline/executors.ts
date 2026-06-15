import type { HttpClient } from "../http/types.ts";
import { stripNullFields } from "../util/strip-null-fields.ts";
import type { OutboxEntity, OutboxOp } from "./types.ts";

/**
 * Replays one queued op against the same endpoint the live (online)
 * collection handler uses — the wire contracts are identical, only the
 * timing differs.
 */
export interface EntityExecutor {
  create?(op: OutboxOp): Promise<void>;
  update?(op: OutboxOp): Promise<void>;
  delete?(op: OutboxOp): Promise<void>;
}

export type ExecutorMap = Record<OutboxEntity, EntityExecutor>;

// Mirrors TASK_CREATE_NULL_FIELDS / LABEL_CREATE_NULL_FIELDS in the
// collection factories: the DB-row shape allows null for these, the
// create input schemas do not.
const TASK_CREATE_NULL_FIELDS = ["contexts", "attachments", "checklist"];
const LABEL_CREATE_NULL_FIELDS = ["color", "orderNum"];

function record(payload: unknown): Record<string, unknown> {
  return (payload ?? {}) as Record<string, unknown>;
}

export function createDefaultExecutors(api: HttpClient): ExecutorMap {
  return {
    task: {
      create: async (op) => {
        await api.post(
          "/tasks",
          stripNullFields(record(op.payload), TASK_CREATE_NULL_FIELDS),
        );
      },
      update: async (op) => {
        await api.patch(`/tasks/${op.entityId}`, op.payload);
      },
      delete: async (op) => {
        await api.delete(`/tasks/${op.entityId}`);
      },
    },
    project: {
      create: async (op) => {
        await api.post("/projects", op.payload);
      },
      update: async (op) => {
        await api.patch(`/projects/${op.entityId}`, op.payload);
      },
      delete: async (op) => {
        await api.delete(`/projects/${op.entityId}`);
      },
    },
    section: {
      create: async (op) => {
        await api.post("/sections", op.payload);
      },
      update: async (op) => {
        await api.patch(`/sections/${op.entityId}`, op.payload);
      },
      // The collection-level delete is an archive on the server (see
      // createSectionsCollection).
      delete: async (op) => {
        await api.post(`/sections/${op.entityId}/archive`);
      },
    },
    label: {
      create: async (op) => {
        await api.post(
          "/labels",
          stripNullFields(record(op.payload), LABEL_CREATE_NULL_FIELDS),
        );
      },
      update: async (op) => {
        await api.patch(
          `/labels/${encodeURIComponent(op.entityId)}`,
          op.payload,
        );
      },
      delete: async (op) => {
        await api.delete(`/labels/${encodeURIComponent(op.entityId)}`);
      },
    },
    comment: {
      create: async (op) => {
        const row = record(op.payload);
        await api.post(`/comments/on/${String(row.taskId)}`, {
          id: op.entityId,
          text: row.text,
          ...(row.agentTaskId ? { agentTaskId: row.agentTaskId } : {}),
        });
      },
      update: async (op) => {
        const row = record(op.payload);
        await api.patch(`/comments/${op.entityId}`, { text: row.text });
      },
      delete: async (op) => {
        await api.delete(`/comments/${op.entityId}`);
      },
    },
  };
}
