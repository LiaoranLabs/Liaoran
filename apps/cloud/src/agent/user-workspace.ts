/**
 * UserWorkspace — per-user shared filesystem DO. Holds one
 * `@cloudflare/shell` Workspace whose sqlite is the user's source of
 * truth for file metadata, with R2 spillover for bytes above the
 * default inline threshold (1.5 MB).
 *
 * Addressed by `getAgentByName(env.UserWorkspace, userId)`. Stays
 * alive across runs; wiped only when the user themselves is deleted.
 *
 * Path namespace: shell-native. Both the user and the agent see the
 * same absolute paths — there is no UUID layer and no resolver.
 * Each project's directory is whatever its default
 * `project_workspaces.path` row says (typically /projects/<name>/,
 * but the user can rename it anywhere). Anything else (notes,
 * scratch, uploads-by-agent) lives wherever the writer put it. The
 * DO is unaware of project membership — that mapping is held in
 * the user's UserData SQLite via project_workspaces.
 *
 * Concurrency: agent_task DOs RPC in to read/write. Cloudflare DOs
 * are single-threaded per instance; JS event loop interleaves at
 * await boundaries. Sqlite serializes intra-row writes; same-file
 * write races resolve last-writer-wins. Don't run CPU-heavy work
 * inside this DO; offload to one-shot executor DOs if/when that
 * lands.
 */
import {
  Agent,
  type AddMcpServerOptions,
  type MCPServersState,
  type TransportType,
} from "agents";
import { Workspace, type WorkspaceChangeEvent } from "@cloudflare/shell";

import { refreshWorkspaceUsageSnapshotForUser } from "../lib/billing/usage-periods";
import {
  assertCanWriteWorkspaceFile,
  measureWorkspaceCopyQuota,
} from "../lib/billing/workspace-quota";
import { broadcastToUser } from "../lib/broadcast";
import { log } from "../lib/log";
import { purgeR2Prefix } from "../lib/r2-purge";
import {
  normalizeWorkspacePath,
  parentDirForUploadPath,
} from "../lib/workspace-upload-path";
import { assertAbsolutePath } from "./workspace-paths";
import type {
  McpToolCallParams,
  McpToolCallResult,
  McpToolDescriptor,
} from "../lib/agent-tools/mcp";

const TEXT_ENCODER = new TextEncoder();
const MAX_SYMLINK_DEPTH = 40;

// R2 prefix convention for spillover bytes.
function userR2Prefix(userId: string): string {
  return `liaoran-users/${userId}`;
}

export interface UserMcpHeaderInput {
  name: string;
  value: string;
}

export interface UserMcpServerInput {
  name: string;
  url: string;
  callbackHost?: string;
  headers?: UserMcpHeaderInput[];
  transportType?: Extract<TransportType, "auto" | "sse" | "streamable-http">;
}

export interface UserMcpServerView {
  id: string;
  name: string;
  url: string;
  authUrl: string | null;
  state:
    | "authenticating"
    | "connecting"
    | "connected"
    | "discovering"
    | "ready"
    | "failed";
  instructions: string | null;
  error: string | null;
}

export interface UserMcpStateView {
  servers: UserMcpServerView[];
  tools: Array<McpToolDescriptor & { title?: string }>;
  prompts: Array<{ serverId: string; name: string; description?: string }>;
  resources: Array<{ serverId: string; uri: string; name?: string }>;
  resourceTemplates: Array<{ serverId: string; uriTemplate: string; name?: string }>;
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function parseMcpUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("MCP server URL must use http or https.");
  }
  return parsed.toString();
}

function toHeaderRecord(entries: UserMcpHeaderInput[] | undefined): HeadersInit {
  const out: Record<string, string> = {};
  for (const entry of entries ?? []) {
    const name = entry.name.trim();
    const value = entry.value;
    if (!name && !value) continue;
    if (!name || !HEADER_NAME_RE.test(name)) {
      throw new Error(`Invalid MCP header name: ${entry.name}`);
    }
    if (value.length > 8192) {
      throw new Error(`MCP header value is too large: ${name}`);
    }
    out[name] = value;
  }
  return out;
}

