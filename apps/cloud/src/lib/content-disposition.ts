/**
 * RFC 6266 inline disposition with an ascii fallback filename plus
 * the RFC 5987 UTF-8 extension, so non-ASCII names download intact.
 * Shared by the workspace and sandbox file-bytes routes — the
 * escaping is subtle enough that a divergence would be a real bug.
 */
export function inlineDispositionFor(filename: string): string {
  const asciiName = filename
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  return (
    `inline; filename="${asciiName}"; ` +
    `filename*=UTF-8''${encodeURIComponent(filename)}`
  );
}
