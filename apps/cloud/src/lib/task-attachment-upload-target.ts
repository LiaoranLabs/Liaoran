import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import {
  resolveProjectPath,
  withTrailingSlash,
} from "../agent/workspace-paths";

export interface TaskAttachmentUploadTargetInput {
  taskId: string;
  safeName: string;
  projectId?: string | null;
  projectWorkspacePath?: string | null;
}

export interface TaskAttachmentUploadTarget {
  path: string;
  storagePath: string;
  uri: string;
  projectId?: string;
}

export function buildTaskAttachmentUploadTarget({
  taskId,
  safeName,
  projectId,
  projectWorkspacePath,
}: TaskAttachmentUploadTargetInput): TaskAttachmentUploadTarget {
  if (projectId) {
    if (!projectWorkspacePath) {
      throw new Error(
        "Project workspace path is required for project uploads.",
      );
    }

    const path = `/uploads/${safeName}`;
    const storagePath = resolveProjectPath(
      withTrailingSlash(projectWorkspacePath),
      path,
    );
    return {
      projectId,
      path,
      storagePath,

      uri: `/workspace?path=${encodeURIComponent(storagePath)}`,
    };
  }

  const path = `${WORKSPACE_ROOT}/uploads/tasks/${taskId}/${safeName}`;
  return {
    path,
    storagePath: path,
    uri: `/workspace?path=${encodeURIComponent(path)}`,
  };
}

export function attachmentTargetMatches(
  value: unknown,
  target: TaskAttachmentUploadTarget,
): boolean {
  if (!value || typeof value !== "object") return false;
  const attachment = value as Record<string, unknown>;
  const attachmentProjectId =
    typeof attachment.projectId === "string" ? attachment.projectId : undefined;
  return (
    attachmentProjectId === target.projectId && attachment.path === target.path
  );
}
