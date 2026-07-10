/**
 * Builds ToolDeps.sandbox for a run, and the single "make the
 * workbench usable" path every consumer shares.
 */
import type { Sandbox } from "@cloudflare/sandbox";
import { agentSandboxEnabled } from "@liaoran/shared/agent/sandbox-tools";
import { getAgentByName } from "agents";
import { broadcastToUser } from "../../lib/broadcast";
import type { SandboxExecDeps } from "../../lib/agent-tools/types";
import type { UserDb } from "../../lib/user-db";
import { parentDirForUploadPath } from "../../lib/workspace-upload-path";
import { workspaceStreamForHandle } from "../../lib/workspace-file-stream";
import { getProjectSandbox } from "./provision";
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandboxThrottled,
} from "./registry";
import {
  PROVISION_MARKER,
  containerExportGuard,
  ensureProvisioned,
  type SandboxFiles,
} from "./staging";

// Shared with the web panel (visibility) — the rule lives in one place.
export { agentSandboxEnabled };

export interface SandboxToolDepsInput {
  /** UserWorkspace is only touched by sandbox_cp (the explicit
   * workspace→container copy) — never during provisioning. */
  env: Pick<Env, "Sandbox" | "UserData" | "UserWorkspace" | "liaoran_artifacts">;
  /** The OWNER's user DB — the registry table lives there. */
  db: UserDb;
  userId: string;
  /** Computed by the caller's gate (or read off the registry row) —
   * never derived here. */
  sandboxKey: string;
  projectId: string;
}

/** Structural adapter: the SDK sandbox already satisfies SandboxFiles
 * except mkdir's return type. */
function stagingFiles(sandbox: Sandbox): SandboxFiles {
  return {
    readFile: (path) => sandbox.readFile(path),
    mkdir: (path, opts) => sandbox.mkdir(path, opts).then(() => {}),
    writeFile: async (path, content) => {
      await sandbox.writeFile(path, content);
    },
  };
}

/**
 * THE single "make the workbench usable" path — exec tool, terminal,
 * file browser, and export ALL enter through here. Restore-on-touch:
 * a COLD container (marker absent — fresh disk, i.e. after sleep,
 * Stop, or GC) gets the stored /workspace snapshot back before anyone
 * looks at it; this is also the user-facing access to stopped-workbench
 * data (opening Files/Terminal revives it — no separate archive
 * viewer, squashfs blobs are not user-consumable). On a WARM container
 * (marker present) we must NOT restore — another run may be mid-work
 * and a restore would clobber its writes. Fresh provisioning (empty
 * default dir + marker) is the fallback for no/expired/broken
 * snapshots; ensureProvisioned re-checks the marker itself, so a
 * successful restore makes it a no-op.
 */
export async function ensureWorkbenchReady(
  input: SandboxToolDepsInput,
): Promise<Sandbox> {
  const sandboxKey = input.sandboxKey;
  const sandbox = getProjectSandbox(input.env, sandboxKey);
  // Marker probe and registry read are independent — one round trip.
  const [cold, row] = await Promise.all([
    sandbox.readFile(PROVISION_MARKER).then(
      () => false,
      () => true,
    ),
    getSandboxRow(input.db, sandboxKey),
  ]);
  if (cold && row?.backupJson) {
    try {
      await sandbox.restoreBackup(JSON.parse(row.backupJson));
    } catch (e) {
      // Dead handle (expired / R2 object gone): clear it and fall
      // through to fresh provisioning — there is nothing left to restore.
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (/BACKUP_EXPIRED|BACKUP_NOT_FOUND|BackupExpired|BackupNotFound/.test(msg)) {
        await setSandboxBackup(input.db, sandboxKey, null).catch(() => {});
      } else {
        // Transient failure: FAIL the touch instead of proceeding.
        // Continuing would provision a fresh disk, mint the marker, and
        // the next snapshot would then replace + rolling-delete the
        // preserved handle — the user's last state, gone. The next
        // access retries the restore.
        throw new Error(
          `workbench restore failed, will retry on next access: ${msg}`,
        );
      }
    }
  }
  // Warm path (marker present) skips provisioning wholesale — no
  // duplicate marker read; ensureProvisioned's own re-check makes the
  // skip provably equivalent. File browsing fires one of these per
  // expanded dir, so this is hot.
  if (cold) {
    await ensureProvisioned(stagingFiles(sandbox));
  }
  // The registry touch and the cold-transition broadcast are
  // independent — run them concurrently so the status push (a UserData
  // DO hop) doesn't delay the first response after a cold start.
  // `cold` = the marker was absent, so we just restored/provisioned
  // the container: a stopped → running transition; pushing it updates
  // every sandbox-status surface immediately instead of waiting for
  // its poll. Best-effort — must not fail the touch.
  await Promise.all([
    touchSandboxThrottled(input.db, {
      sandboxKey,
      projectId: input.projectId,
    }),
    cold
      ? broadcastToUser(input.env.UserData, input.userId, {
          type: "sandbox.status-changed",
          sandboxKey,
          projectId: input.projectId,
          status: "running",
        }).catch(() => {})
      : null,
  ]);
  return sandbox;
}