export function buildMcpAddServerOptions(
  input: UserMcpServerInput,
): AddMcpServerOptions {
  return {
    callbackHost: input.callbackHost,
    transport: {
      type: input.transportType ?? "auto",
      headers: toHeaderRecord(input.headers),
    },
  };
}

export class UserWorkspace extends Agent<Env> {
  // Lazy init: `this.name` (= userId) is set after construction
  // (resolves via getAgentByName), so the Workspace can't be a
  // class-field initializer that reads name eagerly. The first
  // method call materializes it.
  private _workspace: Workspace | null = null;

  private get workspace(): Workspace {
    if (!this._workspace) {
      this._workspace = new Workspace({
        sql: this.ctx.storage.sql,
        r2: this.env.liaoran_artifacts,
        r2Prefix: userR2Prefix(this.name),
        name: () => `user:${this.name}`,
        // Fire-and-forget WS broadcast on every create / update /
        // delete. waitUntil keeps the DO alive past the synchronous
        // method that triggered the change so the broadcast doesn't
        // get cut off.
        onChange: (event) => {
          this.ctx.waitUntil(this.broadcastChange(event));
        },
      });
    }
    return this._workspace;
  }

  private async assertWriteAllowed(
    path: string,
    incomingBytes: number,
    oldBytesOverride?: number,
    maxIncomingFileBytes?: number,
  ): Promise<void> {
    await assertCanWriteWorkspaceFile({
      env: this.env,
      userId: this.name,
      workspace: this.workspace,
      path,
      incomingBytes,
      oldBytesOverride,
      maxIncomingFileBytes,
    });
  }

  private refreshUsageSnapshotSoon(): void {
    this.ctx.waitUntil(
      refreshWorkspaceUsageSnapshotForUser({
        env: this.env,
        userId: this.name,
        workspace: this.workspace,
      }).catch((err) => {
        log.warn("UserWorkspace", "usage snapshot failed", {
          userId: this.name,
          error: err instanceof Error ? err.message : String(err),
        });
      }),
    );
  }

  onStart(): void {
    this.mcp.configureOAuthCallback({
      successRedirect: "/settings/mcp?mcp=connected",
      errorRedirect: "/settings/mcp?mcp=error",
    });
  }

  // ── Filesystem RPCs ───────────────────────────────────────
  // Mirrors @cloudflare/shell's `WorkspaceFsLike`. Surface kept
  // identical to @cloudflare/shell's WorkspaceFsLike so cross-DO proxies + the
  // agent's SwitchableWorkspace forwarding work unchanged.

  async readFile(path: string): Promise<string | null> {
    return this.workspace.readFile(path);
  }

  async readFileBytes(path: string): Promise<Uint8Array | null> {
    return this.workspace.readFileBytes(path);
  }

  /**
   * Streams a file's bytes instead of returning the whole Uint8Array.
   * readFileBytes serializes the entire file as an RPC return value —
   * anything over the 32 MiB RPC cap fails outright, and large files
   * balloon Worker memory. A ReadableStream rides the RPC transport
   * without either limit. Returns null when the file doesn't exist.
   */
  async readFileStream(
    path: string,
  ): Promise<ReadableStream<Uint8Array> | null> {
    return this.workspace.readFileStream(path);
  }

