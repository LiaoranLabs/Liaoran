import { describe, expect, it, vi } from "vitest";

import { UserWorkspace } from "../src/agent/user-workspace";

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.close();
    },
  });
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function streamWriteSubject(links: Record<string, string> = {}): {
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
    workspaceMutationQueue: { value: Promise.resolve(), writable: true },
    assertWriteAllowed: { value: assertWriteAllowed },
    putFileStreamToR2: { value: putFileStreamToR2 },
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
    expect(assertWriteAllowed).toHaveBeenCalledWith("/files/original.bin", 4);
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

  it("keeps quota and R2 work ahead of a concurrent wipe", async () => {
    const quotaStarted = deferred();
    const quotaGate = deferred();
    const r2Started = deferred();
    const r2Gate = deferred();
    const events: string[] = [];
    const list = vi.fn(async () => {
      events.push("wipe:list");
      return { objects: [], truncated: false };
    });
    const deleteAll = vi.fn(async () => {
      events.push("wipe:delete-all");
    });
    const subject = Object.create(UserWorkspace.prototype) as UserWorkspace;

    Object.defineProperties(subject, {
      workspace: { value: { lstat: vi.fn(async () => null) } },
      workspaceMutationQueue: { value: Promise.resolve(), writable: true },
      assertWriteAllowed: {
        value: vi.fn(async () => {
          events.push("quota:start");
          quotaStarted.resolve();
          await quotaGate.promise;
          events.push("quota:end");
        }),
      },
      putFileStreamToR2: {
        value: vi.fn(async () => {
          events.push("r2:start");
          r2Started.resolve();
          await r2Gate.promise;
          events.push("r2:end");
        }),
      },
      refreshUsageSnapshotSoon: { value: vi.fn() },
      env: {
        value: {
          liaoran_artifacts: { list, delete: vi.fn(async () => {}) },
        },
      },
      ctx: { value: { storage: { deleteAll } } },
      name: { value: "user-1" },
    });

    const upload = subject.writeFileStream(
      "/report.bin",
      emptyStream(),
      "application/octet-stream",
      4,
    );
    await quotaStarted.promise;
    const wipe = subject.wipe();

    await Promise.resolve();
    expect(events).toEqual(["quota:start"]);
    expect(list).not.toHaveBeenCalled();

    quotaGate.resolve();
    await r2Started.promise;
    expect(events).toEqual(["quota:start", "quota:end", "r2:start"]);
    expect(list).not.toHaveBeenCalled();

    r2Gate.resolve();
    await Promise.all([upload, wipe]);
    expect(events).toEqual([
      "quota:start",
      "quota:end",
      "r2:start",
      "r2:end",
      "wipe:list",
      "wipe:delete-all",
    ]);
  });

  it("continues with the next mutation after a queued operation fails", async () => {
    const error = new Error("quota unavailable");
    const { subject, assertWriteAllowed, putFileStreamToR2 } =
      streamWriteSubject();
    assertWriteAllowed.mockRejectedValueOnce(error).mockResolvedValueOnce();

    await expect(
      subject.writeFileStream("/first.bin", emptyStream(), undefined, 1),
    ).rejects.toBe(error);
    await subject.writeFileStream("/second.bin", emptyStream(), undefined, 2);

    expect(assertWriteAllowed).toHaveBeenCalledTimes(2);
    expect(putFileStreamToR2).toHaveBeenCalledOnce();
    expect(putFileStreamToR2).toHaveBeenCalledWith(
      "/second.bin",
      expect.any(ReadableStream),
      undefined,
      2,
    );
  });
});

describe("UserWorkspace mutation queue", () => {
  it("finishes a queued mkdir before a concurrent wipe", async () => {
    const mkdirStarted = deferred();
    const mkdirGate = deferred();
    const events: string[] = [];
    const mkdir = vi.fn(async () => {
      events.push("mkdir:start");
      mkdirStarted.resolve();
      await mkdirGate.promise;
      events.push("mkdir:end");
    });
    const list = vi.fn(async () => {
      events.push("wipe:list");
      return { objects: [], truncated: false };
    });
    const deleteAll = vi.fn(async () => {
      events.push("wipe:delete-all");
    });
    const subject = Object.create(UserWorkspace.prototype) as UserWorkspace;

    Object.defineProperties(subject, {
      workspace: { value: { mkdir } },
      workspaceMutationQueue: { value: Promise.resolve(), writable: true },
      env: {
        value: {
          liaoran_artifacts: { list, delete: vi.fn(async () => {}) },
        },
      },
      ctx: { value: { storage: { deleteAll } } },
      name: { value: "user-1" },
    });

    const creating = subject.mkdir("/reports", { recursive: true });
    await mkdirStarted.promise;
    const wipe = subject.wipe();

    await Promise.resolve();
    expect(events).toEqual(["mkdir:start"]);
    expect(list).not.toHaveBeenCalled();

    mkdirGate.resolve();
    await Promise.all([creating, wipe]);
    expect(events).toEqual([
      "mkdir:start",
      "mkdir:end",
      "wipe:list",
      "wipe:delete-all",
    ]);
    expect(mkdir).toHaveBeenCalledWith("/reports", { recursive: true });
  });
});
