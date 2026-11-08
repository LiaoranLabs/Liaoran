import type { Workspace } from "@cloudflare/computer";
import { resolveFilePreviewMimeType } from "@liaoran/shared/files/preview-mime";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import type { WorkspaceByteRange } from "../lib/workspace-file-stream.ts";
import {
  normalizeWorkspacePath,
  parentDirForUploadPath,
} from "../lib/workspace-upload-path.ts";

export interface WorkspaceEntry {
  path: string;
  name: string;
  type: "file" | "directory" | "symlink";
  mimeType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  target?: string;
}

export interface WorkspaceChangeEvent {
  type: "create" | "update" | "delete";
  path: string;
  entryType: WorkspaceEntry["type"];
}

type NativeFiles = Pick<Workspace, "fs" | "db">;
type FileMeta = { mimeType?: string; createdAt?: number };

const metaKey = (inode: number) => `workspace:file:${inode}`;

export function isNotFound(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function declaredLengthStream(
  stream: ReadableStream<Uint8Array>,
  declaredBytes: number,
) {
  let received = 0;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > declaredBytes)
          throw new Error("Stream exceeds declared length");
        controller.enqueue(chunk);
      },
      flush() {
        if (received !== declaredBytes)
          throw new Error("Stream length mismatch");
      },
    }),
  );
}

export class WorkspaceFiles {
  private readonly native: NativeFiles;
  private readonly storage: DurableObjectStorage;

  constructor(native: NativeFiles, storage: DurableObjectStorage) {
    this.native = native;
    this.storage = storage;
  }

