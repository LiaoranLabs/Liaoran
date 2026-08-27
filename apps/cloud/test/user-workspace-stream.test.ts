import { describe, expect, it, vi } from "vitest";

import { UserWorkspace } from "../src/agent/user-workspace";

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

function streamWriteSubject(
  links: Record<string, string> = {},
): {
  subject: UserWorkspace;
  lstat: ReturnType<typeof vi.fn>;
  assertWriteAllowed: ReturnType<typeof vi.fn>;
  putFileStreamToR2: ReturnType<typeof vi.fn>;
} {
  const lstat = vi.fn(async (path: string) => {
    const target = links[path];
    return target === undefined
      ? null
      : {
          path,
          name: path.slice(path.lastIndexOf("/") + 1),
          type: "symlink" as const,
          mimeType: "text/plain",
          size: 0,
          createdAt: 0,
          updatedAt: 0,
          target,
        };
  });
  const assertWriteAllowed = vi.fn(async () => {});
  const putFileStreamToR2 = vi.fn(async () => {});
  const subject = Object.create(UserWorkspace.prototype) as UserWorkspace;

  Object.defineProperties(subject, {
    workspace: { value: { lstat } },
    shareCriticalQueue: { value: Promise.resolve(), writable: true },
    assertWriteAllowed: { value: assertWriteAllowed },
    putFileStreamToR2: { value: putFileStreamToR2 },
    revokeFileShares: { value: vi.fn(async () => {}) },
    refreshUsageSnapshotSoon: { value: vi.fn() },
  });

  return { subject, lstat, assertWriteAllowed, putFileStreamToR2 };
}

describe("UserWorkspace.writeFileStream", () => {
  it("writes through an existing relative symlink instead of replacing it", async () => {
    const { subject, lstat, assertWriteAllowed, putFileStreamToR2 } =
      streamWriteSubject({
        "/aliases/latest.bin": "../files/original.bin",
      });
    const stream = emptyStream();

    await subject.writeFileStream(
      "/aliases/latest.bin",
      stream,
      "application/octet-stream",
      4,
    );

    expect(lstat).toHaveBeenNthCalledWith(1, "/aliases/latest.bin");
    expect(lstat).toHaveBeenNthCalledWith(2, "/files/original.bin");
    expect(assertWriteAllowed).toHaveBeenCalledWith(
      "/files/original.bin",
      4,
    );
    expect(putFileStreamToR2).toHaveBeenCalledWith(
      "/files/original.bin",
      stream,
      "application/octet-stream",
      4,
    );
  });

  it("rejects a path that normalizes to root before quota or R2 work", async () => {
    const { subject, lstat, assertWriteAllowed, putFileStreamToR2 } =
      streamWriteSubject();

    await expect(
      subject.writeFileStream("/a/..", emptyStream(), undefined, 0),
    ).rejects.toThrow("EISDIR: cannot write to root directory");

    expect(lstat).not.toHaveBeenCalled();
    expect(assertWriteAllowed).not.toHaveBeenCalled();
    expect(putFileStreamToR2).not.toHaveBeenCalled();
  });
});
