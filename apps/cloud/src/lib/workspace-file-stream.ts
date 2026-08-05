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

export interface WorkspaceByteRange {
  offset: number;
  length: number;
}

/**
 * Parse a single-range `Range: bytes=…` header against the known file
 * size. Media elements need 206 answers to seek. Returns null for
 * absent/malformed/multi-range headers (serve the full 200 — always a
 * valid answer) and "unsatisfiable" when the range starts past the
 * end (416).
 */
export function parseByteRange(
  header: string | null | undefined,
  size: number,
): WorkspaceByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    // Suffix form: the final N bytes (how browsers probe mp4 moov atoms).
    const suffix = Number(m[2]);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    const length = Math.min(suffix, size);
    return { length, offset: size - length };
  }
  const start = Number(m[1]);
  if (start >= size) return "unsatisfiable";
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (end < start) return null;
  return { length: end - start + 1, offset: start };
}

/** Byte-window a full stream: skip `offset`, pass `length`, then
 * terminate so the source stops being read. The R2 path never needs
 * this (ranged reads are native); this covers the DO fallback. */
function sliceStream(
  stream: ReadableStream<Uint8Array>,
  offset: number,
  length: number,
): ReadableStream<Uint8Array> {
  let toSkip = offset;
  let remaining = length;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (remaining <= 0) return;
        let window = chunk;
        if (toSkip > 0) {
          if (window.byteLength <= toSkip) {
            toSkip -= window.byteLength;
            return;
          }
          window = window.subarray(toSkip);
          toSkip = 0;
        }
        if (window.byteLength > remaining) {
          window = window.subarray(0, remaining);
        }
        remaining -= window.byteLength;
        controller.enqueue(window);
        if (remaining <= 0) controller.terminate();
      },
    }),
  );
}

/** Bytes for a handle previously returned by `stub.fileHandle(path)` —
 *  split from the handle call so callers can short-circuit (ETag 304)
 *  before any bytes are opened. Null = gone. */
export async function workspaceStreamForHandle(
  bucket: R2Bucket,
  stub: WorkspaceStreamStub,
  path: string,
  handle: WorkspaceFileHandle,
  range?: WorkspaceByteRange,
): Promise<ReadableStream<Uint8Array> | null> {
  if (handle.r2Key) {
    const object = await bucket.get(
      handle.r2Key,
      range
        ? { range: { length: range.length, offset: range.offset } }
        : undefined,
    );
    const body = object?.body ?? null;
    if (body) return body;
  }
  const stream = await stub.readFileStream(path);
  if (!stream || !range) return stream;
  return sliceStream(stream, range.offset, range.length);
}
