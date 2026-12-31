import {
  Agent,
  type AddMcpServerOptions,
  type MCPServersState,
  type TransportType,
} from "agents";
import {
  declaredLengthStream,
  WorkspaceFiles,
  type WorkspaceChangeEvent,
} from "./workspace-files";
import type { WorkspaceByteRange } from "../lib/workspace-file-stream";
import { ProjectContainerBackend } from "./sandbox/backend";
import { waitFor } from "./sandbox/deadline";
import type { SyncProgress, Workspace } from "@cloudflare/computer";

export interface SandboxSyncProgress {
  direction: SyncProgress["direction"];
  fraction: number;
}
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { UserComputer } from "./user-computer";
import {
  getUserSandbox,
  sandboxKeyForUser,
  SANDBOX_SYNC_CLOSED_MESSAGE,
} from "./sandbox/provision";
import { WorkspaceStorage, pullWorkspace } from "./sandbox/workspace";
import {
  SANDBOX_LOCAL_DIR,
  SANDBOX_LOCAL_PATHS,
  SANDBOX_STORE_PATH,
} from "./sandbox/staging";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { resolvePlanQuota } from "../lib/billing/entitlements";
import { BillingLimitError } from "../lib/billing/errors";

import { refreshWorkspaceUsageSnapshotForUser } from "../lib/billing/usage-periods";
import {
  assertCanWriteWorkspaceFile,
  measureWorkspaceCopyQuota,
  quotaFailureMessage,
} from "../lib/billing/workspace-quota";
import { broadcastToUser } from "../lib/broadcast";
import { errorMessage, log } from "../lib/log";
import { assertTenantAvailable } from "../lib/account-state";
import { assertAppToolAccess, type AgentActor } from "./actor";
import { ComposioApps, composioApiKey, type AppFilters } from "../lib/composio";
import { normalizeWorkspacePath } from "../lib/workspace-upload-path";
import { assertAbsolutePath } from "./workspace-paths";
import type {
  McpToolCallParams,
  McpToolCallResult,
  McpToolDescriptor,
} from "../lib/agent-tools/mcp";

const TEXT_ENCODER = new TextEncoder();
const WORKSPACE_DELETION_IN_PROGRESS = "Workspace deletion is in progress";
export const WORKSPACE_RESET_AFTER_WIPE = "Workspace reset after deletion";
const WORKSPACE_RESET_FALLBACK_MS = 30_000;
const LARGE_SYNC_ENTRIES = 5000;
const LARGEST_DIRECTORIES_SQL = `WITH RECURSIVE tree(inode, directory, depth) AS (
  SELECT d.child_inode, '/' || d.name, 1 FROM vfs_dirents d
   WHERE d.parent_inode NOT IN (SELECT child_inode FROM vfs_dirents)
  UNION ALL
  SELECT d.child_inode,
         CASE WHEN t.depth < 3 THEN t.directory || '/' || d.name ELSE t.directory END,
         t.depth + 1
    FROM tree t JOIN vfs_dirents d ON d.parent_inode = t.inode
)
SELECT directory, COUNT(*) AS entries FROM tree WHERE depth >= 3
 GROUP BY directory ORDER BY entries DESC LIMIT 8`;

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
  resourceTemplates: Array<{
    serverId: string;
    uriTemplate: string;
    name?: string;
  }>;
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function isComposioConnect(url: string) {
  const target = URL.parse(url);
  return target?.origin === "https://connect.composio.dev" &&
    target.pathname.replace(/\/+$/, "") === "/mcp";
}

function isCustomMcpServer(id: string, url: string) {
  return id !== "composio" && !isComposioConnect(url);
}

function parseMcpUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("MCP server URL must use http or https.");
  }
  return parsed.toString();
}

