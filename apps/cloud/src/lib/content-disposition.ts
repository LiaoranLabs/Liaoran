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

/**
 * Marks a byte response as embeddable inside our cross-origin-isolated SPA
 * pages, which set `Cross-Origin-Embedder-Policy: require-corp` (see
 * CROSS_ORIGIN_ISOLATION_HEADERS in worker.ts). Under require-corp a nested
 * <iframe> is blocked unless its response carries a matching COEP; CORP lets
 * the same bytes also load as a same-origin subresource (<img>, etc.).
 * Applied by both file-bytes preview routes so PDF/image previews render.
 */
export const EMBEDDABLE_ISOLATION_HEADERS = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;
