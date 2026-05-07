/**
 * R2-backed JSONL store. Append (read-modify-write — R2 has no native
 * append), read all, exists. Used by transcript.ts and log.ts.
 *
 * For long transcripts this becomes O(n) per append; if that ever
 * matters, swap to one-object-per-chunk (transcripts/{id}/{seq}.jsonl,
 * list-then-concat to read).
 */

export async function appendJsonl(
  r2: R2Bucket,
  key: string,
  entries: unknown[],
): Promise<void> {
  if (entries.length === 0) return;
  const newLines = `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`;
  const existing = await r2.get(key);
  const body = existing ? (await existing.text()) + newLines : newLines;
  await r2.put(key, body, {
    httpMetadata: { contentType: "application/jsonl" },
  });
}

/**
 * Overwrite a JSONL object with the full set of entries. Use when the
 * caller already maintains the canonical array in memory (e.g. live
 * progressive flushes during an agent run) — skips the read in
 * appendJsonl's read-modify-write.
 */
export async function writeJsonl(
  r2: R2Bucket,
  key: string,
  entries: unknown[],
): Promise<void> {
  if (entries.length === 0) {
    await r2.delete(key);
    return;
  }
  const body = `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`;
  await r2.put(key, body, {
    httpMetadata: { contentType: "application/jsonl" },
  });
}

export async function readJsonl<T = unknown>(
  r2: R2Bucket,
  key: string,
): Promise<T[]> {
  const obj = await r2.get(key);
  if (!obj) return [];
  const text = await obj.text();
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as T);
}

export async function jsonlExists(
  r2: R2Bucket,
  key: string,
): Promise<boolean> {
  const head = await r2.head(key);
  return head !== null;
}

export async function deleteJsonl(r2: R2Bucket, key: string): Promise<void> {
  await r2.delete(key);
}
