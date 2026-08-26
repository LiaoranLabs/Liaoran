
export function sanitizeUploadFilename(name: string): string {
  const base = name.replace(/^.*[\\/]/, "");
  const stripped = base.replace(/^\.+/, "");
  const safe = stripped

    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[/\\:*?"<>|]/g, "_");
  return safe.length > 0 ? safe : "upload";
}
