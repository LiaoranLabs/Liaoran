
function dispositionFor(
  type: "attachment" | "inline",
  filename: string,
): string {
  const asciiName = filename
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  return (
    `${type}; filename="${asciiName}"; ` +
    `filename*=UTF-8''${encodeURIComponent(filename)}`
  );
}

export function inlineDispositionFor(filename: string): string {
  return dispositionFor("inline", filename);
}

export function attachmentDispositionFor(filename: string): string {
  return dispositionFor("attachment", filename);
}


export const EMBEDDABLE_ISOLATION_HEADERS = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;