  private async entry(
    path: string,
    follow: boolean,
  ): Promise<WorkspaceEntry | null> {
    path = normalizeWorkspacePath(path);
    try {
      const stat = await this.native.fs[follow ? "stat" : "lstat"](path);
      const metadata = await this.storage.get<FileMeta>(metaKey(stat.inode));
      return {
        path,
        name: path.split("/").at(-1) ?? "",
        type: stat.isSymbolicLink
          ? "symlink"
          : stat.isDirectory
            ? "directory"
            : "file",
        mimeType: resolveFilePreviewMimeType(path, metadata?.mimeType),
        size: stat.size,
        createdAt: metadata?.createdAt ?? stat.mtime / 1000,
        updatedAt: stat.mtime / 1000,
        ...(stat.isSymbolicLink
          ? { target: await this.native.fs.readlink(path) }
          : {}),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  stat(path: string) {
    return this.entry(path, true);
  }
  lstat(path: string) {
    return this.entry(path, false);
  }
  async exists(path: string) {
    return (await this.stat(path)) !== null;
  }

  async readFileStream(
    path: string,
    range?: WorkspaceByteRange,
  ): Promise<ReadableStream<Uint8Array> | null> {
    try {
      return await this.native.fs.readFile(normalizeWorkspacePath(path), {
        byteOffset: range?.offset,
        byteLength: range?.length,
      });
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async readFile(path: string): Promise<string | null> {
    const stream = await this.readFileStream(path);
    return stream ? new Response(stream).text() : null;
  }

  async readFileBytes(path: string): Promise<Uint8Array | null> {
    const stream = await this.readFileStream(path);
    return stream
      ? new Uint8Array(await new Response(stream).arrayBuffer())
      : null;
  }

  private async rememberMetadata(path: string, mimeType?: string) {
    const stat = await this.native.fs.stat(path);
    const key = metaKey(stat.inode);
    const previous = await this.storage.get<FileMeta>(key);
    if (previous && (!mimeType || mimeType === previous.mimeType)) return;
    await this.storage.put(key, {
      mimeType:
        mimeType ??
        previous?.mimeType ??
        resolveFilePreviewMimeType(path, null),
      createdAt: previous?.createdAt ?? stat.mtime / 1000,
    });
  }

  async writeContent(
    path: string,
    content: Parameters<Workspace["fs"]["writeFile"]>[1],
    mimeType?: string,
    options?: Parameters<Workspace["fs"]["writeFile"]>[2],
  ) {
    path = normalizeWorkspacePath(path);
    try {
      await this.mkdir(parentDirForUploadPath(path), { recursive: true });
      await this.native.fs.writeFile(path, content, options);
      await this.rememberMetadata(path, mimeType);
    } catch (error) {
      if (content instanceof ReadableStream && !content.locked)
        await content.cancel(error).catch(() => {});
      throw error;
    }
  }

  writeFile(path: string, content: string, mimeType?: string) {
    return this.writeContent(path, content, mimeType);
  }

  writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ) {
    return this.writeContent(
      path,
      data instanceof Uint8Array ? data : new Uint8Array(data),
      mimeType,
    );
  }

  async writeFileStream(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType?: string,
    declaredBytes?: number,
  ) {
    if (
      declaredBytes !== undefined &&
      (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0)
    )
      throw new Error("Invalid stream length");
    await this.writeContent(
      path,
      declaredBytes === undefined
        ? stream
        : declaredLengthStream(stream, declaredBytes),
      mimeType,
    );
  }

  async appendFile(path: string, content: string, mimeType?: string) {
    const previous = await this.readFileStream(path);
    const reader = previous?.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (reader) {
          const next = await reader.read();
          if (!next.done) {
            controller.enqueue(next.value);
            return;
          }
          reader.releaseLock();
        }
        controller.enqueue(new TextEncoder().encode(content));
        controller.close();
      },
      async cancel(reason) {
        if (reader) {
          await reader.cancel(reason);
          reader.releaseLock();
        }
      },
    });
    await this.writeContent(path, stream, mimeType);
  }

  async mkdir(path: string, options?: { recursive?: boolean }) {
    path = normalizeWorkspacePath(path);
    if (
      options?.recursive &&
      (await this.native.fs.stat(path).then(
        (stat) => stat.isDirectory,
        (error: unknown) => {
          if (isNotFound(error)) return false;
          throw error;
        },
      ))
    )
      return;
    await this.native.fs.mkdir(path, options);
  }
  async rm(path: string, options?: { recursive?: boolean; force?: boolean }) {
    path = normalizeWorkspacePath(path);
    const entries = [path];
    if (options?.recursive && (await this.lstat(path))?.type === "directory") {
      entries.push(
        ...(await this.native.fs.find(path)).map((entry) => entry.path),
      );
    }
    const keys = await Promise.all(
      entries.map(async (entry) => {
        try {
          return metaKey((await this.native.fs.lstat(entry)).inode);
        } catch (error) {
          if (isNotFound(error)) return null;
          throw error;
        }
      }),
    );
    await this.native.fs.rm(path, options);
    const existing = keys.filter((key): key is string => key !== null);
    for (let offset = 0; offset < existing.length; offset += 128)
      await this.storage.delete(existing.slice(offset, offset + 128));
  }
  async mv(source: string, destination: string) {
    source = normalizeWorkspacePath(source);
    destination = normalizeWorkspacePath(destination);
    const from = await this.native.fs.lstat(source);
    const previous = await this.native.fs
      .lstat(destination)
      .catch((error: unknown) => {
        if (isNotFound(error)) return null;
        throw error;
      });
    await this.native.fs.rename(source, destination);
    if (previous && previous.inode !== from.inode)
      await this.storage.delete(metaKey(previous.inode));
  }
  symlink(target: string, path: string) {
    return this.native.fs.symlink(
      target.startsWith("/") ? normalizeWorkspacePath(target) : target,
      normalizeWorkspacePath(path),
    );
  }
  readlink(path: string) {
    return this.native.fs.readlink(normalizeWorkspacePath(path));
  }

  async readDir(
    path = "/",
    options?: { limit?: number; offset?: number },
  ): Promise<WorkspaceEntry[]> {
    path = normalizeWorkspacePath(path);
    const entries = await this.native.fs
      .readdir(path, options)
      .catch((error: unknown) => {
        if (path === WORKSPACE_ROOT && isNotFound(error)) return [];
        throw error;
      });
    const found = await Promise.all(
      entries.map((entry) =>
        this.lstat(`${path.replace(/\/$/, "")}/${entry.name}`),
      ),
    );
    return found.filter((entry): entry is WorkspaceEntry => entry !== null);
  }

  async glob(pattern: string): Promise<WorkspaceEntry[]> {
    const entries = await this.native.fs.find(
      WORKSPACE_ROOT,
      (pattern.startsWith(`${WORKSPACE_ROOT}/`)
        ? pattern.slice(WORKSPACE_ROOT.length + 1)
        : pattern
      ).replace(/^\//, ""),
    );
    const found = await Promise.all(
      entries.map((entry) => this.lstat(entry.path)),
    );
    return found.filter((entry): entry is WorkspaceEntry => entry !== null);
  }

  async cp(
    source: string,
    destination: string,
    options?: { recursive?: boolean },
  ): Promise<void> {
    const entry = await this.lstat(source);
    if (!entry) throw new Error(`ENOENT: ${source}`);
    const from = normalizeWorkspacePath(source);
    const to = normalizeWorkspacePath(destination);
    if (from === WORKSPACE_ROOT || from === to || to.startsWith(`${from}/`))
      throw new Error("Cannot copy a path into itself");
    await this.mkdir(parentDirForUploadPath(to), { recursive: true });
    if (entry.type === "directory") {
      if (!options?.recursive) throw new Error(`EISDIR: ${source}`);
      const sourceInode = (await this.native.fs.stat(from)).inode;
      const parentInode = (
        await this.native.fs.stat(parentDirForUploadPath(to))
      ).inode;
      const descendant = this.native.db.one(
        "WITH RECURSIVE ancestors(inode) AS (SELECT ? UNION SELECT d.parent_inode FROM vfs_dirents d JOIN ancestors a ON d.child_inode = a.inode) SELECT inode FROM ancestors WHERE inode = ? LIMIT 1",
        parentInode,
        sourceInode,
      );
      if (descendant) throw new Error("Cannot copy a path into itself");
      await this.mkdir(to, { recursive: true });
      for (const child of await this.readDir(from))
        await this.cp(child.path, `${to}/${child.name}`, options);
    } else if (entry.type === "symlink") {
      await this.symlink(entry.target!, to);
    } else {
      const content = await this.native.fs.readFile(from);
      await this.writeContent(to, content, entry.mimeType);
    }
  }

  async getWorkspaceInfo() {
    return this.native.db.one<{
      fileCount: number;
      directoryCount: number;
      totalBytes: number;
    }>(
      "SELECT coalesce(sum(type='file'),0) AS fileCount, coalesce(sum(type='dir'),0) AS directoryCount, coalesce(sum(CASE WHEN type='file' THEN size ELSE 0 END),0) AS totalBytes FROM vfs_nodes WHERE inode = 1 OR inode IN (SELECT child_inode FROM vfs_dirents)",
    )!;
  }
}

export type WorkspaceFileAccess = Omit<WorkspaceFiles, "writeContent">;
