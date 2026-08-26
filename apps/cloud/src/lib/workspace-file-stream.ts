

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


export function parseByteRange(
  header: string | null | undefined,
  size: number,
): WorkspaceByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {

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