function toHeaderRecord(
  entries: UserMcpHeaderInput[] | undefined,
): HeadersInit {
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
  private _computer: UserComputer | null = null;
  private _workspace: WorkspaceFiles | null = null;
  private workspaceMutationQueue: Promise<void> = Promise.resolve();
  private sandboxBackends = new Map<string, ProjectContainerBackend>();
  private sandboxSessions = new Map<string, AbortController>();
  private sandboxSync: Promise<unknown> = Promise.resolve();
  private sandboxProgress = new Set<(sync: SandboxSyncProgress) => unknown>();
  private _workspaceStorage: WorkspaceStorage | null = null;
  private workspaceWipe: Promise<{ wiped: true; wipedAt: string }> | null = null;
  private workspaceResetAt: string | null = null;

  private get workspaceStorage() {
    return (this._workspaceStorage ??= new WorkspaceStorage(this.ctx.storage));
  }

  private sandboxSession(key: string) {
    if (!/^wb-[0-9a-f]{56}$/.test(key)) throw new Error("Invalid sandbox key");
    let session = this.sandboxSessions.get(key);
    if (!session) {
      session = new AbortController();
      this.sandboxSessions.set(key, session);
    }
    return session;
  }

  private sandboxBackend(key: string) {
    let backend = this.sandboxBackends.get(key);
    if (!backend) {
      const signal = this.sandboxSession(key).signal;
      backend = new ProjectContainerBackend({
        id: key,
        name: "sandbox",
        container: () => getUserSandbox(this.env, key),
        workspace: {
          binding: "UserWorkspace",
          id: this.ctx.id.toString(),
          name: this.name,
        },
        egressHost: `${key}.computer.internal`,
        egress: { mode: "direct" },
        ignore: SANDBOX_LOCAL_PATHS,
        containerEnv: {
          MOUNT_IGNORE_PATH: SANDBOX_LOCAL_DIR,
          COMPUTERD_DB: SANDBOX_STORE_PATH,
        },
      }, signal);
      this.sandboxBackends.set(key, backend);
      this._computer = null;
      this._workspace = null;
      this.computer.db.run(
        "DELETE FROM _vfs_sync_operations WHERE backend = ? AND mode = 'pack'",
        key,
      );
    }
    return backend;
  }

  override fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (
      url.pathname === "/api" &&
      url.hostname.endsWith(".computer.internal")
    ) {
      const key = url.hostname.slice(0, -".computer.internal".length);
      const backend = this.sandboxBackends.get(key);
      return backend
        ? backend.handleFetch(request)
        : Promise.resolve(
            new Response("No pending workspace connection", { status: 409 }),
          );
    }
    return super.fetch(request);
  }

  syncSandbox(key: string, deadline?: number, onProgress?: (sync: SandboxSyncProgress) => unknown) {
    if (this.workspaceWipe)
      return Promise.reject(new Error(SANDBOX_SYNC_CLOSED_MESSAGE));
    const signal = this.sandboxSession(key).signal;
    const assertCanSync = () => {
      signal.throwIfAborted();
      if (deadline !== undefined && Date.now() >= deadline)
        throw new Error("Sandbox workspace sync timed out");
    };
    if (onProgress) this.sandboxProgress.add(onProgress);
    const startedAt = Date.now();
    let moved = 0;
    const first: Partial<Record<SyncProgress["direction"], number>> = {};
    const report = (block: SyncProgress) => {
      if (!block.entries && !block.complete) return;
      moved += block.entries;
      const from = first[block.direction] ??= Math.max(0, block.cursor.rev - block.entries);
      const span = block.targetCursor.rev - from;
      const sync: SandboxSyncProgress = {
        direction: block.direction,
        fraction: block.complete || span <= 0
          ? 1
          : Math.min(0.99, (block.cursor.rev - from) / span),
      };
      if (block.entries)
        log.info("UserWorkspace", "sandbox sync block", {
          direction: block.direction,
          entries: block.entries,
          bytes: block.bytes,
          skipped: block.skipped,
          complete: block.complete,
          cursor: block.cursor.rev,
          target: block.targetCursor.rev,
          elapsedMs: Date.now() - startedAt,
        });
      for (const listener of this.sandboxProgress)
        void Promise.resolve().then(() => listener(sync)).catch((error) => {
          this.sandboxProgress.delete(listener);
          log.warn("UserWorkspace", "sandbox progress report failed", {
            error: errorMessage(error),
          });
        });
    };
    const run = this.sandboxSync.then(async () => {
      assertCanSync();
      const [{ entitlement }, backend] = await waitFor(
        Promise.all([
          assertCanUseBillingFeature({
            env: this.env,
            postgres: this.env.HYPERDRIVE,
            userId: this.name,
            feature: "sandbox",
          }),
          this.runWorkspaceMutation(async () => {
            assertCanSync();
            await this.workspace.mkdir(WORKSPACE_ROOT, { recursive: true });
            assertCanSync();
            return this.sandboxBackend(key);
          }),
        ]),
        signal,
      );
      const computer = this.computer;
      const rev = () =>
        computer.db.scalar<number>("SELECT v FROM vfs_meta WHERE k='rev'");
      backend.hold();
      try {
        for await (const block of computer.push(key)) {
          assertCanSync();
          report(block);
        }
        await this.runWorkspaceMutation(async () => {
          assertCanSync();
          const before = rev();
          try {
            await pullWorkspace(
              computer,
              this.workspaceStorage,
              key,
              resolvePlanQuota(this.env, entitlement),
              report,
            );
          } finally {
            if (before !== rev()) {
              this.ctx.waitUntil(
                this.broadcastChange({
                  type: "update",
                  path: WORKSPACE_ROOT,
                  entryType: "directory",
                }),
              );
              this.refreshUsageSnapshotSoon();
            }
          }
        });
      } finally {
        backend.release();
        if (moved >= LARGE_SYNC_ENTRIES)
          log.info("UserWorkspace", "sandbox sync largest directories", {
            entries: moved,
            directories: computer.db.all<{ directory: string; entries: number }>(
              LARGEST_DIRECTORIES_SQL,
            ),
          });
      }
    });
    this.sandboxSync = run
      .catch(() => {})
      .finally(() => onProgress && this.sandboxProgress.delete(onProgress));
    return run;
  }

  async closeSandbox(key: string, cancelPending = false) {
    const session = this.sandboxSessions.get(key);
    const close = async () => {
      if (this.sandboxSessions.get(key) !== session) return;
      const backend = this.sandboxBackends.get(key);
      if (!session && !backend) return;
      session?.abort(new Error(SANDBOX_SYNC_CLOSED_MESSAGE));
      this.sandboxSessions.delete(key);
      this.sandboxBackends.delete(key);
      this._computer = null;
      this._workspace = null;
      await backend?.close();
    };
    if (cancelPending) return close();
    const run = this.sandboxSync.then(close);
    this.sandboxSync = run.catch(() => {});
    return run;
  }

  private get computer(): UserComputer {
    if (!this._computer) {
      this._computer = new UserComputer(
        {
          storage: this.workspaceStorage,
          output: { dir: `${WORKSPACE_ROOT}/.computer/output` },
          backends: [...this.sandboxBackends.values()],
        },
        {
          writeFile: (path, content, options) =>
            this.writeNativeFile(path, content, options),
          mkdir: (path, options) => this.mkdir(path, options),
          rm: (path, options) => this.rm(path, options),
          rename: (source, destination) => this.mv(source, destination),
          symlink: (target, path) => this.symlink(target, path),
          chmod: (path, mode) =>
            this.runWorkspaceMutation(
              () => this.computer.rawFs.chmod(path, mode),
              { type: "update", path, entryType: "file" },
            ),
        },
        () => this.computer.rawFs,
      );
    }
    return this._computer;
  }

  private get workspace(): WorkspaceFiles {
    this._workspace ??= new WorkspaceFiles(
      {
        fs: this.computer.rawFs,
        db: this.computer.db,
      },
      this.ctx.storage,
    );
    return this._workspace;
  }

  async __getWorkspaceStub(): Promise<unknown> {
    if (this.workspaceWipe) throw new Error(WORKSPACE_DELETION_IN_PROGRESS);
    await this.enqueueWorkspaceMutation(() =>
      this.workspace.mkdir(WORKSPACE_ROOT, { recursive: true }),
    );
    await this.computer.ready();
    return this.computer.stub();
  }

  private async assertWriteAllowed(
    path: string,
    incomingBytes: number,
    oldBytesOverride?: number,
    maxIncomingFileBytes?: number,
  ) {
    return assertCanWriteWorkspaceFile({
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
    range?: WorkspaceByteRange,
  ): Promise<ReadableStream<Uint8Array> | null> {
    return this.workspace.readFileStream(path, range);
  }

  private async writeNativeFile(
    path: string,
    content: Parameters<Workspace["fs"]["writeFile"]>[1],
    options?: Parameters<Workspace["fs"]["writeFile"]>[2],
    mimeType?: string,
    declaredBytes?: number,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFile");
    path = normalizeWorkspacePath(path);
    if (path === WORKSPACE_ROOT)
      throw new Error("EISDIR: cannot write to root directory");
    await this.runWorkspaceMutation(
      async () => {
        const files = this.workspace;
        const incoming =
          typeof content === "string"
            ? TEXT_ENCODER.encode(content).byteLength
            : content instanceof Uint8Array
              ? content.byteLength
              : (declaredBytes ?? 0);
        const quota = await this.assertWriteAllowed(path, incoming);
        if (content instanceof ReadableStream) {
          const capacity = Math.max(
            quota.oldBytes,
            quota.quota.workspaceBytes - quota.totalBytes + quota.oldBytes,
          );
          const maximum = Math.min(quota.quota.maxFileBytes, capacity);
          let received = 0;
          const limited = content.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                received += chunk.byteLength;
                if (received > maximum) {
                  const code =
                    maximum === quota.quota.maxFileBytes
                      ? "workspace_file_too_large"
                      : "workspace_capacity_exceeded";
                  throw new BillingLimitError(code, quotaFailureMessage(code));
                }
                controller.enqueue(chunk);
              },
            }),
          );
          content =
            declaredBytes === undefined
              ? limited
              : declaredLengthStream(limited, declaredBytes);
        }
        await files.writeContent(path, content, mimeType, options);
      },
      { type: "update", path, entryType: "file" },
    ).catch(async (error) => {
      if (content instanceof ReadableStream && !content.locked)
        await content.cancel(error).catch(() => {});
      throw error;
    });
  }

  writeFile(path: string, content: string, mimeType?: string) {
    return this.writeNativeFile(path, content, undefined, mimeType);
  }

  writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ) {
    return this.writeNativeFile(
      path,
      data instanceof Uint8Array ? data : new Uint8Array(data),
      undefined,
      mimeType,
    );
  }

  writeFileStream(
    path: string,
    stream: ReadableStream<Uint8Array>,
    mimeType?: string,
    declaredBytes?: number,
  ) {
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes! < 0)
      return Promise.reject(
        new Error("writeFileStream requires a valid byte length."),
      );
    return this.writeNativeFile(
      path,
      stream,
      undefined,
      mimeType,
      declaredBytes,
    );
  }

  async appendFile(
    path: string,
    content: string,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "appendFile");
    path = normalizeWorkspacePath(path);
    await this.runWorkspaceMutation(
      async () => {
        const files = this.workspace;
        const oldBytes = (await files.stat(path))?.size ?? 0;
        await this.assertWriteAllowed(
          path,
          oldBytes + TEXT_ENCODER.encode(content).byteLength,
          oldBytes,
        );
        await files.appendFile(path, content, mimeType);
      },
      { type: "update", path, entryType: "file" },
    );
  }

  async exists(path: string) {
    return this.workspace.exists(path);
  }
  async stat(path: string) {
    return this.workspace.stat(path);
  }
  async lstat(path: string) {
    return this.workspace.lstat(path);
  }
  async readDir(path?: string, options?: { limit?: number; offset?: number }) {
    return this.workspace.readDir(path, options);
  }
  async glob(pattern: string) {
    return this.workspace.glob(pattern);
  }
  async readlink(path: string) {
    return this.workspace.readlink(path);
  }
  async getWorkspaceInfo() {
    return this.workspace.getWorkspaceInfo();
  }

  async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
    assertAbsolutePath(path, "mkdir");
    path = normalizeWorkspacePath(path);
    await this.runWorkspaceMutation(() => this.workspace.mkdir(path, options), {
      type: "create",
      path,
      entryType: "directory",
    });
  }

  async rm(
    path: string,
    options?: { recursive?: boolean; force?: boolean },
  ): Promise<void> {
    assertAbsolutePath(path, "rm");
    path = normalizeWorkspacePath(path);
    if (path === WORKSPACE_ROOT)
      throw new Error("EPERM: cannot remove the workspace root");
    await this.runWorkspaceMutation(
      async () => {
        await this.workspace.rm(path, options);
        const userData = this.env.UserData.get(
          this.env.UserData.idFromName(this.name),
        );
        await userData.removeAttachmentsForWorkspacePath(
          this.name,
          path,
          options?.recursive === true,
        );
      },
      { type: "delete", path, entryType: "file" },
    );
  }

  async cp(
    source: string,
    destination: string,
    options?: { recursive?: boolean },
  ): Promise<void> {
    assertAbsolutePath(source, "cp");
    assertAbsolutePath(destination, "cp");
    source = normalizeWorkspacePath(source);
    destination = normalizeWorkspacePath(destination);
    await this.runWorkspaceMutation(
      async () => {
        const files = this.workspace;
        const sizing = await measureWorkspaceCopyQuota({
          workspace: files,
          sourcePath: source,
          destinationPath: destination,
        });
        await this.assertWriteAllowed(
          destination,
          sizing.incomingBytes,
          sizing.oldBytes,
          sizing.maxIncomingFileBytes,
        );
        await files.cp(source, destination, options);
      },
      { type: "update", path: destination, entryType: "file" },
    );
  }

  async mv(source: string, destination: string): Promise<void> {
    assertAbsolutePath(source, "mv");
    assertAbsolutePath(destination, "mv");
    source = normalizeWorkspacePath(source);
    destination = normalizeWorkspacePath(destination);
    if (source === WORKSPACE_ROOT || destination === WORKSPACE_ROOT)
      throw new Error("EPERM: cannot rename the workspace root");
    await this.runWorkspaceMutation(
      () => this.workspace.mv(source, destination),
      { type: "update", path: destination, entryType: "file" },
    );
  }

  async symlink(target: string, path: string): Promise<void> {
    assertAbsolutePath(path, "symlink");
    path = normalizeWorkspacePath(path);
    await this.runWorkspaceMutation(
      () => this.workspace.symlink(target, path),
      { type: "create", path, entryType: "symlink" },
    );
  }

  private _apps?: ComposioApps;

  private get apps() {
    const key = composioApiKey(this.env);
    if (!key) throw new Error("Apps are unavailable");
    return this._apps ??= new ComposioApps(this.name, key, this.ctx.storage);
  }

  appDirectory(filters: AppFilters) {
    return this.apps.directory(filters);
  }

  appActions(slug: string, filters: AppFilters) {
    return this.apps.actions(slug, filters);
  }

  connectApp(slug: string, callbackUrl: string) {
    return this.apps.connect(slug, callbackUrl);
  }

  disconnectApp(slug: string, accountId: string) {
    return this.apps.disconnect(slug, accountId);
  }

  async connectMcpServer(input: UserMcpServerInput) {
    const name = input.name.trim();
    if (!name) throw new Error("MCP server name is required.");
    const url = parseMcpUrl(input.url);
    if (isComposioConnect(url))
      throw new Error("Connect Composio apps in Settings → Apps.");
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
    const result = await this.mcp.discoverIfConnected(id, {
      timeoutMs: 10_000,
    });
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
    const [apps] = await Promise.all([
      composioApiKey(this.env)
        ? this.apps.listTools().catch(() => {
            log.warn("UserWorkspace", "App tool discovery failed");
            return [];
          })
        : [],
      this.mcp.waitForConnections({ timeout: 3_000 }),
    ]);
    const serverIds = this.mcp.listServers()
      .filter((server) => isCustomMcpServer(server.id, server.server_url))
      .map((server) => server.id);
    const custom = this.mcp.listTools({ state: "ready", serverId: serverIds }).map(toMcpTool);
    return [...custom, ...apps];
  }

  async callMcpTool(params: McpToolCallParams, actor?: AgentActor): Promise<McpToolCallResult> {
    if (params.serverId === "composio") {
      await assertAppToolAccess(this.env.HYPERDRIVE, this.name, actor);
      try {
        return await this.apps.callTool(params);
      } catch {
        return {
          isError: true,
          content: [{
            type: "text",
            text: "App request failed. Check Settings → Apps. Verify the outcome before repeating any action.",
          }],
        };
      }
    }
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

  wipe({ restart = false } = {}): Promise<{ wiped: true; wipedAt: string }> {
    this.workspaceWipe ??= this.wipeStorage(restart).finally(() => {
      if (!this.workspaceResetAt) this.workspaceWipe = null;
    });
    return this.workspaceWipe;
  }

  resetAfterWipe(wipedAt: string): void {
    if (this.workspaceResetAt === wipedAt)
      this.ctx.abort(WORKSPACE_RESET_AFTER_WIPE, { retryAlarm: false });
  }

  private async wipeStorage(restart: boolean) {
    if (restart) {
      await Promise.all(
        [...this.sandboxSessions.keys()].map((key) => this.closeSandbox(key, true)),
      );
      const sandboxKey = await sandboxKeyForUser(this.name);
      await getUserSandbox(this.env, sandboxKey).destroy(true);
    }

    await this.sandboxSync;
    return this.enqueueWorkspaceMutation(async () => {
      log.info("UserWorkspace", "wipe", { userId: this.name });
      await Promise.all(
        [...this.sandboxBackends.values()].map((backend) => backend.close()),
      );
      await this._computer?.close();
      this.sandboxBackends.clear();
      this.sandboxSessions.clear();
      this._workspace = null;
      this._computer = null;
      this._workspaceStorage = null;
      this._apps = undefined;
      if (restart) {
        await this.lifecycle.disableAlarms();
        await this.lifecycle.dispose();
      }
      await this.ctx.storage.deleteAll();
      const wipedAt = new Date().toISOString();
      if (restart) {
        this.workspaceResetAt = wipedAt;
        setTimeout(() => this.resetAfterWipe(wipedAt), WORKSPACE_RESET_FALLBACK_MS);
      }
      return { wiped: true as const, wipedAt };
    });
  }

  async purgeForAccountDeletion(userId: string): Promise<void> {
    if (this.name !== userId) throw new Error("Invalid workspace owner");
    if (composioApiKey(this.env)) await this.apps.purge();
    await this.lifecycle.disableAlarms();
    for (const socket of this.ctx.getWebSockets())
      socket.close(1000, "Account deleted");
    await this.lifecycle.dispose();
    await this.wipe();
  }

  private runWorkspaceMutation<T>(
    operation: () => Promise<T>,
    change?: WorkspaceChangeEvent,
  ): Promise<T> {
    if (this.workspaceWipe)
      return Promise.reject(new Error(WORKSPACE_DELETION_IN_PROGRESS));
    return this.enqueueWorkspaceMutation(async () => {
      await assertTenantAvailable(this.env.HYPERDRIVE, this.name);
      const result = await operation();
      if (change) {
        this.ctx.waitUntil(this.broadcastChange(change));
        if (change.entryType !== "directory") this.refreshUsageSnapshotSoon();
      }
      return result;
    });
  }

  private enqueueWorkspaceMutation<T>(apply: () => Promise<T>): Promise<T> {
    const result = this.workspaceMutationQueue.then(apply, apply);
    this.workspaceMutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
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

function toMcpTool(tool: MCPServersState["tools"][number]): McpToolDescriptor {
  return {
    serverId: tool.serverId,
    name: tool.name,
    description: tool.description,
    title: tool.title ?? tool.annotations?.title,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
  };
}

function toMcpStateView(state: MCPServersState): UserMcpStateView {
  const servers = Object.entries(state.servers)
    .filter(([id, server]) => isCustomMcpServer(id, server.server_url))
    .map(([id, server]) => ({
      id,
      name: server.name,
      url: server.server_url,
      authUrl: server.auth_url,
      state: server.state,
      instructions: server.instructions,
      error: server.error,
    }));
  const ids = new Set(servers.map((server) => server.id));
  const visible = (item: { serverId: string }) => ids.has(item.serverId);
  const tools = state.tools.filter(visible).map(toMcpTool);
  const prompts = state.prompts.filter(visible).map((prompt) => ({
    serverId: prompt.serverId,
    name: prompt.name,
    description: prompt.description,
  }));
  const resources = state.resources.filter(visible).map((resource) => ({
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
  ).filter(visible).map((template) => ({
    serverId: template.serverId,
    uriTemplate: template.uriTemplate,
    name: template.name,
  }));
  return { servers, tools, prompts, resources, resourceTemplates };
}
