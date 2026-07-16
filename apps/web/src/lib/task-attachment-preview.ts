import { classifyFilePreview } from "@liaoran/shared/files/file-preview";

export interface AttachmentPreviewCoordinates {
  mimeType?: string;
  path?: string;
  title?: string;
  uri?: string;
}

function canonicalWorkspacePath(uri: string | undefined): string | null {
  if (!uri?.startsWith("/workspace?")) return null;

  const pathParam = uri
    .slice("/workspace?".length)
    .split("&")
    .find((part) => part.startsWith("path="));
  if (!pathParam) return null;

  try {
    const path = decodeURIComponent(pathParam.slice("path=".length));
    return path.startsWith("/") ? path : null;
  } catch {
    return null;
  }
}

/** Prefer the canonical workspace deep link over legacy path metadata. */
export function resolveAttachmentWorkspacePath(
  attachment: AttachmentPreviewCoordinates,
): string | null {
  const canonicalPath = canonicalWorkspacePath(attachment.uri);
  if (canonicalPath) return canonicalPath;
  return attachment.path?.startsWith("/") ? attachment.path : null;
}

/**
 * Only workspace-backed images can be rendered through the protected bytes
 * route. MIME handles extensionless uploads; the path keeps older agent
 * attachments, which often lack MIME metadata, previewable.
 */
export function resolveAttachmentImagePreviewPath(
  attachment: AttachmentPreviewCoordinates,
): string | null {
  const workspacePath = resolveAttachmentWorkspacePath(attachment);
  if (!workspacePath) return null;

  return classifyFilePreview(workspacePath, attachment.mimeType, {
    platform: "web",
  }) === "image"
    ? workspacePath
    : null;
}

export function attachmentImageBytesUrl(
  workspacePath: string,
  version?: string,
): string {
  const url = `/api/workspace/file/bytes?path=${encodeURIComponent(workspacePath)}`;
  return version ? `${url}&v=${encodeURIComponent(version)}` : url;
}
