/**
 * ProjectWorkspace — per-project shared filesystem DO. Holds one
 * `@cloudflare/shell` Workspace whose sqlite is the project's source
 * of truth for file metadata, with R2 spillover for bytes above the
 * default inline threshold (1.5 MB).
 *
 * Addressed by `getAgentByName(env.ProjectWorkspace, projectId)`.
 * Stays alive across runs; wiped only when the project itself is
 * hard-deleted (see purge-artifacts.purgeProjectArtifacts).
 *
 * Concurrency: agent_task DOs RPC in to read/write. Each call is an
 * async I/O hop, so multiple agents working on the same project
 * interleave at the JS event-loop level — same model as Node.js.
 * Sqlite serializes intra-row writes; same-file write races resolve
 * last-writer-wins. Don't run CPU-heavy work inside this DO; offload
 * codemode execution to one-shot executor DOs if/when that lands.
 */
import { Agent } from "agents";
import { Workspace, type WorkspaceChangeEvent } from "@cloudflare/shell";

import { broadcastToUser } from "../lib/broadcast";
import { getD1Manager } from "../lib/d1-manager";
import { log } from "../lib/log";
import { purgeR2Prefix } from "../lib/r2-purge";
import { getUserDb } from "../lib/user-db";
import * as projectService from "../services/project";

export type ProjectWorkspaceEnv = Env;

// Safety-net GC: if purgeProjectArtifacts.wipe() ever fails (network
// blip, transient DO error) the project's D1 row still goes away while
// our sqlite + R2 spill linger. The alarm re-checks the projects row
// and self-wipes when it's gone. Re-armed on every ensureOwner call —
// each agent run pushes the deadline forward, so an active project
// never trips it.
const GC_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// R2 prefix convention. `services/project.ts` already auto-derives
// the same string when a caller doesn't supply `workspacePath`, so
// this matches the default storage layout for any project created
// after the cloud rebuild.
function projectR2Prefix(projectId: string): string {
  return `liaoran-projects/${projectId}`;
}

// Stored in DO storage so onChange knows which user to broadcast to.
// Per-user-D1 means a project belongs to exactly one user; the
// ProjectWorkspace DO itself is per-project but the WS event has to
// land in the owner's UserRoom to invalidate their React Query cache.
const OWNER_KEY = "owner";

/**
 * Reject relative paths on write-side ops.
 *
 * Think's built-in `write` tool computes the parent directory via
 * `path.replace(/\/[^/]+$/, "")` and pre-mkdir's it. The regex only
 * matches paths shaped like `/<segments>/<filename>` — for relative
 * inputs (`bar.md`) `parent` falls back to the raw input and the
 * pre-mkdir creates a directory row at the file's intended location.
 * The subsequent writeFile's `INSERT … ON CONFLICT DO UPDATE` then
 * keeps `type='directory'` while overwriting `content`, leaving a
 * phantom "folder with bytes inside".
 *
 * Throwing here makes the buggy mkdir fail at step one, so no ghost
 * row is created. The model sees the EINVAL in the tool result and
 * retries with an absolute path. @cloudflare/shell's Workspace
 * normalizes relative paths internally on read-side ops, so we leave
 * those lenient — it's only the write-side that surfaces the bug.
 */
function assertAbsolutePath(path: string, op: string): void {
  if (!path.startsWith("/")) {
    throw new Error(
      `EINVAL: ${op} requires an absolute path starting with '/'; got ${JSON.stringify(path)}`,
    );
  }
}

export class ProjectWorkspace extends Agent<Env> {
  // Lazy init: `this.name` is set after construction (resolves via
  // getAgentByName), so the Workspace can't be a class-field
  // initializer that reads name eagerly. The first method call wires
  // it up on demand.
  private _workspace: Workspace | null = null;

  // Memo of the owner userId. `undefined` means "not yet read from
  // storage", `null` means "loaded, no owner registered yet" — the
  // distinction matters so onChange's first call hits storage once,
  // not on every file event.
  private _ownerUserId: string | null | undefined = undefined;

