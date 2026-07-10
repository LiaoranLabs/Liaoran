/**
 * The single home of the "DO for metadata, blobs read directly" read
 * policy: an R2-backed file's bytes come straight from the bucket
 * binding (the single-threaded UserWorkspace DO serves only the
 * millisecond fileHandle call); inline (<1.5MB sqlite) and
 * symlink-reached content — and the edge case of an R2 row whose
 * object vanished — fall back to the DO stream, which is
 * small/correct for the former and cleanly nulls for the latter.
 */

export interface WorkspaceFileHandle {
  size: number;
  mimeType: string | null;
  updatedAt: number;
  r2Key: string | null;
}

interface WorkspaceStreamStub {
  readFileStream(path: string): Promise<ReadableStream<Uint8Array> | null>;
}

/** Bytes for a handle previously returned by `stub.fileHandle(path)` —
 *  split from the handle call so callers can short-circuit (ETag 304)
 *  before any bytes are opened. Null = gone. */
export async function workspaceStreamForHandle(
  bucket: R2Bucket,
  stub: WorkspaceStreamStub,
  path: string,
  handle: WorkspaceFileHandle,
): Promise<ReadableStream<Uint8Array> | null> {
  if (handle.r2Key) {
    const body = (await bucket.get(handle.r2Key))?.body ?? null;
    if (body) return body;
  }
  return stub.readFileStream(path);
}
