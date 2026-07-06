/**
 * Builds ToolDeps.sandbox for a run, and the single "make the
 * workbench usable" path every consumer shares.
 */
import type { Sandbox } from "@cloudflare/sandbox";
import { agentSandboxEnabled } from "@liaoran/shared/agent/sandbox-tools";
import { getAgentByName } from "agents";
import type { SandboxExecDeps } from "../../lib/agent-tools/types";
import type { UserDb } from "../../lib/user-db";
import type { UserWorkspace } from "../user-workspace";
import { getProjectSandbox } from "./provision";
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandboxThrottled,
} from "./registry";
import {
  HYDRATE_MARKER,
  HYDRATE_TOTAL_CAP_BYTES,
  ensureHydrated,
  type SandboxFiles,
} from "./staging";

/** Per-file hydrate cap — the 50 MiB total cap in staging is the real
 * guard; this just skips single huge blobs. */
const SANDBOX_HYDRATE_FILE_CAP_BYTES = 25 * 1024 * 1024;

// Shared with the web panel (visibility) — the rule lives in one place.
export { agentSandboxEnabled };

export interface SandboxToolDepsInput {
  env: Pick<Env, "Sandbox" | "UserWorkspace">;
  /** The OWNER's user DB — the registry table lives there. */
  db: UserDb;
  userId: string;
  /** Computed by the caller's gate (or read off the registry row) —
   * never derived here. */
  sandboxKey: string;
  projectId: string;
  projectDir: string | null;
  attachmentPaths: string[];
}

type WorkspaceStub = Pick<UserWorkspace, "readFileBytes" | "readDir">;

/** SDK writeFile takes string | ReadableStream — adapt staging's
 * Uint8Array payloads into single-chunk streams. */
function stagingFiles(sandbox: Sandbox): SandboxFiles {
  return {
    readFile: (path) => sandbox.readFile(path),
    mkdir: (path, opts) => sandbox.mkdir(path, opts).then(() => {}),
    writeFile: async (path, content) => {
      if (typeof content === "string") {
        await sandbox.writeFile(path, content);
        return;
      }
      await sandbox.writeFile(
        path,
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(content);
            controller.close();
          },
        }),
      );
    },
  };
}

async function listWorkspaceFiles(
  workspace: WorkspaceStub,
  root: string,
): Promise<string[]> {
  const files: string[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const dir = queue.pop()!;
    const entries = await workspace.readDir(dir).catch(() => []);
    for (const entry of entries) {
      if (entry.type === "directory") queue.push(entry.path);
      else if (entry.type === "file") files.push(entry.path);
    }
  }
  return files;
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
 * and a restore would clobber its writes. Fresh hydrate is the
 * fallback for no/expired/broken snapshots; ensureHydrated re-checks
 * the marker itself, so a successful restore makes it a no-op.
 */
export async function ensureWorkbenchReady(
  input: SandboxToolDepsInput,
): Promise<Sandbox> {
  const sandboxKey = input.sandboxKey;
  const sandbox = getProjectSandbox(input.env, sandboxKey);
  // Marker probe and registry read are independent — one round trip.
  const [cold, row] = await Promise.all([
    sandbox.readFile(HYDRATE_MARKER).then(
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
      // through to a fresh hydrate — there is nothing left to restore.
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (/BACKUP_EXPIRED|BACKUP_NOT_FOUND|BackupExpired|BackupNotFound/.test(msg)) {
        await setSandboxBackup(input.db, sandboxKey, null).catch(() => {});
      } else {
        // Transient failure: FAIL the touch instead of proceeding.
        // Continuing would hydrate a fresh disk, mint the marker, and
        // the next snapshot would then replace + rolling-delete the
        // preserved handle — the user's last state, gone. The next
        // access retries the restore.
        throw new Error(
          `workbench restore failed, will retry on next access: ${msg}`,
        );
      }
    }
  }
  // Warm path (marker present) skips hydrate wholesale: no
  // UserWorkspace DO wake, no duplicate marker read — ensureHydrated's
  // own marker re-check makes the skip provably equivalent. File
  // browsing fires one of these per expanded dir, so this is hot.
  if (cold) {
    const workspace = (await getAgentByName(
      input.env.UserWorkspace,
      input.userId,
    )) as unknown as WorkspaceStub;
    await ensureHydrated(stagingFiles(sandbox), {
      readWorkspaceFile: (p) => workspace.readFileBytes(p),
      listWorkspaceDir: (dir) => listWorkspaceFiles(workspace, dir),
      projectDir: input.projectDir,
      attachmentPaths: input.attachmentPaths,
      maxFileBytes: SANDBOX_HYDRATE_FILE_CAP_BYTES,
      maxTotalBytes: HYDRATE_TOTAL_CAP_BYTES,
    });
  }
  await touchSandboxThrottled(input.db, {
    sandboxKey,
    projectId: input.projectId,
  });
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
  };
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
