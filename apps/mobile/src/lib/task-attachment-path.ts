export interface AttachmentPathCoordinates {
  uri?: string;
  path?: string;
}

function canonicalWorkspacePath(uri: string | undefined): string | null {
  if (!uri?.startsWith("/workspace?")) return null;
  const query = uri.slice("/workspace?".length);
  const pathParam = query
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
  attachment: AttachmentPathCoordinates,
): string | null {
  const canonicalPath = canonicalWorkspacePath(attachment.uri);
  if (canonicalPath) return canonicalPath;
  return attachment.path ?? null;
}
