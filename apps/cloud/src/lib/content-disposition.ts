
export function inlineDispositionFor(filename: string): string {
  const asciiName = filename
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  return (
    `inline; filename="${asciiName}"; ` +
    `filename*=UTF-8''${encodeURIComponent(filename)}`
  );
}


export const EMBEDDABLE_ISOLATION_HEADERS = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;