  /**
   * Metadata-only handle for a file, so callers can move the BYTES
   * outside this DO: an R2-backed file returns its `r2Key` and the
   * caller reads the object straight from the bucket binding — this
   * single-threaded DO serves a millisecond metadata call instead of
   * being pinned for a whole download ("DO for metadata, blobs read
   * directly" — the pattern R2 itself uses internally). `r2Key: null`
   * = inline (sqlite) or symlink-reached content; fall back to
   * readFileStream. Null = not found / not a regular file at `path`.
   *
   * Reads shell's own row (same coupling as putFileStreamToR2 — the
   * schema/key formula is pinned with the dependency). Symlinks keep
   * the DO path: stat() resolves them but the row at `path` is the
   * link, and re-implementing resolution here isn't worth it.
   */
  async fileHandle(path: string): Promise<{
    size: number;
    mimeType: string | null;
    updatedAt: number;
    r2Key: string | null;
  } | null> {
    // stat first: normalizes, resolves symlinks, and (via ensureInit)
    // guarantees the shell table exists before the raw query below.
    const stat = await this.workspace.stat(path).catch(() => null);
    if (!stat || stat.type !== "file") return null;
    const row = this.readShellRow(normalizeWorkspacePath(path));
    const r2Key =
      row && row.type === "file" && row.storage_backend === "r2" && row.r2_key
        ? row.r2_key
        : null;
    return {
      size: stat.size ?? 0,
      mimeType: stat.mimeType ?? null,
      updatedAt: stat.updatedAt,
      r2Key,
    };
  }

  async writeFile(
    path: string,
    content: string,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFile");
    await this.assertWriteAllowed(
      path,
      TEXT_ENCODER.encode(content).byteLength,
    );
    await this.workspace.writeFile(path, content, mimeType);
    this.refreshUsageSnapshotSoon();
  }

