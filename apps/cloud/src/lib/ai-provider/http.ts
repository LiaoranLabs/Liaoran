export function normalizeApiRoot(baseUrl: string, path: RegExp): string {
  const normalized = baseUrl.replace(/\/+$/, "");
  const url = new URL(normalized);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    !path.test(url.pathname)
  )
    throw new Error("Invalid provider API root");
  return normalized;
}

export async function getModelCatalog(
  url: string | URL,
  headers: Record<string, string>,
): Promise<unknown> {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  return JSON.parse(await readBoundedText(response));
}

export const DECISION_TIMEOUT_MS = 5000;

/** No retries: another successful inference attempt can incur another charge. */
export async function postDecision(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(DECISION_TIMEOUT_MS),
    body: JSON.stringify(body),
  });
  return JSON.parse(await readBoundedText(response, 64 * 1024));
}

/** Bound response memory; callers also supply a request timeout. */
export async function readBoundedText(
  response: Response,
  maxBytes = 16 * 1024 * 1024,
): Promise<string> {
  if (!response.ok)
    throw new Error(`Price source returned HTTP ${response.status}`);
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw new Error("Price response exceeds size limit");
  }
  if (!response.body) throw new Error("Price source returned an empty body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Price response exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
