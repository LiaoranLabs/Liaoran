/**
 * UserWorkspace — per-user shared filesystem DO. Holds one
 * `@cloudflare/shell` Workspace whose sqlite is the user's source of
 * truth for file metadata, with R2 spillover for bytes above the
 * default inline threshold (1.5 MB).
 *
 * Addressed by `getAgentByName(env.UserWorkspace, userId)`. Stays
 * alive across runs; wiped only when the user themselves is deleted.
 *
 * Path namespace: any absolute path the caller asks for. The system
 * only recognizes one shape — `/projects/<projectId>/…` — which
 * surfaces in the project Files tab and which `onChange` uses to
 * route the `project.files-changed` broadcast. Everything else
 * (including the soft `/scratch/<agentTaskId>/` convention) is agent
 * territory: not read for UI, not auto-wiped, not inspected.
 *
 * Concurrency: agent_task DOs RPC in to read/write. Cloudflare DOs
 * are single-threaded per instance; JS event loop interleaves at
 * await boundaries. Sqlite serializes intra-row writes; same-file
 * write races resolve last-writer-wins. Don't run CPU-heavy work
 * inside this DO; offload to one-shot executor DOs if/when that
 * lands.
 */
import { Agent } from "agents";
import { Workspace, type WorkspaceChangeEvent } from "@cloudflare/shell";

import { broadcastToUser } from "../lib/broadcast";
import { log } from "../lib/log";
import { purgeR2Prefix } from "../lib/r2-purge";
import { parsePath } from "./workspace-paths";

export type UserWorkspaceEnv = Env;

// R2 prefix convention for spillover bytes.
function userR2Prefix(userId: string): string {
  return `liaoran-users/${userId}`;
}

/**
 * Reject relative paths on write-side ops. Think's built-in `write`
 * tool computes the parent directory via a regex that misbehaves on
 * relative inputs — see ProjectWorkspace for the gory detail. The
 * absolute-path guard makes the buggy mkdir fail at step one rather
 * than leaving phantom "folder with bytes inside" rows.
 *
 * Read-side ops stay lenient; @cloudflare/shell.Workspace normalizes
 * them internally.
 */
function assertAbsolutePath(path: string, op: string): void {
  if (!path.startsWith("/")) {
    throw new Error(
      `EINVAL: ${op} requires an absolute path starting with '/'; got ${JSON.stringify(path)}`,
    );
  }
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

  // ── Filesystem RPCs ───────────────────────────────────────
  // Mirrors @cloudflare/shell's `WorkspaceFsLike`. Surface kept
  // identical to today's `ProjectWorkspace` so cross-DO proxies + the
  // agent's SwitchableWorkspace forwarding work unchanged.

  async readFile(path: string): Promise<string | null> {
    return this.workspace.readFile(path);
  }

  async readFileBytes(path: string): Promise<Uint8Array | null> {
    return this.workspace.readFileBytes(path);
  }

  async writeFile(
    path: string,
    content: string,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFile");
    await this.workspace.writeFile(path, content, mimeType);
  }

  async writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "writeFileBytes");
    await this.workspace.writeFileBytes(path, data, mimeType);
  }

  async appendFile(
    path: string,
    content: string,
    mimeType?: string,
  ): Promise<void> {
    assertAbsolutePath(path, "appendFile");
    await this.workspace.appendFile(path, content, mimeType);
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
    await this.workspace.rm(path, opts);
  }

  async cp(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    await this.workspace.cp(src, dest, opts);
  }

  async mv(
    src: string,
    dest: string,
    opts?: { recursive?: boolean },
  ): Promise<void> {
    await this.workspace.mv(src, dest, opts);
  }

  async glob(pattern: string) {
    return this.workspace.glob(pattern);
  }

  async symlink(target: string, linkPath: string): Promise<void> {
    await this.workspace.symlink(target, linkPath);
  }

  async readlink(path: string): Promise<string> {
    return this.workspace.readlink(path);
  }

  async getWorkspaceInfo() {
    return this.workspace.getWorkspaceInfo();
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
   * Route every file event to the right WS subscribers:
   *
   *   • Paths under `/projects/<uuid>/…` → `project.files-changed`
   *     with `projectId` + relative `path`. Payload identical to
   *     today's ProjectWorkspace broadcast so existing web/mobile
   *     consumers need no change.
   *
   *   • All paths → `workspace.files-changed` with the absolute path.
   *     Generic event that drives the agent-terminal file-tree
   *     (which used to subscribe to `agent-task.files-changed`).
   *
   * Both events broadcast to `this.name`'s UserRoom — the DO key
   * IS the userId.
   *
   * A project-path write fires both events. Consumers filter to the
   * one they care about; duplication is intentional and harmless.
   */
  private async broadcastChange(event: WorkspaceChangeEvent): Promise<void> {
    const userId = this.name;
    const parsed = parsePath(event.path);

    if (parsed && parsed.kind === "project") {
      try {
        await broadcastToUser(this.env.UserRoom, userId, {
          type: "project.files-changed",
          projectId: parsed.projectId,
          path: parsed.rel,
          changeType: event.type,
          entryType: event.entryType,
        });
      } catch (err) {
        log.warn("UserWorkspace", "project broadcast failed", {
          userId,
          projectId: parsed.projectId,
          path: parsed.rel,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    try {
      await broadcastToUser(this.env.UserRoom, userId, {
        type: "workspace.files-changed",
        path: event.path,
        changeType: event.type,
        entryType: event.entryType,
      });
    } catch (err) {
      log.warn("UserWorkspace", "workspace broadcast failed", {
        userId,
        path: event.path,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