  async writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFileBytes");
    await this.assertWriteAllowed(path, data.byteLength);
    await this.workspace.writeFileBytes(path, data, mimeType);
    this.refreshUsageSnapshotSoon();
  }

  // Streamed write: the caller hands us a ReadableStream (streamed over
  // RPC, so it isn't bound by the 32 MiB RPC-argument limit that
  // writeFileBytes hits on large files), and the workspace spills it to
  // R2. `declaredBytes` (the uploader's Content-Length for this part) is
  // checked against the workspace capacity up front; the usage snapshot
  // reconciles the true size afterwards.
  async writeFileStream(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType?: string,
    declaredBytes?: number,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFileStream");
    // Require a known length. shell.writeFileStream is a fake stream that
    // buffers the whole body into DO memory before writing (OOMs on large
    // uploads) and skips the quota check — never silently fall back to it.
    // The /file/bytes endpoint enforces Content-Length.
    if (typeof declaredBytes !== "number") {
      throw new Error("writeFileStream requires a byte length.");
    }
    const target = await this.resolveUploadTarget(path);
    await this.assertWriteAllowed(target, declaredBytes);
    await this.putFileStreamToR2(target, stream, mimeType, declaredBytes);
    this.refreshUsageSnapshotSoon();
  }

  /** Normalize + follow symlinks + reject root — the write-target
   *  resolution for the streamed R2-backed write path, so the
   *  hand-written row/key always match what shell derives on later
   *  stat/read/rm. */
  private async resolveUploadTarget(path: string): Promise<string> {
    // Normalize up front so the hand-written row/key match the path shell
    // derives on later stat/read/rm — an unnormalized `//a.txt` would
    // otherwise be listed but unopenable/undeletable.
    let target = normalizeWorkspacePath(path);
    if (target === "/") {
      throw new Error("EISDIR: cannot write to root directory");
    }
    target = await this.resolveStreamWriteTarget(target);
    if (target === "/") {
      throw new Error("EISDIR: cannot write to root directory");
    }
    return target;
  }

  /** Match Workspace.writeFileBytes by following a symlink at the target. */
  private async resolveStreamWriteTarget(
    path: string,
    depth = 0,
  ): Promise<string> {
    if (depth > MAX_SYMLINK_DEPTH) {
      throw new Error(`ELOOP: too many levels of symbolic links: ${path}`);
    }
    const stat = await this.workspace.lstat(path);
    if (stat?.type !== "symlink" || !stat.target) return path;

    const target = stat.target.startsWith("/")
      ? normalizeWorkspacePath(stat.target)
      : normalizeWorkspacePath(
          `${parentDirForUploadPath(path)}/${stat.target}`,
        );
    return this.resolveStreamWriteTarget(target, depth + 1);
  }

  /**
   * True streaming write: pipe the body straight to R2 (FixedLengthStream
   * tells R2 the size so nothing buffers) and register the file in shell's
   * own SQLite. Writes exactly the row shell.writeFileBytes writes for an
   * R2-backed file — same key formula (`<r2Prefix>/<namespace><path>`,
   * namespace defaults to "default") and same `cf_workspace_default`
   * schema — so shell reads it back transparently. Couples to shell
   * internals; a schema/key change surfaces as an INSERT failure here.
   */
  private async putFileStreamToR2(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType: string | undefined,
    size: number,
  ): Promise<void> {
    const mime = mimeType || "application/octet-stream";
    // Creates the shell table (ensureInit) + the parent dir row.
    await this.workspace.mkdir(parentDirForUploadPath(path), {
      recursive: true,
    });

    const key = `${userR2Prefix(this.name)}/default${path}`;
    // Read the pre-existing row BEFORE overwriting the object: on an
    // overwrite the deterministic key means the old row already points at
    // `key`, and the failure cleanup in upsertShellR2Row must know that.
    const existing = this.readShellRow(path);
    const fixed = new FixedLengthStream(size);
    const pumped = stream.pipeTo(fixed.writable);
    // If put() rejects first (e.g. the client aborts mid-upload), pumped
    // rejects with nobody awaiting it yet — mark it handled so it can't
    // surface as an unhandled rejection; the await below still rethrows.
    pumped.catch(() => {});
    await this.env.liaoran_artifacts.put(key, fixed.readable, {
      httpMetadata: { contentType: mime },
    });
    await pumped;
    await this.upsertShellR2Row({ path, key, mime, size, existing });
  }

  private readShellRow(
    path: string,
  ):
    | { type: string; storage_backend: string; r2_key: string | null }
    | undefined {
    return this.ctx.storage.sql
      .exec<{ type: string; storage_backend: string; r2_key: string | null }>(
        `SELECT type, storage_backend, r2_key FROM cf_workspace_default
          WHERE path = ?`,
        path,
      )
      .toArray()[0];
  }

  /** Upsert the shell row for an R2-backed file — exactly the row
   *  shell.writeFileBytes writes, so shell reads it back transparently.
   *  Fires the files-changed broadcast (the hand-written INSERT
   *  bypasses shell.emit()). */
  private async upsertShellR2Row(input: {
    path: string;
    key: string;
    mime: string;
    size: number;
    existing?: { storage_backend: string; r2_key: string | null };
  }): Promise<void> {
    const { path, key, mime, size, existing } = input;
    const parent = parentDirForUploadPath(path);
    const name = path.slice(path.lastIndexOf("/") + 1);
    const now = Math.floor(Date.now() / 1000);
    try {
      this.ctx.storage.sql.exec(
        `INSERT INTO cf_workspace_default
           (path, parent_path, name, type, mime_type, size,
            storage_backend, r2_key, content_encoding, content,
            created_at, modified_at)
         VALUES (?, ?, ?, 'file', ?, ?, 'r2', ?, 'base64', NULL, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           mime_type = excluded.mime_type, size = excluded.size,
           storage_backend = 'r2', r2_key = excluded.r2_key,
           content_encoding = 'base64', content = NULL,
           modified_at = excluded.modified_at`,
        path,
        parent,
        name,
        mime,
        size,
        key,
        now,
        now,
      );
    } catch (err) {
      // Compensate only when the key was fresh. On an overwrite of an
      // r2-backed file the (unchanged) old row still points at `key`, so
      // deleting it would destroy the file's only remaining bytes — leave
      // the object; the row's stale size/mime beats an unreadable file.
      if (!(existing?.storage_backend === "r2" && existing.r2_key === key)) {
        await this.env.liaoran_artifacts.delete(key).catch(() => {});
      }
      throw err;
    }
    this.ctx.waitUntil(
      this.broadcastChange({ type: "update", path, entryType: "file" }),
    );
  }

  async appendFile(
    path: string,
    content: string,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "appendFile");
    const stat = await this.workspace.stat(path);
    const oldBytes =
      stat?.type === "file" && Number.isSafeInteger(stat.size)
        ? stat.size
        : 0;
    await this.assertWriteAllowed(
      path,
      oldBytes + TEXT_ENCODER.encode(content).byteLength,
      oldBytes,
    );
    await this.workspace.appendFile(path, content, mimeType);
    this.refreshUsageSnapshotSoon();
  }

  async exists(path: string): Promise<boolean> {
    return this.workspace.exists(path);
  }

  async stat(path: string) {
    return this.workspace.stat(path);
  }

  async lstat(path: string) {
    return this.workspace.lstat(path);
  }

  async mkdir(path: string, opts?: { recursive?: boolean }): Promise<void> {
    assertAbsolutePath(path, "mkdir");
    await this.workspace.mkdir(path, opts);
  }

  async readDir(
    dir?: string,
    opts?: { limit?: number; offset?: number },
  ) {
    return this.workspace.readDir(dir, opts);
  }

  async rm(
    path: string,
    opts?: { recursive?: boolean; force?: boolean },
  ): Promise<void> {
    assertAbsolutePath(path, "rm");
    await this.workspace.rm(path, opts);
    this.refreshUsageSnapshotSoon();
  }

  async cp(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    assertAbsolutePath(src, "cp");
    assertAbsolutePath(dest, "cp");
    const sourceStat = await this.workspace.lstat(src);
    if (sourceStat?.type === "directory" && !opts?.recursive) {
      await this.workspace.cp(src, dest, opts);
      return;
    }
    const sizing = await measureWorkspaceCopyQuota({
      workspace: this.workspace,
      sourcePath: src,
      destinationPath: dest,
    });
    await this.assertWriteAllowed(
      dest,
      sizing.incomingBytes,
      sizing.oldBytes,
      sizing.maxIncomingFileBytes,
    );
    await this.workspace.cp(src, dest, opts);
    this.refreshUsageSnapshotSoon();
  }

  async mv(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    assertAbsolutePath(src, "mv");
    assertAbsolutePath(dest, "mv");
    await this.workspace.mv(src, dest, opts);
    this.refreshUsageSnapshotSoon();
  }

  async glob(pattern: string) {
    return this.workspace.glob(pattern);
  }

  async symlink(target: string, linkPath: string): Promise<void> {
    assertAbsolutePath(linkPath, "symlink");
    await this.workspace.symlink(target, linkPath);
  }

  async readlink(path: string): Promise<string> {
    return this.workspace.readlink(path);
  }

  async getWorkspaceInfo() {
    return this.workspace.getWorkspaceInfo();
  }

  // ── MCP client RPCs ─────────────────────────────────────
  // MCP connections live on the user-level DO so OAuth tokens and
  // discovered tools survive across task runs. LiaoranTaskAgent builds
  // per-turn AI SDK proxy tools that call back into these RPC methods.

  async connectMcpServer(input: UserMcpServerInput) {
    const name = input.name.trim();
    if (!name) throw new Error("MCP server name is required.");
    const url = parseMcpUrl(input.url);
    const result = await this.addMcpServer(
      name,
      url,
      buildMcpAddServerOptions(input),
    );
    return result;
  }

  async removeUserMcpServer(id: string): Promise<{ ok: true }> {
    await this.removeMcpServer(id);
    return { ok: true };
  }

  async refreshMcpServer(id: string): Promise<{ ok: boolean; error?: string }> {
    const result = await this.mcp.discoverIfConnected(id, { timeoutMs: 10_000 });
    if (!result) return { ok: false, error: "MCP server not found." };
    return result.success
      ? { ok: true }
      : { ok: false, error: result.error ?? "MCP discovery failed." };
  }

  async getUserMcpState(): Promise<UserMcpStateView> {
    await this.mcp.waitForConnections({ timeout: 3_000 });
    return toMcpStateView(this.getMcpServers());
  }

  async listReadyMcpTools(): Promise<McpToolDescriptor[]> {
    await this.mcp.waitForConnections({ timeout: 3_000 });
    return this.mcp.listTools({ state: "ready" }).map((tool) => ({
      serverId: tool.serverId,
      name: tool.name,
      description: tool.description,
      title: tool.title ?? tool.annotations?.title,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
    }));
  }

  async callMcpTool(params: McpToolCallParams): Promise<McpToolCallResult> {
    await this.mcp.waitForConnections({ timeout: 3_000 });
    try {
      return (await this.mcp.callTool({
        serverId: params.serverId,
        name: params.name,
        arguments: params.arguments,
      })) as McpToolCallResult;
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }

  // ── Lifecycle ─────────────────────────────────────────────

  /**
   * Hard-tear-down. Purges the R2 prefix and clears DO sqlite.
   * Called from one place: control-DB user deletion. Best-effort R2
   * purge — a partial failure is logged but the sqlite clear still
   * runs so the DO doesn't keep stale indices pointing at orphaned
   * R2 keys.
   */
  async wipe(): Promise<{ wiped: true }> {
    log.info("UserWorkspace", "wipe", { userId: this.name });
    try {
      await purgeR2Prefix(
        this.env.liaoran_artifacts,
        `${userR2Prefix(this.name)}/`,
      );
    } catch (err) {
      log.warn("UserWorkspace", "R2 purge failed", {
        userId: this.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await this.ctx.storage.deleteAll();
    this._workspace = null;
    return { wiped: true };
  }

  // ── onChange dispatcher ───────────────────────────────────

  /**
   * Single broadcast per file event: `workspace.files-changed` with
   * the absolute path. The DO has no D1 access, so it can't translate
   * a path like `/projects/my-app/foo.md` back to a project id without
   * a remote lookup — and the previous `project.files-changed` event
   * existed only to save the frontend that mapping for cache
   * invalidation. Local-first clients broadly invalidate workspace
   * and project-file query keys from this transient event.
   *
   * `broadcastToUser` is best-effort and swallows exceptions
   * internally (see apps/cloud/src/lib/broadcast.ts), so no try/catch
   * needed here.
   */
  private async broadcastChange(event: WorkspaceChangeEvent): Promise<void> {
    await broadcastToUser(this.env.UserData, this.name, {
      type: "workspace.files-changed",
      path: event.path,
      changeType: event.type,
      entryType: event.entryType,
    });
  }
}

function toMcpStateView(state: MCPServersState): UserMcpStateView {
  const servers = Object.entries(state.servers).map(([id, server]) => ({
    id,
    name: server.name,
    url: server.server_url,
    authUrl: server.auth_url,
    state: server.state,
    instructions: server.instructions,
    error: server.error,
  }));
  const tools = state.tools.map((tool) => ({
    serverId: tool.serverId,
    name: tool.name,
    description: tool.description,
    title: tool.title ?? tool.annotations?.title,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
  }));
  const prompts = state.prompts.map((prompt) => ({
    serverId: prompt.serverId,
    name: prompt.name,
    description: prompt.description,
  }));
  const resources = state.resources.map((resource) => ({
    serverId: resource.serverId,
    uri: resource.uri,
    name: resource.name,
  }));
  const resourceTemplates = (
    (
      state as MCPServersState & {
        resourceTemplates?: Array<{
          serverId: string;
          uriTemplate: string;
          name?: string;
        }>;
      }
    ).resourceTemplates ?? []
  ).map((template) => ({
    serverId: template.serverId,
    uriTemplate: template.uriTemplate,
    name: template.name,
  }));
  return { servers, tools, prompts, resources, resourceTemplates };
}