  private get workspace(): Workspace {
    if (!this._workspace) {
      this._workspace = new Workspace({
        sql: this.ctx.storage.sql,
        r2: this.env.liaoran_artifacts,
        r2Prefix: projectR2Prefix(this.name),
        name: () => `project:${this.name}`,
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

  private async loadOwner(): Promise<string | null> {
    if (this._ownerUserId !== undefined) return this._ownerUserId;
    const stored = await this.ctx.storage.get<string>(OWNER_KEY);
    this._ownerUserId = stored ?? null;
    return this._ownerUserId;
  }

  private async broadcastChange(event: WorkspaceChangeEvent): Promise<void> {
    const ownerUserId = await this.loadOwner();
    if (!ownerUserId) return;
    try {
      await broadcastToUser(this.env.UserRoom, ownerUserId, {
        type: "project.files-changed",
        projectId: this.name,
        path: event.path,
        changeType: event.type,
        entryType: event.entryType,
      });
    } catch (err) {
      log.warn("ProjectWorkspace", "broadcast failed", {
        projectId: this.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * RPC. Persist the project owner's userId so onChange knows whose
   * UserRoom to broadcast file events to. Idempotent — safe for
   * LiaoranTaskAgent.beforeTurn to call on every project-bound run.
   *
   * Also re-arms the self-wipe alarm: every project-bound run pushes
   * the GC deadline forward, so an active project never trips it; a
   * project that goes quiet for GC_TTL_MS gets checked against D1 and
   * wiped if the row is gone.
   */
  async ensureOwner(userId: string): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + GC_TTL_MS);
    const current = await this.loadOwner();
    if (current === userId) return;
    await this.ctx.storage.put(OWNER_KEY, userId);
    this._ownerUserId = userId;
  }

  // ── Filesystem RPCs ───────────────────────────────────────
  // Surface mirrors @cloudflare/shell's `WorkspaceFsLike` — the
  // documented subset that satisfies cross-DO proxies. Add methods
  // here only when a tool actually needs them; smaller surface =
  // less to maintain when the upstream Workspace API churns.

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
   * Self-destruct safety net. If purgeProjectArtifacts.wipe() ever
   * fails the D1 row is gone but our sqlite + R2 spill survive — this
   * fires GC_TTL_MS after the last ensureOwner and self-wipes when the
   * project is no longer in D1. If the project is still there the
   * alarm re-arms so an idle-but-live project never gets eaten.
   *
   * Direct override (no super.alarm()) — mirrors LiaoranTaskAgent.
   * ProjectWorkspace doesn't use the Agent scheduler, so the base
   * class's schedule-table dispatch isn't load-bearing.
   */
  override async alarm() {
    const ownerUserId = await this.loadOwner();
    if (!ownerUserId) {
      log.info("ProjectWorkspace", "alarm GC firing", {
        projectId: this.name,
        reason: "no-owner",
      });
      await this.wipe();
      return;
    }
    const d1 = getD1Manager(this.env);
    const db = await getUserDb(ownerUserId, this.env.liaoran_control, d1);
    const project = await projectService.getProject(db, this.name);
    // Delete is the only "definitely gone" signal — paired
    // deletedAt + status="delete". getProject already filters
    // deletedAt, so null project rows are caught here too. Archived
    // projects are explicitly NOT wiped: archive is a soft park and
    // the user may want their workspace files back on unarchive.
    const deleted = !project || project.status === "delete";
    if (!deleted) {
      await this.ctx.storage.setAlarm(Date.now() + GC_TTL_MS);
      return;
    }
    log.info("ProjectWorkspace", "alarm GC firing", {
      projectId: this.name,
      reason: project ? "status-delete" : "row-soft-deleted",
    });
    await this.wipe();
  }

  /**
   * Hard-tear-down. Purges the R2 prefix and clears DO sqlite.
   * Called by purgeProjectArtifacts before the project D1 row is
   * deleted. Best-effort R2 purge: a partial failure is logged and
   * the storage clear still runs so the DO doesn't keep stale
   * sqlite indices pointing at orphaned R2 keys.
   */
  async wipe(): Promise<{ wiped: true }> {
    log.info("ProjectWorkspace", "wipe", { projectId: this.name });
    try {
      await purgeR2Prefix(
        this.env.liaoran_artifacts,
        `${projectR2Prefix(this.name)}/`,
      );
    } catch (err) {
      log.warn("ProjectWorkspace", "R2 purge failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await this.ctx.storage.deleteAll();
    this._workspace = null;
    this._ownerUserId = undefined;
    return { wiped: true };
  }
}
