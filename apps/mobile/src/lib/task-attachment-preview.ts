import {
  classifyFilePreview,
  type FilePreviewPlatform,
} from "@liaoran/shared/files/file-preview";
import { resolveAttachmentWorkspacePath } from "./task-attachment-path";

export interface AttachmentPreviewCoordinates {
  mimeType?: string;
  path?: string;
  title?: string;
  uri?: string;
}

/**
 * Only workspace-backed images can use the authenticated bytes endpoint.
 * MIME is preferred, while the path/title fallback keeps older agent-created
 * attachments (which did not persist MIME) previewable.
 */
export function resolveAttachmentImagePreviewPath(
  attachment: AttachmentPreviewCoordinates,
  platform: FilePreviewPlatform,
): string | null {
  const workspacePath = resolveAttachmentWorkspacePath(attachment);
  if (!workspacePath) return null;
  const filenameHint = workspacePath || attachment.title || attachment.uri || "";
  return classifyFilePreview(filenameHint, attachment.mimeType, { platform }) ===
    "image"
    ? workspacePath
    : null;
}

export function attachmentImageBytesUrl(
  cloudUrl: string,
  workspacePath: string,
  version?: string,
): string {
  const url = `${cloudUrl.replace(/\/$/, "")}/api/workspace/file/bytes?path=${encodeURIComponent(
    workspacePath,
  )}`;
  return version ? `${url}&v=${encodeURIComponent(version)}` : url;
}
