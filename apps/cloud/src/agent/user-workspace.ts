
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




  private _workspace: Workspace | null = null;
  private shareCriticalQueue: Promise<void> = Promise.resolve();

  private get workspace(): Workspace {
    if (!this._workspace) {
      this._workspace = new Workspace({
        sql: this.ctx.storage.sql,
        r2: this.env.liaoran_artifacts,
        r2Prefix: userR2Prefix(this.name),
        name: () => `user:${this.name}`,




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






  async readFile(path: string): Promise<string | null> {
    return this.workspace.readFile(path);
  }

  async readFileBytes(path: string): Promise<Uint8Array | null> {
    return this.workspace.readFileBytes(path);
  }


  async readFileStream(
    path: string,
  ): Promise<ReadableStream<Uint8Array> | null> {
    return this.workspace.readFileStream(path);
  }


  async fileHandle(path: string): Promise<{
    size: number;
    mimeType: string | null;
    updatedAt: number;
    r2Key: string | null;
  } | null> {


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

  async shareableFileHandle(path: string): Promise<{
    size: number;
    mimeType: string | null;
    updatedAt: number;
    r2Key: string | null;
    revision: string;
  } | null> {
    return this.runShareCritical(async () => {
      const normalizedPath = normalizeWorkspacePath(path);
      const stat = await this.workspace.lstat(normalizedPath).catch(() => null);
      if (!stat || stat.type !== "file") return null;
      const handle = await this.fileHandle(normalizedPath);
      if (!handle) return null;
      return {
        ...handle,
        revision: this.getOrCreateShareRevision(normalizedPath),
      };
    });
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
    await this.runShareCritical(async () => {
      const target = await this.resolveStreamWriteTarget(
        normalizeWorkspacePath(path),
      );
      await this.withShareRevocation(
        () => this.revokeFileShares(target),
        () => this.workspace.writeFile(path, content, mimeType),
      );
    });
    this.refreshUsageSnapshotSoon();
  }

  async writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFileBytes");
    await this.assertWriteAllowed(path, data.byteLength);
    await this.runShareCritical(async () => {
      const target = await this.resolveStreamWriteTarget(
        normalizeWorkspacePath(path),
      );
      await this.withShareRevocation(
        () => this.revokeFileShares(target),
        () => this.workspace.writeFileBytes(path, data, mimeType),
      );
    });
    this.refreshUsageSnapshotSoon();
  }







  async writeFileStream(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType?: string,
    declaredBytes?: number,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFileStream");




    if (typeof declaredBytes !== "number") {
      throw new Error("writeFileStream requires a byte length.");
    }
    await this.runShareCritical(async () => {
      const target = await this.resolveUploadTarget(path);
      await this.assertWriteAllowed(target, declaredBytes);
      await this.withShareRevocation(
        () => this.revokeFileShares(target),
        () => this.putFileStreamToR2(target, stream, mimeType, declaredBytes),
      );
    });
    this.refreshUsageSnapshotSoon();
  }


  private async resolveUploadTarget(path: string): Promise<string> {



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


  private async putFileStreamToR2(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType: string | undefined,
    size: number,
  ): Promise<void> {
    const mime = mimeType || "application/octet-stream";

    await this.workspace.mkdir(parentDirForUploadPath(path), {
      recursive: true,
    });

    const key = `${userR2Prefix(this.name)}/default${path}`;



    const existing = this.readShellRow(path);
    const fixed = new FixedLengthStream(size);
    const pumped = stream.pipeTo(fixed.writable);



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
    await this.runShareCritical(async () => {
      const target = await this.resolveStreamWriteTarget(
        normalizeWorkspacePath(path),
      );
      await this.withShareRevocation(
        () => this.revokeFileShares(target),
        () => this.workspace.appendFile(path, content, mimeType),
      );
    });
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
    await this.runShareCritical(() =>
      this.withShareRevocation(
        () => this.revokeFileShares(path, true),
        () => this.workspace.rm(path, opts),
      ),
    );
    this.refreshUsageSnapshotSoon();
  }

  async cp(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    assertAbsolutePath(src, "cp");
    assertAbsolutePath(dest, "cp");
    await this.runShareCritical(async () => {
      const sourceStat = await this.workspace.lstat(src);
      if (sourceStat?.type === "directory" && !opts?.recursive) {
        await this.workspace.cp(src, dest, opts);
        return;
      }
      const symlinkTargets = await this.copySymlinkTargets(src, dest);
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
      await this.withShareRevocation(
        () => this.revokeCopyDestinations(dest, symlinkTargets),
        () => this.workspace.cp(src, dest, opts),
      );
    });
    this.refreshUsageSnapshotSoon();
  }

  async mv(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    assertAbsolutePath(src, "mv");
    assertAbsolutePath(dest, "mv");
    await this.runShareCritical(async () => {
      const sourceStat = await this.workspace.lstat(src);
      if (sourceStat?.type === "directory" && opts?.recursive === false) {
        await this.workspace.mv(src, dest, opts);
        return;
      }
      const symlinkTargets =
        sourceStat?.type === "directory"
          ? await this.copySymlinkTargets(src, dest)
          : [];
      const revoke = async () => {
        await Promise.all([
          this.revokeFileShares(src, true),
          this.revokeCopyDestinations(dest, symlinkTargets),
        ]);
      };
      await this.withShareRevocation(revoke, () =>
        this.workspace.mv(src, dest, opts),
      );
    });
    this.refreshUsageSnapshotSoon();
  }

  async glob(pattern: string) {
    return this.workspace.glob(pattern);
  }

  async symlink(target: string, linkPath: string): Promise<void> {
    assertAbsolutePath(linkPath, "symlink");
    await this.runShareCritical(() =>
      this.withShareRevocation(
        () => this.revokeFileShares(linkPath, true),
        () => this.workspace.symlink(target, linkPath),
      ),
    );
  }

  async readlink(path: string): Promise<string> {
    return this.workspace.readlink(path);
  }

  async getWorkspaceInfo() {
    return this.workspace.getWorkspaceInfo();
  }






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




  async wipe(): Promise<{ wiped: true }> {
    return this.runShareCritical(async () => {
      log.info("UserWorkspace", "wipe", { userId: this.name });
      await this.revokeFileShares("/", true);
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
    });
  }

  private async revokeFileShares(
    path: string,
    includeDescendants = false,
  ): Promise<void> {
    const normalizedPath = normalizeWorkspacePath(path);
    this.invalidateShareRevisions(normalizedPath, includeDescendants);
    const userData = this.env.UserData.get(
      this.env.UserData.idFromName(this.name),
    );
    await userData.revokeWorkspaceFileShares({
      path: normalizedPath,
      includeDescendants,
    });
  }

  private async withShareRevocation(
    revoke: () => Promise<void>,
    mutate: () => Promise<void>,
  ): Promise<void> {
    await revoke();
    try {
      await mutate();
    } finally {
      await revoke();
    }
  }

  private runShareCritical<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.shareCriticalQueue.then(operation, operation);
    this.shareCriticalQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async revokeCopyDestinations(
    dest: string,
    symlinkTargets: string[],
  ): Promise<void> {
    await this.revokeFileShares(dest, true);
    await Promise.all(
      symlinkTargets.map((path) => this.revokeFileShares(path)),
    );
  }

  private async copySymlinkTargets(
    src: string,
    dest: string,
  ): Promise<string[]> {
    const source = await this.workspace.lstat(src);
    if (!source) return [];
    if (source.type === "file") {
      const target = await this.workspace.lstat(dest);
      if (target?.type !== "symlink") return [];
      return [
        await this.resolveStreamWriteTarget(normalizeWorkspacePath(dest)),
      ];
    }
    if (source.type !== "directory") return [];
    const targets = await Promise.all(
      (await this.workspace.readDir(src)).map((entry) =>
        this.copySymlinkTargets(entry.path, `${dest}/${entry.name}`),
      ),
    );
    return [...new Set(targets.flat())];
  }

  private ensureShareRevisionTable(): void {
    this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS workspace_file_share_revisions (
      path TEXT PRIMARY KEY NOT NULL,
      revision TEXT NOT NULL
    )`);
  }

  private getOrCreateShareRevision(path: string): string {
    this.ensureShareRevisionTable();
    const existing = this.ctx.storage.sql
      .exec<{ revision: string }>(
        "SELECT revision FROM workspace_file_share_revisions WHERE path = ?",
        path,
      )
      .toArray()[0]?.revision;
    if (existing) return existing;
    const revision = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      "INSERT INTO workspace_file_share_revisions (path, revision) VALUES (?, ?)",
      path,
      revision,
    );
    return revision;
  }

  private invalidateShareRevisions(
    path: string,
    includeDescendants: boolean,
  ): void {
    this.ensureShareRevisionTable();
    if (!includeDescendants) {
      this.ctx.storage.sql.exec(
        "DELETE FROM workspace_file_share_revisions WHERE path = ?",
        path,
      );
      return;
    }
    const prefix = path === "/" ? "/" : `${path}/`;
    this.ctx.storage.sql.exec(
      `DELETE FROM workspace_file_share_revisions
       WHERE path = ? OR substr(path, 1, ?) = ?`,
      path,
      prefix.length,
      prefix,
    );
  }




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
