/**
 * Per-project workspace storage in R2 as a single tarball.
 *
 * Spike-quality. Known limits flagged in the cloud-first migration plan:
 *   - Last-writer-wins on concurrent runs (no per-project lock yet).
 *   - Whole tarball uploaded on every run end (no diff transfer).
 *   - No version history; latest overwrites previous.
 *   - No GC for orphaned tarballs after project delete.
 *
 * Acceptable for dogfooding / single-user real work; production
 * trust requires hardening the corners above.
 */

const workspaceKey = (userId: string, projectId: string) =>
  `workspaces/${userId}/${projectId}.tar.gz`;

export async function readWorkspaceTar(
  r2: R2Bucket,
  userId: string,
  projectId: string,
): Promise<R2ObjectBody | null> {
  const obj = await r2.get(workspaceKey(userId, projectId));
  return obj ?? null;
}

export async function writeWorkspaceTar(
  r2: R2Bucket,
  userId: string,
  projectId: string,
  body: ArrayBuffer | Uint8Array,
): Promise<void> {
  await r2.put(workspaceKey(userId, projectId), body, {
    httpMetadata: { contentType: "application/gzip" },
  });
}

export async function workspaceExists(
  r2: R2Bucket,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const head = await r2.head(workspaceKey(userId, projectId));
  return head !== null;
}