/** `containers.max_instances` is account-wide — surface provisioning
 * failures as actionable text for the model, never a raw SDK error. */
function describeProvisionFailure(e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  return new Error(
    `sandbox unavailable (capacity or provisioning failure): ${message}. ` +
      "Other task sandboxes may be occupying the slots; retry shortly.",
  );
}

export function createSandboxToolDeps(
  input: SandboxToolDepsInput,
  /** Names the per-run exec session (`agent-<agentTaskId>`). */
  agentTaskId: string,
): SandboxExecDeps {
  // Memoized readiness: a run firing N exec calls pays ONE marker
  // probe + registry round trip, not N. Reset on rejection so a
  // transient provisioning failure can retry on the next call.
  let readyPromise: Promise<Sandbox> | null = null;
  const ready = () => {
    readyPromise ??= ensureWorkbenchReady(input).catch((e) => {
      readyPromise = null;
      throw describeProvisionFailure(e);
    });
    return readyPromise;
  };

  return {
    getExec: async () => {
      const sandbox = await ready();
      // Per-RUN session: isolated shell state per concurrent run in
      // this shared project workbench; all sessions share the FS (the
      // user terminal is the "user" session). Same-session commands
      // are serial by SDK semantics — the SERIALIZATION of concurrent
      // exec tool calls WITHIN a run lives in exec.ts (the lock must
      // span stream consumption, not just execStream() resolving).
      // Cross-run FS races (npm/git) are accepted by design.
      const sessionId = `agent-${agentTaskId}`;
      try {
        return await sandbox.getSession(sessionId);
      } catch {
        return await sandbox.createSession({
          id: sessionId,
          cwd: "/workspace/project",
        });
      }
    },
    getPreviewUrl: async (port) => {
      const sandbox = await ready();
      // Quick tunnel (no name): zero-config *.trycloudflare.com URL,
      // idempotent per port until the container restarts. rpc-only —
      // which is the transport we run. Bounded: a hung tunnel setup
      // (busy container, slow trycloudflare) would otherwise block the
      // tool call with no ceiling of its own.
      const info = await withTimeout(
        sandbox.tunnels.get(port),
        PREVIEW_URL_TIMEOUT_MS,
        `getPreviewUrl(${port}) timed out`,
      );
      return info.url;
    },
    startServer: async ({ command, cwd, port, readyTimeoutMs }) => {
      const sandbox = await ready();
      // Managed background process: returns a handle immediately, stdio
      // captured into the SDK's log buffer — no foreground stream to
      // drain, so the run never blocks the way a shell-backgrounded
      // exec can. No sessionId: the server must NOT ride the serial
      // exec session (it would hold that session's slot). It shares the
      // workbench filesystem regardless.
      const proc = await sandbox.startProcess(command, {
        cwd: cwd ?? "/workspace/project",
      });
      let portReady = false;
      try {
        // TCP readiness ('is the port listening'), not HTTP: a dev
        // server that answers a non-2xx on `/` is still exposable.
        await proc.waitForPort(port, { mode: "tcp", timeout: readyTimeoutMs });
        portReady = true;
      } catch {
        // Didn't come up in time — slow boot or a crash. The tool
        // surfaces status + logs so the model can decide, rather than
        // treating this as a hard failure.
      }
      const status = await proc.getStatus().catch(() => "unknown");
      const logs = await proc
        .getLogs()
        .catch(() => ({ stdout: "", stderr: "" }));
      return {
        processId: proc.id,
        status,
        ready: portReady,
        logsTail: tailLogs(logs.stdout, logs.stderr),
      };
    },
    copyFromWorkspace: async ({ src, dest }) => {
      containerExportGuard(dest);
      const sandbox = await ready();
      const workspace = await getAgentByName(
        input.env.UserWorkspace,
        input.userId,
      );
      // fileHandle first: for the common single-file copy it is the
      // ONLY UserWorkspace metadata round trip (stat runs just to
      // distinguish directory from missing when the handle is null).
      const srcHandle = await workspace.fileHandle(src).catch(() => null);
      let pairs: Array<{ from: string; to: string }>;
      if (srcHandle) {
        pairs = [{ from: src, to: dest }];
      } else {
        const stat = await workspace.stat(src).catch(() => null);
        if (!stat) throw new Error(`workspace path not found: ${src}`);
        if (stat.type !== "directory") {
          throw new Error(`workspace path is not a regular file: ${src}`);
        }
        // A directory copies its CONTENTS under dest, capped so one
        // call can't turn into an unbounded tree walk (the failure
        // mode that killed implicit hydrate).
        const files = await listWorkspaceFiles(
          workspace,
          src,
          SANDBOX_CP_MAX_FILES,
        );
        if (files.length === 0) {
          throw new Error(`workspace directory is empty: ${src}`);
        }
        if (files.length > SANDBOX_CP_MAX_FILES) {
          throw new Error(
            `directory has ${files.length} files, over the ${SANDBOX_CP_MAX_FILES}-file sandbox_cp cap — copy a subdirectory, or fetch via the sandbox tool (git clone / curl) instead`,
          );
        }
        const root = src.endsWith("/") ? src : `${src}/`;
        pairs = files.map((p) => ({
          from: p,
          to: `${dest.replace(/\/+$/, "")}/${p.slice(root.length)}`,
        }));
      }

      const copied: Array<{ dest: string; size: number }> = [];
      // Recursive mkdir covers a parent once — dedup so a flat
      // 200-file directory doesn't send 200 identical container RPCs.
      const madeDirs = new Set<string>();
      for (const { from, to } of pairs) {
        const handle =
          from === src
            ? srcHandle
            : await workspace.fileHandle(from).catch(() => null);
        if (!handle) continue; // vanished mid-walk — skip, not fatal
        // Bytes skip the UserWorkspace DO wherever possible: R2-backed
        // files stream straight from the bucket binding; inline/symlink
        // content falls back to the DO stream (small by definition).
        const stream = await workspaceStreamForHandle(
          input.env.liaoran_artifacts,
          workspace,
          from,
          handle,
        );
        if (!stream) continue;
        const parent = parentDirForUploadPath(to);
        if (parent !== "/workspace" && !madeDirs.has(parent)) {
          await sandbox.mkdir(parent, { recursive: true });
          madeDirs.add(parent);
        }
        // Streamed through (R2 → this DO → container) — no whole-file
        // buffering, no RPC size cap. Durability rides the
        // run-conclusion snapshot like every other container write.
        await sandbox.writeFile(to, stream);
        copied.push({ dest: to, size: handle.size });
      }
      return { copied };
    },
    copyToWorkspace: async ({ src, dest }) => {
      containerExportGuard(src);
      const sandbox = await ready();
      let file: {
        content: ReadableStream<Uint8Array>;
        size: number;
        mimeType: string;
      };
      try {
        // rpc transport: encoding "none" streams raw bytes with size —
        // exactly what writeFileStream's quota check needs.
        file = await sandbox.readFile(src, { encoding: "none" });
      } catch {
        throw new Error(
          `container file not found (or is a directory — reverse copies are file-only): ${src}`,
        );
      }
      const workspace = await getAgentByName(
        input.env.UserWorkspace,
        input.userId,
      );
      // Quota-checked, streamed to R2, broadcasts files-changed.
      await workspace.writeFileStream(
        dest,
        file.content,
        file.mimeType || undefined,
        file.size,
      );
      return { dest, size: file.size };
    },
  };
}

