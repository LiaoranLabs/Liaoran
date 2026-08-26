import {
  classifyFilePreview,
  type FilePreviewPlatform,
} from "./file-preview.ts";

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


export function resolveAttachmentWorkspacePath(
  attachment: AttachmentPreviewCoordinates,
): string | null {
  const canonicalPath = canonicalWorkspacePath(attachment.uri);
  if (canonicalPath) return canonicalPath;
  return attachment.path?.startsWith("/") ? attachment.path : null;
}


export function resolveAttachmentImagePreviewPath(
  attachment: AttachmentPreviewCoordinates,
  platform: FilePreviewPlatform,
): string | null {
  const workspacePath = resolveAttachmentWorkspacePath(attachment);
  if (!workspacePath) return null;

  return classifyFilePreview(workspacePath, attachment.mimeType, {
    platform,
  }) === "image"
    ? workspacePath
    : null;
}


export function attachmentImageBytesUrl(
  workspacePath: string,
  options?: { version?: string; baseUrl?: string },
): string {
  const base = options?.baseUrl ? options.baseUrl.replace(/\/$/, "") : "";
  const url = `${base}/api/workspace/file/bytes?path=${encodeURIComponent(
    workspacePath,
  )}`;
  return options?.version
    ? `${url}&v=${encodeURIComponent(options.version)}`
    : url;
}
