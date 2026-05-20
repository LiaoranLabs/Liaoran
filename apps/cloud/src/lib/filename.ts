/**
 * Filename sanitizer for user-supplied uploads. Strips path separators,
 * control chars, and Windows-reserved punctuation; keeps Unicode
 * (Chinese, accented Latin, emoji) intact so display names survive
 * round-trip. Leading dots are stripped so a user can't accidentally
 * land a dotfile in a directory served by something else.
 */
export function sanitizeUploadFilename(name: string): string {
  const base = name.replace(/^.*[\\/]/, "");
  const stripped = base.replace(/^\.+/, "");
  const safe = stripped
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that's exactly what we're stripping
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[/\\:*?"<>|]/g, "_");
  return safe.length > 0 ? safe : "upload";
}
