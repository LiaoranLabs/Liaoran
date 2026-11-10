import { DirectoryBackup } from "@cloudflare/sandbox";
import { withWorkspaceContainer } from "@cloudflare/computer/backends/container";
import { getAgentByName } from "agents";
import { DurableObject } from "cloudflare:workers";
import type { UserWorkspace } from "../user-workspace";
import { getTenantDb } from "../../db";
import { broadcastToUser } from "../../lib/broadcast";
import { errorMessage } from "../../lib/log";
import { recordSnapshot } from "./snapshot";
import type { SandboxRunState } from "@liaoran/shared/agent/sandbox-tools";
import {
  type Backup,
  BackupGoneError,
  restoreBackup,
  saveBackup,
} from "./backups";
import { execStream } from "./exec";
import {
  capture,
  connectedTunnelUrl,
  processSpec,
  processStatus,
  runningProcess,
  startProcess,
  wait,
} from "./processes";
import { openTerminal } from "./terminal";
import { SANDBOX_LOCAL_DIR, SANDBOX_STATE_DIR } from "./staging";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";

const IDLE_TIMEOUT_MS = 10 * 60_000;
const CONFIG_KEY = "liaoran:sandbox-workspace";
const READY_MARKER = `${SANDBOX_STATE_DIR}/.ready`;
interface SandboxConfiguration {
  userId: string;
  sandboxKey: string;
}

