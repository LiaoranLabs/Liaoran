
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


export { agentSandboxEnabled };

export interface SandboxToolDepsInput {

  env: Pick<Env, "Sandbox" | "UserData" | "UserWorkspace" | "liaoran_artifacts">;

  db: UserDb;
  userId: string;

  sandboxKey: string;
  projectId: string;
}


function stagingFiles(sandbox: Sandbox): SandboxFiles {
  return {
    readFile: (path) => sandbox.readFile(path),
    mkdir: (path, opts) => sandbox.mkdir(path, opts).then(() => {}),
    writeFile: async (path, content) => {
      await sandbox.writeFile(path, content);
    },
  };
}


export async function ensureWorkbenchReady(
  input: SandboxToolDepsInput,
): Promise<Sandbox> {
  const sandboxKey = input.sandboxKey;
  const sandbox = getProjectSandbox(input.env, sandboxKey);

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


      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (/BACKUP_EXPIRED|BACKUP_NOT_FOUND|BackupExpired|BackupNotFound/.test(msg)) {
        await setSandboxBackup(input.db, sandboxKey, null).catch(() => {});
      } else {





        throw new Error(
          `workbench restore failed, will retry on next access: ${msg}`,
        );
      }
    }
  }




  if (cold) {
    await ensureProvisioned(stagingFiles(sandbox));
  }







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


function describeProvisionFailure(e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  return new Error(
    `sandbox unavailable (capacity or provisioning failure): ${message}. ` +
      "Other task sandboxes may be occupying the slots; retry shortly.",
  );
}

export function createSandboxToolDeps(
  input: SandboxToolDepsInput,

  agentTaskId: string,
): SandboxExecDeps {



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





      const info = await withTimeout(
        sandbox.tunnels.get(port),
        PREVIEW_URL_TIMEOUT_MS,
        `getPreviewUrl(${port}) timed out`,
      );
      return info.url;
    },
    startServer: async ({ command, cwd, port, readyTimeoutMs }) => {
      const sandbox = await ready();






      const proc = await sandbox.startProcess(command, {
        cwd: cwd ?? "/workspace/project",
      });
      let portReady = false;
      try {


        await proc.waitForPort(port, { mode: "tcp", timeout: readyTimeoutMs });
        portReady = true;
      } catch {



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


      const madeDirs = new Set<string>();
      for (const { from, to } of pairs) {
        const handle =
          from === src
            ? srcHandle
            : await workspace.fileHandle(from).catch(() => null);
        if (!handle) continue;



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
