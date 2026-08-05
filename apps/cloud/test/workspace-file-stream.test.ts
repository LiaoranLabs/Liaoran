import { describe, expect, it } from "vitest";
import {
  parseByteRange,
  workspaceStreamForHandle,
  type WorkspaceFileHandle,
} from "../src/lib/workspace-file-stream";

describe("parseByteRange", () => {
  it("ignores absent, malformed, and multi-range headers", () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange(null, 100)).toBeNull();
    expect(parseByteRange("bytes=", 100)).toBeNull();
    expect(parseByteRange("bytes=0-5,10-20", 100)).toBeNull();
    expect(parseByteRange("items=0-5", 100)).toBeNull();
    expect(parseByteRange("bytes=5-2", 100)).toBeNull();
  });

  it("parses start-end, open-ended, and suffix forms", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({
      length: 10,
      offset: 0,
    });
    expect(parseByteRange("bytes=90-", 100)).toEqual({
      length: 10,
      offset: 90,
    });
    expect(parseByteRange("bytes=-10", 100)).toEqual({
      length: 10,
      offset: 90,
    });
  });

  it("clamps an end past the file to the last byte", () => {
    expect(parseByteRange("bytes=95-200", 100)).toEqual({
      length: 5,
      offset: 95,
    });
    expect(parseByteRange("bytes=-500", 100)).toEqual({
      length: 100,
      offset: 0,
    });
  });

  it("flags ranges past the end as unsatisfiable", () => {
    expect(parseByteRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=150-160", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-0", 100)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=0-", 0)).toBe("unsatisfiable");
  });
});

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks.map((c) => new TextDecoder().decode(c)).join("");
}

function chunkedStream(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

describe("workspaceStreamForHandle DO-fallback range slicing", () => {
  // Inline files (no r2Key) can't use R2's native ranged reads — the
  // full DO stream is windowed instead. The fake bucket never matches.
  const bucket = { get: async () => null } as unknown as R2Bucket;
  const handle: WorkspaceFileHandle = {
    size: 26,
    mimeType: null,
    updatedAt: 1,
    r2Key: null,
  };

  it("slices offset+length across chunk boundaries", async () => {
    const stub = {
      readFileStream: async () =>
        chunkedStream(["abcdefghij", "klmnopqrst", "uvwxyz"]),
    };
    const stream = await workspaceStreamForHandle(bucket, stub, "/f", handle, {
      length: 10,
      offset: 8,
    });
    expect(await readAll(stream!)).toBe("ijklmnopqr");
  });

  it("returns the suffix window", async () => {
    const stub = {
      readFileStream: async () =>
        chunkedStream(["abcdefghij", "klmnopqrst", "uvwxyz"]),
    };
    const stream = await workspaceStreamForHandle(bucket, stub, "/f", handle, {
      length: 6,
      offset: 20,
    });
    expect(await readAll(stream!)).toBe("uvwxyz");
  });

  it("returns the full stream when no range is requested", async () => {
    const stub = {
      readFileStream: async () => chunkedStream(["abc", "def"]),
    };
    const stream = await workspaceStreamForHandle(bucket, stub, "/f", handle);
    expect(await readAll(stream!)).toBe("abcdef");
  });
});