export class Sandbox extends withWorkspaceContainer(
  class extends DurableObject<Env> {},
) {
  private config: SandboxConfiguration | null = null;
  private readonly backups = new DirectoryBackup(
    this.container,
    this.ctx.exports.DirectoryBackupGateway,
    { binding: "BACKUP_BUCKET", prefix: "backups/" },
  );
  private readonly starting = new Map<string, Promise<unknown>>();
  private stopping: Promise<void> | null = null;
  private booting = false;

  private get container(): Container {
    if (!this.ctx.container)
      throw new Error("No sandbox container is configured");
    return this.ctx.container;
  }

  private async storedConfiguration() {
    this.config ??=
      (await this.ctx.storage.get<SandboxConfiguration>(CONFIG_KEY)) ?? null;
    return this.config;
  }

  private async configuration() {
    const config = await this.storedConfiguration();
    if (!config) throw new Error("Sandbox workspace is not configured");
    return config;
  }

  private async workspaceOwner(): Promise<DurableObjectStub<UserWorkspace>> {
    return getAgentByName(
      this.env.UserWorkspace,
      (await this.configuration()).userId,
    );
  }

  private async configureWorkspace(config: SandboxConfiguration) {
    const existing = await this.storedConfiguration();
    if (
      existing &&
      (existing.userId !== config.userId ||
        existing.sandboxKey !== config.sandboxKey)
    )
      throw new Error("Sandbox belongs to another workspace");
    if (!existing) {
      this.config = config;
      await this.ctx.storage.put(CONFIG_KEY, config);
    }
    await this.ensureRunning();
    return this.isWorkspaceReady();
  }

  private async ensureRunning() {
    const config = await this.configuration();
    const owner = await this.workspaceOwner();
    await owner.syncSandbox(config.sandboxKey);
    await this.container.setInactivityTimeout(IDLE_TIMEOUT_MS);
    return owner;
  }

  private async syncWorkspace() {
    const config = await this.configuration();
    await (await this.workspaceOwner()).syncSandbox(config.sandboxKey);
  }

  runState(): SandboxRunState {
    if (this.stopping) return "stopping";
    if (this.booting) return "starting";
    return this.container.running ? "running" : "stopped";
  }

  stop() {
    this.stopping ??= this.snapshotAndDestroy().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  private async snapshotAndDestroy() {
    const { userId, sandboxKey } = await this.configuration();
    if (this.container.running)
      await recordSnapshot(
        this.env,
        await getTenantDb(userId, this.env),
        sandboxKey,
        (ttl) => this.createBackup({ ttl }),
      );
    await this.destroy();
  }

  private async isWorkspaceReady() {
    return capture(this.container, ["test", "-f", READY_MARKER]).then(
      () => true,
      () => false,
    );
  }

  prepareWorkspace(config: SandboxConfiguration, backup: Backup | null) {
    return this.shareStart("workspace", async () => {
      this.booting = !this.container.running;
      if (this.booting) this.broadcastStatus(config.userId, "starting");
      try {
        let staleBackup = false;
        const ready = await this.configureWorkspace(config);
        if (!ready) {
          staleBackup = await this.restore(backup);
          await this.markWorkspaceReady();
        }
        if (this.booting || !ready)
          this.broadcastStatus(config.userId, "running");
        return { staleBackup };
      } finally {
        this.booting = false;
      }
    });
  }

  private broadcastStatus(userId: string, status: SandboxRunState) {
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, userId, {
        type: "sandbox.status-changed",
        status,
      }).catch(() => {}),
    );
  }

  private async restore(backup: Backup | null) {
    if (!backup) return false;
    try {
      await restoreBackup(this.backups, this.env.BACKUP_BUCKET, backup);
      return false;
    } catch (e) {
      if (e instanceof BackupGoneError) return true;
      throw new Error(
        `workbench restore failed, will retry on next access: ${errorMessage(e)}`,
      );
    }
  }

  private async markWorkspaceReady() {
    await capture(this.container, [
      "sh",
      "-c",
      'mkdir -p "$(dirname "$1")" && touch "$1"',
      "sh",
      READY_MARKER,
    ]);
  }

  async destroy() {
    this.starting.clear();
    const config = await this.configuration().catch(() => null);
    const running = this.container.running;
    try {
      if (config && running) await this.syncWorkspace();
    } finally {
      try {
        if (config)
          await (await this.workspaceOwner()).closeSandbox(config.sandboxKey);
      } finally {
        await this.container.destroy();
        if (config && running) this.broadcastStatus(config.userId, "stopped");
      }
    }
  }

  async purge() {
    try {
      await this.destroy();
    } finally {
      this.config = null;
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    }
  }

  async execStream(
    command: string,
    options?: { cwd?: string; timeout?: number },
  ) {
    await this.ensureRunning();
    return execStream(
      this.container,
      command,
      {
        ...options,
        cwd: options?.cwd ?? WORKSPACE_ROOT,
      },
      () => this.syncWorkspace(),
    );
  }

  async fetch(request: Request) {
    await this.ensureRunning();
    return openTerminal(this.container, request, {
      cwd: WORKSPACE_ROOT,
      synchronize: () => this.syncWorkspace(),
    });
  }

  async createBackup(options: { ttl: number }): Promise<Backup> {
    await this.ensureRunning();
    if (!(await this.isWorkspaceReady()))
      throw new Error("Sandbox dependencies are not restored");
    await capture(this.container, ["mkdir", "-p", SANDBOX_LOCAL_DIR]);
    return saveBackup(
      this.backups,
      this.env.BACKUP_BUCKET,
      SANDBOX_LOCAL_DIR,
      Date.now() + options.ttl * 1000,
    );
  }

  async startServer(options: {
    command: string;
    cwd?: string;
    port: number;
    readyTimeoutMs: number;
  }) {
    this.checkPort(options.port);
    const key = `server-${options.port}`;
    const cwd = options.cwd ?? WORKSPACE_ROOT;
    return this.shareStart(key, async () => {
      await this.ensureRunning();
      const dir = `${SANDBOX_STATE_DIR}/servers/${options.port}`;
      const spec = processSpec(cwd, options.command);
      const owner = await runningProcess(this.container, dir);
      if (owner && owner !== spec)
        return {
          processId: key,
          status: "port_in_use",
          ready: false,
          logsTail: `Port ${options.port} is already used by another server (${owner}). Pick a different port.`,
        };
      await startProcess(
        this.container,
        dir,
        ["bash", "-lc", options.command],
        cwd,
        spec,
      );
      let ready = false;
      const deadline = Date.now() + options.readyTimeoutMs;
      while (Date.now() < deadline) {
        try {
          const response = await this.container
            .getTcpPort(options.port)
            .fetch("http://server/", { signal: AbortSignal.timeout(1000) });
          await response.body?.cancel();
          ready = true;
          break;
        } catch {
          await wait();
        }
      }
      const [status, ...logs] = (
        await processStatus(this.container, dir)
      ).split("\n");
      return { processId: key, status, ready, logsTail: logs.join("\n") };
    });
  }

  async openTunnel(port: number) {
    this.checkPort(port);
    return this.shareStart(`tunnel-${port}`, async () => {
      await this.ensureRunning();
      const dir = `${SANDBOX_STATE_DIR}/tunnels/${port}`;
      await startProcess(this.container, dir, [
        "cloudflared",
        "tunnel",
        "--no-autoupdate",
        "--url",
        `http://localhost:${port}`,
      ]);
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const status = await connectedTunnelUrl(this.container, dir);
        if (status) return status.split("\n")[0];
        await wait();
      }
      throw new Error("Preview tunnel did not connect within 30 seconds");
    });
  }

  private shareStart<T>(key: string, start: () => Promise<T>): Promise<T> {
    const existing = this.starting.get(key);
    if (existing) return existing as Promise<T>;
    const run = start().finally(() => this.starting.delete(key));
    this.starting.set(key, run);
    return run;
  }

  private checkPort(port: number) {
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new TypeError("Invalid port");
    if (port === 8080)
      throw new TypeError("Port 8080 is reserved for the workspace service");
  }
}