/** Directory-copy ceiling for sandbox_cp — keeps one tool call from
 * fanning out into an unbounded tree copy. */
const SANDBOX_CP_MAX_FILES = 200;

async function listWorkspaceFiles(
  workspace: {
    readDir(
      dir: string,
      opts?: { limit?: number; offset?: number },
    ): Promise<Array<{ type: string; path: string }>>;
  },
  root: string,
  maxFiles: number,
): Promise<string[]> {
  const files: string[] = [];
  const queue = [root];
  const pageSize = maxFiles + 1;
  while (queue.length > 0) {
    const dir = queue.pop()!;
    let offset = 0;
    while (true) {
      const entries = await workspace
        .readDir(dir, { limit: pageSize, offset })
        .catch(() => []);
      for (const entry of entries) {
        if (entry.type === "directory") queue.push(entry.path);
        else if (entry.type === "file") {
          files.push(entry.path);
          if (files.length > maxFiles) return files;
        }
      }
      if (entries.length < pageSize) break;
      offset += entries.length;
    }
  }
  return files;
}

// Cold quick-tunnel setup (cloudflared start + trycloudflare edge
// registration) legitimately runs tens of seconds on the first call
// for a port; 60s allows that while still bounding a genuinely hung
// call. The race doesn't cancel the underlying setup — it keeps
// establishing in the background, and `tunnels.get` is cached, so a
// retry after a timeout usually returns the now-ready URL fast.
const PREVIEW_URL_TIMEOUT_MS = 60_000;
const LOG_TAIL_BYTES = 2_000;

function tailLogs(stdout: string, stderr: string): string {
  const combined = [stdout, stderr].filter(Boolean).join("\n");
  return combined.length > LOG_TAIL_BYTES
    ? combined.slice(combined.length - LOG_TAIL_BYTES)
    : combined;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(message)), ms),
    ),
  ]);
}
