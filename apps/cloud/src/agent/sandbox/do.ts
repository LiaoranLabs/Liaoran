import { DirectoryBackup } from "@cloudflare/sandbox";
import { withWorkspaceContainer } from "@cloudflare/computer/backends/container";
import { getAgentByName } from "agents";
import { DurableObject } from "cloudflare:workers";
import type { SandboxSyncProgress, UserWorkspace } from "../user-workspace";
import { getTenantDb } from "../../db";
import { broadcastToUser } from "../../lib/broadcast";
import { errorMessage, log } from "../../lib/log";
import { stripAnsi } from "@liaoran/shared/agent/tool-results";
import { assertTenantAvailable } from "../../lib/account-state";
import { ACTOR_USER_ID_HEADER, assertTenantWritable, getTenantContextById } from "../../lib/tenant-context";
import { assertCanSpendCredits } from "../../lib/billing/ai-usage";
import { readAiCreditRules } from "../../lib/billing/config";
import { recordSandboxUsage } from "../../lib/billing/sandbox-usage";
import { resolveSandboxPrice } from "../../lib/billing/sandbox-prices";
import {
  containerInstance,
  sandboxAllocation,
  storedSandboxAllocation,
  type SandboxAllocation,
} from "./allocation";
import {
  parseCpuSample,
  SandboxUsageMeter,
  SANDBOX_BILLING_INTERVAL_MS,
  SANDBOX_IDLE_TIMEOUT_MS,
} from "./usage";
import {
  CONTAINER_SNAPSHOT_KEY,
  SnapshotContainerAPI,
} from "./container-snapshot";
import { recordSnapshot } from "./snapshot";
import {
  getSandboxInstancePreference,
  getSandboxRow,
  removeSandboxRow,
  setSandboxBackup,
} from "./registry";
import type {
  SandboxJobOutput,
  SandboxJobSummary,
  SandboxRunState,
  SandboxStartProgress,
} from "@liaoran/shared/agent/sandbox-tools";
import {
  type Backup,
  BackupGoneError,
  deleteBackup,
  restoreBackup,
  saveBackup,
} from "./backups";
import { waitFor } from "./deadline";
import type { SandboxExecOptions } from "./exec";
import {
  type CommandProcessState,
  COMMAND_JOB_MAX_MS,
  COMMAND_JOB_MAX_WAIT_MS,
  commandJobPending,
  launchCommandJob,
  readCommandJob,
  removeCommandJob,
  streamCommandJob,
  type SandboxCommandJob,
} from "./command-job";
import {
  capture,
  connectedTunnelUrl,
  processSpec,
  processStatus,
  runningProcess,
  startProcess,
  wait,
} from "./processes";
import {
  isSandboxSyncClosed,
  SANDBOX_CONTAINER_SNAPSHOT,
  SANDBOX_NOT_READY_MESSAGE,
  SANDBOX_STOPPING_MESSAGE,
} from "./provision";
import { openTerminal } from "./terminal";
import {
  SANDBOX_LOCAL_DIR,
  SANDBOX_STATE_DIR,
  SANDBOX_STORE_PATH,
} from "./staging";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";

const CONFIG_KEY = "liaoran:sandbox-workspace";
const CONTAINER_SNAPSHOT_TIMEOUT_MS = 30_000;
const FLUSH_STORE = [
  "sync",
  `launch() { tr '\\0' '\\n' < /proc/1/environ | sed -n "s/^$1=//p"; }`,
  `curl -fsS -m 10 -X POST -H "Authorization: Bearer $(launch RPC_CLIENT_SECRET)" "http://127.0.0.1:$(launch PORT)/__computerd/checkpoint"`,
].join("\n");
const READY_MARKER = `${SANDBOX_STATE_DIR}/.ready`;
const WORKSPACE_START_STALL_MS = 90_000;
const RESTORE_MAX_MS = 10 * 60_000;
const RESTORE_DOWNLOAD_SHARE = 0.9;
const RESTORE_MIN_BYTES_PER_MS = 1024;
const RESTORE_FAILURE_KEY = "sandbox:restore-failure";
const WORKSPACE_SAVE_TIMEOUT_MS = 45_000;
const START_PROGRESS_INTERVAL_MS = 1000;
const SHUTDOWN_STEP_TIMEOUT_MS = 5_000;
const CONTAINER_DESTROY_TIMEOUT_MS = 10_000;
const TERMINAL_OPEN_TIMEOUT_MS = 10_000;
const SIGKILL = 9;
const ACTIVE_COMMAND_JOBS_KEY = "sandbox:active-command-jobs";
const FINISHED_COMMAND_JOBS_KEY = "sandbox:finished-command-jobs";
const COMMAND_JOB_STALE_MS = 20_000;
const COMMAND_JOB_SAVE_GRACE_MS = 1000;
const SERVER_JOB_PREFIX = "server:";
const commandJobKey = (id: string) => `sandbox:command-job:${id}`;
const commandJobLaunchKey = (id: string) => `${commandJobKey(id)}:launch`;
const serverJobSlot = (port: number) => `${SERVER_JOB_PREFIX}${port}`;

interface CommandJobRecord {
  agentTaskId: string;
  command: string;
  startedAt: number;
  deadline: number | null;
  server?: { port: number; cwd: string };
  cancelRequested?: boolean;
  stoppedByUser?: true;
  launchError?: string;
  exit?: CommandProcessState;
  result?: SandboxCommandJob;
}

function emptyCommandJob(
  id: string,
  record: Pick<CommandJobRecord, "command" | "startedAt">,
  status: SandboxCommandJob["status"],
  error?: string,
): SandboxCommandJob {
  return {
    kind: "sandbox", command: record.command, jobId: id, status,
    exitCode: null, stdout: "", stderr: "", truncated: false,
    durationMs: Math.max(0, Date.now() - record.startedAt),
    ...(error ? { error } : {}),
  };
}

function commandJobSlot(record: CommandJobRecord) {
  return record.server ? serverJobSlot(record.server.port) : record.agentTaskId;
}

function summarizeCommandJob(jobId: string, record: CommandJobRecord): SandboxJobSummary {
  return {
    jobId,
    agentTaskId: record.agentTaskId,
    command: record.command,
    startedAt: record.startedAt,
    status: record.result?.status ?? (record.cancelRequested ? "stopping" : "running"),
    exitCode: record.result?.exitCode ?? null,
  };
}
interface SandboxConfiguration {
  userId: string;
  sandboxKey: string;
}

type StoredSandboxConfiguration = SandboxConfiguration & Partial<SandboxAllocation>;

interface StartAttempt {
  life: AbortSignal;
  signal: AbortSignal;
  progress?: (update?: SandboxStartProgress) => void;
  stage?: string;
}

function step<T>(attempt: StartAttempt, stage: string, run: () => Promise<T>) {
  attempt.signal.throwIfAborted();
  attempt.progress?.();
  attempt.stage = stage;
  return waitFor(run(), attempt.signal);
}

export class Sandbox extends withWorkspaceContainer(
  class extends DurableObject<Env> {},
) {
  private config: StoredSandboxConfiguration | null = null;
  private readonly backups = new DirectoryBackup(
    this.container,
    (init) => {
      const props = { ...init.props, sandbox: this.ctx.id.toString() };
      return this.ctx.exports.SandboxBackupGateway({ props });
    },
    { binding: "BACKUP_BUCKET", prefix: "backups/" },
  );
  private readonly starting = new Map<string, Promise<unknown>>();
  private stopping: Promise<void> | null = null;
  private restarting: Promise<void> | null = null;
  private life = new AbortController();
  private workspaceLife = new AbortController();
  private preparing = false;
  private restoreProgress: ((bytes: number) => void) | null = null;
  private monitoring: Promise<void> | null = null;
  private readonly usage = new SandboxUsageMeter(
    this.ctx.storage,
    () => readAiCreditRules(this.env),
    async (window) => {
      const { userId, sandboxKey } = await this.configuration();
      await recordSandboxUsage(
        this.env,
        await getTenantDb(userId, this.env, { allowDeletedTenant: true }),
        sandboxKey,
        window,
      );
    },
    () => resolveSandboxPrice(this.env),
    () => storedSandboxAllocation(this.config),
  );

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      await this.storedConfiguration();
      if (await this.usage.active()) await this.scheduleBilling();
    });
  }

  override getWorkspaceContainer() {
    this.workspaceLife.signal.throwIfAborted();
    return new SnapshotContainerAPI(this.ctx, containerInstance(this.config), {
      workspace: this.workspaceLife.signal,
      sandbox: this.life.signal,
    }, SANDBOX_CONTAINER_SNAPSHOT);
  }

  private lifeForStart() {
    if (this.restarting) throw new Error(SANDBOX_STOPPING_MESSAGE);
    if (!this.stopping && this.life.signal.aborted && !this.container.running) {
      this.life = new AbortController();
      this.workspaceLife = new AbortController();
    }
    this.life.signal.throwIfAborted();
    return this.life.signal;
  }

  private isRunning(life = this.life.signal) {
    return !life.aborted && this.container.running;
  }

  private get container(): Container {
    if (!this.ctx.container)
      throw new Error("No sandbox container is configured");
    return this.ctx.container;
  }

  private async storedConfiguration() {
    this.config ??=
      (await this.ctx.storage.get<StoredSandboxConfiguration>(CONFIG_KEY)) ?? null;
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
  }

  private selectInstance(config: SandboxConfiguration, signal: AbortSignal) {
    return this.shareStart("instance", async () => {
      const db = await getTenantDb(config.userId, this.env);
      const allocation = sandboxAllocation(await getSandboxInstancePreference(db));
      signal.throwIfAborted();
      if (this.container.running) return;
      if (
        this.config?.instanceType === allocation.instanceType &&
        this.config.diskGb === allocation.diskGb
      ) return;
      const next = { ...config, ...allocation };
      await this.ctx.storage.put(CONFIG_KEY, next);
      this.config = next;
    });
  }

  private async ensureRunning(attempt?: StartAttempt) {
    const life = attempt?.life ?? this.lifeForStart();
    const start = attempt ?? { life, signal: life };
    start.signal.throwIfAborted();
    const [config, owner] = await Promise.all([
      this.configuration(),
      this.workspaceOwner(),
    ]);
    try {
      await step(start, "billing and credits", async () => {
        if (this.container.running) await this.sampleUsage(true);
        else await this.usage.close();
      });
      await step(start, "credit check", () => this.assertCredits());
      if (!this.container.running)
        await step(start, "instance selection", () => this.selectInstance(config, start.signal));
      const startedAt = Date.now();
      try {
        await step(start, "workspace sync", () =>
          owner.syncSandbox(config.sandboxKey, undefined, (sync: SandboxSyncProgress) =>
            start.progress?.({
              stage: sync.direction === "push" ? "upload" : "download",
              fraction: sync.fraction,
            }),
          ),
        );
      } finally {
        if (this.container.running && !start.life.aborted)
          await this.sampleUsage(true, startedAt);
      }
      await step(start, "container inactivity timeout", () => this.updateInactivityTimeout());
    } catch (error) {
      if (start.signal.aborted) throw error;
      if (isSandboxSyncClosed(error)) throw new Error(SANDBOX_NOT_READY_MESSAGE);
      if (this.container.running)
        this.ctx.waitUntil(
          this.stop().catch((failure) =>
            log.error("sandbox", "stop after billing failure failed", failure),
          ),
        );
      throw error;
    }
    start.signal.throwIfAborted();
    return owner;
  }

  private async assertCredits() {
    const { userId } = await this.configuration();
    await assertTenantAvailable(this.env.HYPERDRIVE, userId);
    await assertCanSpendCredits(
      this.env,
      userId,
      await getTenantDb(userId, this.env),
    );
  }

  private async cpuSample(life?: AbortSignal) {
    if (!this.container.running || life?.aborted) return null;
    const deadline = AbortSignal.timeout(2000);
    return capture(
      this.container,
      [
        "sh",
        "-c",
        "cat /proc/sys/kernel/random/boot_id; cat /sys/fs/cgroup/cpu.stat",
      ],
      { signal: life ? AbortSignal.any([life, deadline]) : deadline },
    ).then(parseCpuSample, () => null);
  }

  private async scheduleBilling() {
    if ((await this.ctx.storage.getAlarm()) == null)
      await this.ctx.storage.setAlarm(Date.now() + SANDBOX_BILLING_INTERVAL_MS);
  }

  private async sampleUsage(activity = false, startedAt?: number) {
    const life = this.life.signal;
    const cpu = await this.cpuSample(life);
    if (life.aborted) return;
    if (!this.container.running) {
      await this.usage.close();
      return;
    }
    const lastActivity = await this.usage.update(
      Date.now(),
      cpu,
      activity,
      startedAt,
    );
    if (!life.aborted) {
      await this.scheduleBilling();
      if (!life.aborted) this.watchContainer();
    }
    return lastActivity;
  }

  private watchContainer() {
    if (this.monitoring) return;
    const monitor = this.container.monitor();
    this.monitoring = monitor
      .catch(() => {})
      .then(async () => {
        if (!this.container.running) await this.usage.close(Date.now());
      })
      .catch((error) =>
        log.error("sandbox", "final usage settlement failed", error),
      )
      .finally(() => {
        this.monitoring = null;
      });
    this.ctx.waitUntil(this.monitoring);
  }

  async alarm() {
    if (this.stopping) return;
    const life = this.life.signal;
    if (life.aborted && this.container.running) {
      await this.stop();
      return;
    }
    let stop = false;
    try {
      await this.refreshActiveCommandJobs();
      if (this.stopping || life !== this.life.signal) return;
      if (!this.container.running) {
        await this.usage.close();
        return;
      }
      if (life.aborted) return;
      const activityAt = await this.sampleUsage();
      stop =
        !this.starting.size &&
        !Object.keys(await this.activeCommandJobs()).some((slot) => !slot.startsWith(SERVER_JOB_PREFIX)) &&
        activityAt != null &&
        Date.now() - activityAt >= SANDBOX_IDLE_TIMEOUT_MS;
      if (!life.aborted && !stop) await this.assertCredits();
    } catch (error) {
      if (this.stopping || life !== this.life.signal) return;
      log.error("sandbox", "usage checkpoint failed", error);
      if (!this.isRunning(life)) throw error;
      stop = true;
    } finally {
      if (!this.stopping && life === this.life.signal && await this.usage.active())
        await this.scheduleBilling();
    }
    if (stop && this.isRunning(life)) await this.stop();
  }

  private async syncWorkspace(life = this.life.signal) {
    if (!this.isRunning(life)) return;
    const [config, owner] = await Promise.all([this.configuration(), this.workspaceOwner()]);
    if (this.isRunning(life)) await waitFor(owner.syncSandbox(config.sandboxKey), life);
  }

  runState(): SandboxRunState {
    if (this.stopping || this.restarting) return "stopping";
    if (this.preparing) return "starting";
    if (this.container.running) return "running";
    return this.starting.size ? "starting" : "stopped";
  }

  runtimeStatus() {
    const active = this.container.running ? storedSandboxAllocation(this.config) : null;
    return {
      status: this.runState(),
      activeInstanceType: active?.instanceType ?? null,
      activeDiskGb: active?.diskGb ?? null,
    };
  }

  stop() {
    return this.shutdown(false, true);
  }

  async destroy(discardWorkspace = false) {
    if (discardWorkspace) {
      await Promise.allSettled([...this.starting.values()]);
      await this.stopping?.catch(() => undefined);
    }
    await this.shutdown(discardWorkspace, false);
  }

  restart() {
    this.restarting ??= (async () => {
      await this.stopping?.catch(() => undefined);
      await this.shutdown(false, false);
      const config = await this.storedConfiguration();
      if (config)
        await removeSandboxRow(this.env, await getTenantDb(config.userId, this.env), config.sandboxKey);
    })().finally(() => {
      this.restarting = null;
    });
    return this.restarting;
  }

  private shutdown(discardWorkspace: boolean, saveSnapshot: boolean) {
    this.stopping ??= this.destroyContainer(discardWorkspace, saveSnapshot).finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  private async saveShutdownSnapshot(
    { userId, sandboxKey }: SandboxConfiguration,
    deadline: number,
  ) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    const signal = AbortSignal.timeout(remaining);
    try {
      await waitFor(
        getTenantDb(userId, this.env).then((db) =>
          recordSnapshot(this.env, db, sandboxKey, (ttl) => this.backupDirectory(ttl, signal), signal),
        ),
        signal,
      );
    } catch (error) {
      log.warn("sandbox", "shutdown snapshot did not finish", { error: errorMessage(error) });
    }
  }

  private async saveContainerSnapshot(sandboxKey: string) {
    const signal = AbortSignal.timeout(CONTAINER_SNAPSHOT_TIMEOUT_MS);
    const startedAt = Date.now();
    try {
      const checkpointed = await capture(
        this.container,
        ["sh", "-c", FLUSH_STORE],
        { signal },
      ).then(
        () => true,
        () => false,
      );
      signal.throwIfAborted();
      if (!this.container.running) return;
      const snapshot = await waitFor(
        this.container.snapshotContainer({ name: "workspace" }),
        signal,
      );
      await this.ctx.storage.put(CONTAINER_SNAPSHOT_KEY, snapshot);
      log.info("sandbox", "container snapshot saved", {
        sandboxKey,
        bytes: snapshot.size,
        checkpointed,
        elapsedMs: Date.now() - startedAt,
      });
    } catch (error) {
      log.warn("sandbox", "container snapshot did not finish", {
        sandboxKey,
        error: errorMessage(error),
        elapsedMs: Date.now() - startedAt,
      });
    }
  }

  private async isWorkspaceReady(signal?: AbortSignal) {
    return capture(this.container, [
      "sh", "-c", 'if [ -f "$1" ]; then printf ready; fi', "sh", READY_MARKER,
    ], { signal }).then(
      (output) => output === "ready",
      () => false,
    );
  }

  async prepareWorkspace(config: SandboxConfiguration): Promise<void> {
    const life = this.lifeForStart();
    const start = this.shareStart("workspace", async () => {
      const stall = new AbortController();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      let reported: { stage: string; at: number } | undefined;
      const progress = (update?: SandboxStartProgress) => {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => stall.abort(), WORKSPACE_START_STALL_MS);
        if (!update || !this.preparing || life.aborted) return;
        const now = Date.now();
        if (reported?.stage === update.stage && now - reported.at < START_PROGRESS_INTERVAL_MS) return;
        reported = { stage: update.stage, at: now };
        this.broadcastStatus(config.userId, "starting", update);
      };
      const signal = AbortSignal.any([life, stall.signal]);
      const attempt: StartAttempt = { life, signal, progress };
      try {
        this.preparing = !(
          this.container.running &&
          (await step(attempt, "initial readiness check", () =>
            this.isWorkspaceReady(signal),
          ))
        );
        await step(attempt, "configuration", () => this.configureWorkspace(config));
        if (!this.preparing) return;
        this.broadcastStatus(config.userId, "starting", { stage: "container" });
        await this.ensureRunning(attempt);
        const ready = await step(attempt, "workspace readiness check", () =>
          this.isWorkspaceReady(signal),
        );
        if (ready) return;
        this.preparing = true;
        this.broadcastStatus(config.userId, "starting", { stage: "dependencies" });
        await step(attempt, "dependency restore", () => this.restore(config, attempt));
        await step(attempt, "workspace ready marker", () =>
          this.markWorkspaceReady(signal),
        );
      } catch (error) {
        if (!stall.signal.aborted) throw error;
        life.throwIfAborted();
        log.warn("sandbox", "workspace preparation stalled", {
          sandboxKey: config.sandboxKey,
          stage: attempt.stage,
        });
        await this.cancelStartupSync(config.sandboxKey, life);
        throw new Error(SANDBOX_NOT_READY_MESSAGE);
      } finally {
        clearTimeout(watchdog);
        if (this.preparing && !life.aborted) {
          this.preparing = false;
          this.broadcastStatus(
            config.userId,
            this.container.running ? "running" : "stopped",
          );
          if (this.container.running)
            this.ctx.waitUntil(this.logStore(config.sandboxKey, life));
        }
      }
    });
    this.ctx.waitUntil(start.catch(() => {}));
    return start;
  }

  private logStore(sandboxKey: string, life: AbortSignal) {
    return capture(this.container, ["stat", "-c", "%s", SANDBOX_STORE_PATH], {
      signal: AbortSignal.any([life, AbortSignal.timeout(2000)]),
    }).then(
      (bytes) =>
        log.info("sandbox", "workspace store is on disk", {
          sandboxKey,
          bytes: Number(bytes),
        }),
      (error) => {
        if (life.aborted) return;
        log.warn("sandbox", "workspace store is not on disk", {
          sandboxKey,
          error: errorMessage(error),
        });
      },
    );
  }

  private async cancelStartupSync(sandboxKey: string, life: AbortSignal) {
    const signal = AbortSignal.timeout(SHUTDOWN_STEP_TIMEOUT_MS);
    try {
      const owner = await waitFor(this.workspaceOwner(), signal);
      life.throwIfAborted();
      await waitFor(owner.closeSandbox(sandboxKey, true), signal);
    } catch (error) {
      log.warn("sandbox", "failed to close the stalled workspace connection", {
        sandboxKey, error: errorMessage(error),
      });
    }
  }

  private broadcastStatus(userId: string, status: SandboxRunState, progress?: SandboxStartProgress) {
    this.ctx.waitUntil(
      broadcastToUser(this.env.UserData, userId, {
        type: "sandbox.status-changed",
        status,
        ...(progress ? { progress } : {}),
      }).catch(() => {}),
    );
  }

  private broadcastCommandJobs() {
    this.ctx.waitUntil(
      this.configuration()
        .then(({ userId }) => broadcastToUser(this.env.UserData, userId, {
          type: "sandbox.jobs-changed",
          tenantId: userId,
        }))
        .catch(() => {}),
    );
  }

  async reportRestoreProgress(bytes: number): Promise<void> {
    this.restoreProgress?.(bytes);
  }

  private async restore(
    { userId, sandboxKey }: SandboxConfiguration,
    { life, signal, progress }: Pick<StartAttempt, "life" | "signal" | "progress">,
  ) {
    const db = await getTenantDb(userId, this.env);
    const row = await getSandboxRow(db, sandboxKey);
    const backupJson = row?.backupJson;
    if (!backupJson) return;
    const backup: Backup = JSON.parse(backupJson);
    const deadline = Date.now() + Math.min(RESTORE_MAX_MS, backup.size / RESTORE_MIN_BYTES_PER_MS);
    let downloaded = 0;
    let percent = -1;
    const alive = setInterval(() => {
      const downloading = downloaded > 0 && downloaded < backup.size;
      if (!downloading && Date.now() < deadline) progress?.();
    }, WORKSPACE_START_STALL_MS / 3);
    this.restoreProgress = (bytes) => {
      if (!(backup.size > 0) || bytes <= downloaded) return;
      downloaded = bytes;
      const fraction = Math.min(1, bytes / backup.size) * RESTORE_DOWNLOAD_SHARE;
      const next = Math.round(fraction * 100);
      progress?.(next === percent ? undefined : { stage: "dependencies", fraction });
      percent = next;
    };
    try {
      await restoreBackup(this.container, this.backups, this.env.BACKUP_BUCKET, backup, signal);
    } catch (e) {
      if (!(e instanceof BackupGoneError)) {
        const retry = new Error(
          `workbench restore failed, will retry on next access: ${errorMessage(e)}`,
        );
        if (life.aborted) throw retry;
        if ((await this.ctx.storage.get<string>(RESTORE_FAILURE_KEY)) !== backup.id) {
          await this.ctx.storage.put(RESTORE_FAILURE_KEY, backup.id);
          throw retry;
        }
        log.warn("sandbox", "dropped a backup that failed to restore twice", {
          sandboxKey, bytes: backup.size, error: errorMessage(e),
        });
        await deleteBackup(this.env.BACKUP_BUCKET, backup.id);
      }
      await setSandboxBackup(db, row, null).catch(() => {});
    } finally {
      clearInterval(alive);
      this.restoreProgress = null;
    }
    await this.ctx.storage.delete(RESTORE_FAILURE_KEY);
  }

  private async markWorkspaceReady(signal: AbortSignal) {
    await capture(this.container, [
      "sh",
      "-c",
      'mkdir -p "$(dirname "$1")" "$2" && touch "$1"',
      "sh",
      READY_MARKER,
      WORKSPACE_ROOT,
    ], { signal });
  }

  private async closeWorkspace(sandboxKey: string, running: boolean, deadline: number) {
    const remaining = deadline - Date.now();
    const signal = remaining > 0
      ? AbortSignal.timeout(remaining)
      : AbortSignal.abort(new Error("Sandbox workspace save timed out"));
    const owner = await waitFor(
      this.workspaceOwner(),
      AbortSignal.timeout(Math.max(remaining, SHUTDOWN_STEP_TIMEOUT_MS)),
    );
    try {
      signal.throwIfAborted();
      if (running) await waitFor(owner.syncSandbox(sandboxKey, deadline), signal);
      signal.throwIfAborted();
      await waitFor(owner.closeSandbox(sandboxKey), signal);
    } catch (error) {
      log.warn("sandbox", "closing an incomplete workspace sync", {
        sandboxKey, error: errorMessage(error),
      });
      await waitFor(
        owner.closeSandbox(sandboxKey, true),
        AbortSignal.timeout(SHUTDOWN_STEP_TIMEOUT_MS),
      ).catch((failure) => {
        throw new Error(`Workspace connection did not close: ${errorMessage(failure)}`, { cause: failure });
      });
    }
  }

  private async terminateContainer() {
    const container = this.container;
    if (!container.running) return;
    try {
      await waitFor(container.destroy(), AbortSignal.timeout(CONTAINER_DESTROY_TIMEOUT_MS));
    } catch (error) {
      if (!container.running) return;
      log.warn("sandbox", "container destroy did not finish, sending SIGKILL", {
        error: errorMessage(error),
      });
      try {
        container.signal(SIGKILL);
        await waitFor(container.monitor(), AbortSignal.timeout(SHUTDOWN_STEP_TIMEOUT_MS));
      } catch (failure) {
        if (container.running) throw failure;
      }
      if (container.running) throw error;
    }
  }

  private async destroyContainer(discardWorkspace: boolean, saveSnapshot: boolean) {
    const deadline = Date.now() + WORKSPACE_SAVE_TIMEOUT_MS;
    const reason = new Error(SANDBOX_STOPPING_MESSAGE);
    this.life.abort(reason);
    this.starting.clear();
    const preparing = this.preparing;
    this.preparing = false;
    const config = await this.configuration().catch(() => null);
    const running = this.container.running;
    const canSave = !this.workspaceLife.signal.aborted;
    let snapshotKey: string | undefined;
    if (!saveSnapshot) await this.ctx.storage.delete(CONTAINER_SNAPSHOT_KEY);
    try {
      if (config && !discardWorkspace && canSave) {
        await this.closeWorkspace(config.sandboxKey, running, deadline);
        this.workspaceLife.abort(reason);
        if (saveSnapshot && this.container.running) {
          await this.saveShutdownSnapshot(config, deadline);
          if (SANDBOX_CONTAINER_SNAPSHOT) snapshotKey = config.sandboxKey;
        }
      }
    } finally {
      this.workspaceLife.abort(reason);
      const cpu = canSave
        ? await waitFor(this.cpuSample(), AbortSignal.timeout(2000)).catch(() => null)
        : null;
      if (snapshotKey && this.container.running) await this.saveContainerSnapshot(snapshotKey);
      const settlement = waitFor(
        this.usage.close(running ? Date.now() : undefined, cpu),
        AbortSignal.timeout(SHUTDOWN_STEP_TIMEOUT_MS),
      );
      const [compute, billing] = await Promise.allSettled([this.terminateContainer(), settlement]);
      if (compute.status === "fulfilled") await this.refreshActiveCommandJobs();
      if (compute.status === "fulfilled" && billing.status === "fulfilled")
        await this.ctx.storage.deleteAlarm();
      else await this.scheduleBilling();
      if (compute.status === "rejected")
        throw new Error(`Container did not stop: ${errorMessage(compute.reason)}`, { cause: compute.reason });
      if (config && (running || preparing)) this.broadcastStatus(config.userId, "stopped");
      if (billing.status === "rejected")
        throw new Error(`Usage was not settled: ${errorMessage(billing.reason)}`, { cause: billing.reason });
    }
  }

  async purge(options: { discardWorkspace?: boolean } = {}) {
    await this.destroy(options.discardWorkspace);
    this.config = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async execStream(command: string, options: SandboxExecOptions) {
    const { id, agentTaskId, waitMs } = options.job;
    await this.startCommandJob(id, agentTaskId, command, options);
    return streamCommandJob(
      emptyCommandJob(id, { command, startedAt: Date.now() }, "running"),
      async () => {
        const result = await this.sandboxCommandJob(agentTaskId, id);
        if (!result) throw new Error("Sandbox job not found");
        return result;
      },
      () => this.sandboxCommandJob(agentTaskId, id, true),
      Math.min(COMMAND_JOB_MAX_WAIT_MS, Math.max(0, waitMs)),
    );
  }

  private async activeCommandJobs(storage: Pick<DurableObjectStorage, "get"> = this.ctx.storage) {
    return (await storage.get<Record<string, string>>(ACTIVE_COMMAND_JOBS_KEY)) ?? {};
  }

  private async finishedCommandJobs(storage: Pick<DurableObjectStorage, "get">) {
    const stored = (await storage.get<(SandboxJobSummary | string)[]>(FINISHED_COMMAND_JOBS_KEY)) ?? [];
    return stored.filter((job): job is SandboxJobSummary => typeof job !== "string");
  }

  async listSandboxCommandJobs(agentTaskId?: string): Promise<SandboxJobSummary[]> {
    const jobs = await this.ctx.storage.transaction(async (storage) => {
      const ids = Object.values(await this.activeCommandJobs(storage));
      const records = ids.length
        ? await storage.get<CommandJobRecord>(ids.map(commandJobKey))
        : new Map<string, CommandJobRecord>();
      const running = ids.flatMap((id) => {
        const record = records.get(commandJobKey(id));
        return record ? [summarizeCommandJob(id, record)] : [];
      }).sort((a, b) => b.startedAt - a.startedAt);
      const recent = (await this.finishedCommandJobs(storage)).reverse();
      return [...running, ...recent].filter((job) => !agentTaskId || job.agentTaskId === agentTaskId);
    });
    const active = jobs.filter((job) =>
      commandJobPending(job) && !this.starting.has(commandJobLaunchKey(job.jobId)),
    );
    if (active.length) {
      this.ctx.waitUntil(Promise.allSettled(active.map(({ jobId }) => this.readSandboxCommandJob(jobId))));
    }
    return jobs;
  }

  async sandboxCommandJobOutput(id: string): Promise<SandboxJobOutput | null> {
    const job = await this.readSandboxCommandJob(id);
    if (!job) return null;
    return {
      status: job.status,
      stdout: stripAnsi(job.stdout),
      stderr: stripAnsi(job.stderr),
      truncated: job.truncated,
    };
  }

  private async refreshActiveCommandJobs() {
    await Promise.allSettled(
      Object.values(await this.activeCommandJobs()).map((id) => this.readSandboxCommandJob(id)),
    );
  }

  async stopSandboxCommandJob(id: string): Promise<SandboxJobSummary | null> {
    const life = this.life.signal;
    const record = await this.requestCommandJobCancellation(id, { stoppedByUser: true });
    if (!record) return null;
    if (!record.result && this.isRunning(life)) {
      this.ctx.waitUntil(readCommandJob(this.container, id, "cancel", life).catch((error) => {
        if (this.isRunning(life))
          log.warn("sandbox", "command stop signal failed", { jobId: id, error: errorMessage(error) });
      }));
    }
    return summarizeCommandJob(id, record);
  }

  private async requestCommandJobCancellation(
    id: string,
    options: { agentTaskId?: string; stoppedByUser?: true },
  ) {
    const key = commandJobKey(id);
    const cancellation = await this.ctx.storage.transaction(async (storage) => {
      const record = await storage.get<CommandJobRecord>(key);
      if (!record || (options.agentTaskId && record.agentTaskId !== options.agentTaskId)) return null;
      if (record.result || (record.cancelRequested && (!options.stoppedByUser || record.stoppedByUser)))
        return { record, changed: false };
      const updated: CommandJobRecord = {
        ...record,
        cancelRequested: true,
        ...(options.stoppedByUser ? { stoppedByUser: true } : {}),
      };
      await storage.put(key, updated);
      return { record: updated, changed: true };
    });
    if (cancellation?.changed) this.broadcastCommandJobs();
    return cancellation?.record ?? null;
  }

  private async updateInactivityTimeout(life = this.life.signal) {
    if (!this.isRunning(life)) return;
    const keys = Object.entries(await this.activeCommandJobs())
      .filter(([slot]) => !slot.startsWith(SERVER_JOB_PREFIX))
      .map(([, id]) => commandJobKey(id));
    const records = keys.length ? await this.ctx.storage.get<CommandJobRecord>(keys) : new Map<string, CommandJobRecord>();
    const nextDeadline = Math.max(Date.now(), ...[...records.values()].map((job) => job.deadline ?? 0));
    if (this.isRunning(life))
      await this.container.setInactivityTimeout(SANDBOX_IDLE_TIMEOUT_MS + Math.max(0, nextDeadline - Date.now()));
  }

  private startCommandJob(
    id: string,
    agentTaskId: string,
    command: string,
    options: SandboxExecOptions,
  ) {
    const key = commandJobKey(id);
    const life = this.lifeForStart();
    return this.shareStart(key, async () => {
      const existing = await this.ctx.storage.get<CommandJobRecord>(key);
      if (existing) {
        if (existing.agentTaskId !== agentTaskId || existing.command !== command)
          throw new Error("Sandbox job ID belongs to another command");
        return;
      }

      life.throwIfAborted();
      await this.ensureRunning();
      life.throwIfAborted();
      const timeoutMs = Math.min(COMMAND_JOB_MAX_MS, Math.max(1000, options.timeout ?? 300_000));
      const startedAt = Date.now();
      const record: CommandJobRecord = { agentTaskId, command, startedAt, deadline: startedAt + timeoutMs };
      await this.launchJob(id, record, options.cwd ?? WORKSPACE_ROOT, life);
    });
  }

  private launchJob(id: string, record: CommandJobRecord, cwd: string, life: AbortSignal) {
    const slot = commandJobSlot(record);
    return this.shareStart(commandJobLaunchKey(id), async () => {
      await this.ctx.storage.transaction(async (storage) => {
        const active = await this.activeCommandJobs(storage);
        life.throwIfAborted();
        if (active[slot])
          throw new Error(`Sandbox job ${active[slot]} is still running. Check it with sandbox_job.`);
        await storage.put({
          [commandJobKey(id)]: record,
          [ACTIVE_COMMAND_JOBS_KEY]: { ...active, [slot]: id },
        });
      });
      const key = commandJobKey(id);
      try {
        if (record.deadline !== null) await this.updateInactivityTimeout(life);
        const stored = await this.ctx.storage.get<CommandJobRecord | Record<string, string>>(
          [key, ACTIVE_COMMAND_JOBS_KEY],
        );
        const reserved = stored.get(key) as CommandJobRecord | undefined;
        const active = stored.get(ACTIVE_COMMAND_JOBS_KEY) as Record<string, string> | undefined;
        if (!reserved || reserved.result || active?.[slot] !== id) return;
        if (reserved.cancelRequested) {
          await this.finishCommandJob(id, reserved, emptyCommandJob(id, reserved, "cancelled"));
          return;
        }
        if (!this.isRunning(life)) throw new Error("the sandbox is not running");
      } catch (error) {
        if (life.aborted) return;
        await this.finishCommandJob(
          id, record, emptyCommandJob(id, record, "failed", `Could not start the command: ${errorMessage(error)}`),
        );
        this.ctx.waitUntil(this.updateInactivityTimeout(life).catch(() => {}));
        return;
      }
      try {
        const timeoutMs = record.deadline === null ? 0 : record.deadline - record.startedAt;
        await launchCommandJob(this.container, id, record.command, cwd, timeoutMs, life);
      } catch (error) {
        if (life.aborted) return;
        const launchError = errorMessage(error);
        log.warn("sandbox", "command job launch was not confirmed", { jobId: id, error: launchError });
        await this.ctx.storage.transaction(async (storage) => {
          const current = await storage.get<CommandJobRecord>(key);
          if (current && !current.result) await storage.put(key, { ...current, launchError });
        });
      }
      this.broadcastCommandJobs();
    });
  }

  sandboxCommandJob(agentTaskId: string, id: string, cancel = false) {
    return this.readSandboxCommandJob(id, { agentTaskId, cancel });
  }

  private async readSandboxCommandJob(
    id: string,
    { agentTaskId, cancel }: { agentTaskId?: string; cancel?: boolean } = {},
  ) {
    const life = this.life.signal;
    const key = commandJobKey(id);
    const record = cancel
      ? await this.requestCommandJobCancellation(id, { agentTaskId })
      : await this.ctx.storage.get<CommandJobRecord>(key);
    if (!record || (agentTaskId !== undefined && record.agentTaskId !== agentTaskId)) return null;
    if (record.result) return record.result;
    if (cancel && this.isRunning(life)) await readCommandJob(this.container, id, "cancel", life).catch((error) => {
      if (this.isRunning(life)) throw error;
    });

    return this.shareStart(`${key}:read`, async () => {
      const current = cancel ? await this.ctx.storage.get<CommandJobRecord>(key) ?? record : record;
      if (current.result) return current.result;
      const now = Date.now();
      const deadline = current.deadline === null ? Infinity : current.deadline + COMMAND_JOB_STALE_MS;
      const stale = (updatedAt: number) => now - updatedAt >= COMMAND_JOB_STALE_MS || now > deadline;
      const launching = this.starting.has(commandJobLaunchKey(id));
      const reading = current.exit || !this.isRunning(life)
        ? null
        : await readCommandJob(
            this.container, id, current.cancelRequested ? "cancel" : "read", life,
          ).catch((error) => {
            if (this.isRunning(life) && now <= deadline) throw error;
            return null;
          });
      let state = current.exit ?? reading?.state ?? null;
      const view = (status: SandboxCommandJob["status"], error = state?.error): SandboxCommandJob => ({
        kind: "sandbox",
        command: current.command,
        jobId: id,
        status,
        exitCode: commandJobPending({ status }) ? null : state?.exitCode ?? null,
        stdout: state?.stdout ?? "",
        stderr: state?.stderr ?? "",
        truncated: state?.truncated ?? false,
        durationMs: Math.max(
          0, (commandJobPending({ status }) ? now : state?.updatedAt ?? now) - current.startedAt,
        ),
        ...(error ? { error } : {}),
        ...(current.stoppedByUser ? { stoppedByUser: true } : {}),
      });
      const pending = view(current.cancelRequested ? "stopping" : "running");
      if (!this.container.running)
        return this.closeCommandJob(id, current, view(
          "failed",
          state && !commandJobPending(state)
            ? "Sandbox stopped before the command's files were saved"
            : "Sandbox stopped before the command result was collected",
        ), life);
      if (life.aborted) return view("stopping");

      if (!state || commandJobPending(state)) {
        if (launching || !reading) return pending;
        if (reading.alive) {
          if (stale(state?.updatedAt ?? current.startedAt) && (current.cancelRequested || now > deadline))
            this.ctx.waitUntil(readCommandJob(this.container, id, "kill", life).catch(() => {}));
          return pending;
        }
        if (!state && !stale(current.startedAt)) return pending;
        if (!state && !current.cancelRequested &&
          !(await readCommandJob(this.container, id, "cancel", life).then(() => true, () => false)))
          return pending;
        state = {
          stdout: "", stderr: "", truncated: false,
          ...state,
          exitCode: null,
          updatedAt: now,
          ...(current.cancelRequested ? { status: "cancelled" } : {
            status: "failed",
            error: state || !current.launchError
              ? "Sandbox command ended without reporting a result"
              : `Sandbox command did not start: ${current.launchError}`,
          }),
        };
      }

      const exit = state;
      if (!current.exit) await this.ctx.storage.transaction(async (storage) => {
        const latest = await storage.get<CommandJobRecord>(key);
        if (latest && !latest.result) await storage.put(key, { ...latest, exit });
      });
      const saved = await Promise.race([
        this.saveCommandJob(id, current, view(exit.status), life),
        wait(COMMAND_JOB_SAVE_GRACE_MS).then(() => null),
      ]);
      return saved ?? pending;
    });
  }

  private saveCommandJob(
    id: string,
    record: CommandJobRecord,
    exited: SandboxCommandJob,
    life: AbortSignal,
  ) {
    const saving = this.shareStart(`${commandJobKey(id)}:save`, async () => {
      let result = exited;
      try {
        await this.syncWorkspace(life);
        if (!this.isRunning(life)) throw new Error("Sandbox stopped");
      } catch (error) {
        result = {
          ...result,
          status: "failed",
          error: `Could not confirm workspace sync: ${errorMessage(error)}`,
        };
      }
      return this.closeCommandJob(id, record, result, life);
    });
    this.ctx.waitUntil(saving.catch(() => {}));
    return saving;
  }

  private async closeCommandJob(
    id: string,
    record: CommandJobRecord,
    result: SandboxCommandJob,
    life: AbortSignal,
  ) {
    const saved = await this.finishCommandJob(id, record, result);
    if (this.isRunning(life)) {
      this.ctx.waitUntil(removeCommandJob(this.container, id, life).catch(() => {}));
      this.ctx.waitUntil(this.updateInactivityTimeout(life).catch(() => {}));
    }
    this.ctx.waitUntil(this.usage.touch(Date.now()).catch(() => {}));
    return saved;
  }

  private async finishCommandJob(id: string, record: CommandJobRecord, result: SandboxCommandJob) {
    const job = await this.ctx.storage.transaction(async (storage) => {
      const key = commandJobKey(id);
      const current = await storage.get<CommandJobRecord>(key);
      if (current?.result) return current.result;
      const { exit: _exit, launchError: _launchError, ...kept } = current ?? record;
      const saved: CommandJobRecord = {
        ...kept,
        result: {
          ...result,
          ...(current?.stoppedByUser ? { stoppedByUser: true as const } : {}),
        },
      };
      const active = await this.activeCommandJobs(storage);
      const slot = commandJobSlot(record);
      if (active[slot] === id) delete active[slot];
      const finished = await this.finishedCommandJobs(storage);
      finished.push(summarizeCommandJob(id, saved));
      const evicted = finished.splice(0, Math.max(0, finished.length - 32)).map((job) =>
        commandJobKey(job.jobId),
      );
      const old = evicted.length
        ? await storage.get<CommandJobRecord>(evicted)
        : new Map<string, CommandJobRecord>();
      await storage.put({
        ...Object.fromEntries([...old].flatMap(([oldKey, job]) => job.result ? [[oldKey, {
          ...job,
          result: { ...job.result, stdout: "", stderr: "", truncated: true },
        }]] : [])),
        [ACTIVE_COMMAND_JOBS_KEY]: active,
        [FINISHED_COMMAND_JOBS_KEY]: finished,
        [key]: saved,
      });
      return saved.result!;
    });
    this.broadcastCommandJobs();
    return job;
  }

  async fetch(request: Request) {
    const actorUserId = request.headers.get(ACTOR_USER_ID_HEADER);
    if (!actorUserId) return new Response("Authentication required", { status: 401 });
    const { userId } = await this.configuration();
    const authorize = async () => {
      assertTenantWritable(await getTenantContextById(this.env.HYPERDRIVE, actorUserId, userId));
    };
    const life = this.life.signal;
    const deadline = new AbortController();
    const timeout = setTimeout(
      () => deadline.abort(new Error(SANDBOX_NOT_READY_MESSAGE)),
      TERMINAL_OPEN_TIMEOUT_MS,
    );
    const signal = AbortSignal.any([deadline.signal, life]);
    try {
      await waitFor(authorize(), signal);
      life.throwIfAborted();
      if (!this.container.running || !(await waitFor(this.isWorkspaceReady(signal), signal)))
        throw new Error(SANDBOX_NOT_READY_MESSAGE);
      return await waitFor(openTerminal(this.container, request, {
        cwd: WORKSPACE_ROOT,
        authorize,
        beforeOpen: () => life.throwIfAborted(),
        signal,
        lifetime: life,
        touch: () => this.usage.touch(Date.now()),
        synchronize: () => this.syncWorkspace(life),
      }), signal);
    } catch (error) {
      if (deadline.signal.aborted) throw new Error(SANDBOX_NOT_READY_MESSAGE);
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async createBackup(options: { ttl: number }): Promise<Backup | null> {
    const life = this.life.signal;
    if (!this.isRunning(life) || this.preparing) return null;
    try {
      if (!(await this.isWorkspaceReady(life)) || !this.isRunning(life)) return null;
      await this.syncWorkspace(life);
      return this.isRunning(life) ? await this.backupDirectory(options.ttl, life) : null;
    } catch (error) {
      if (!this.isRunning(life) || isSandboxSyncClosed(error)) return null;
      throw error;
    }
  }

  private async backupDirectory(ttl: number, signal?: AbortSignal): Promise<Backup | null> {
    signal?.throwIfAborted();
    if (!this.container.running || !(await this.isWorkspaceReady(signal))) return null;
    await capture(this.container, ["mkdir", "-p", SANDBOX_LOCAL_DIR], { signal });
    return saveBackup(
      this.backups,
      this.env.BACKUP_BUCKET,
      SANDBOX_LOCAL_DIR,
      Date.now() + ttl * 1000,
      signal,
    );
  }

  async startServer(options: {
    agentTaskId: string;
    command: string;
    cwd?: string;
    port: number;
    readyTimeoutMs: number;
  }) {
    this.checkPort(options.port);
    const key = `server-${options.port}`;
    const cwd = options.cwd ?? WORKSPACE_ROOT;
    const life = this.lifeForStart();
    const dir = `${SANDBOX_STATE_DIR}/servers/${options.port}`;
    const spec = processSpec(cwd, options.command);
    const server = await this.shareStart(key, async () => {
      await this.ensureRunning();
      const activeId = (await this.activeCommandJobs())[serverJobSlot(options.port)];
      if (activeId) {
        const record = await this.ctx.storage.get<CommandJobRecord>(commandJobKey(activeId));
        const job = await this.readSandboxCommandJob(activeId);
        if (record?.server && job && commandJobPending(job)) {
          return {
            spec: processSpec(record.server.cwd, record.command),
            jobId: activeId,
            agentTaskId: record.agentTaskId,
          };
        }
      }

      const legacySpec = await runningProcess(this.container, dir, life);
      if (legacySpec) return { spec: legacySpec, jobId: null, agentTaskId: null };

      const jobId = crypto.randomUUID();
      await this.launchJob(jobId, {
        agentTaskId: options.agentTaskId,
        command: options.command,
        startedAt: Date.now(),
        deadline: null,
        server: { port: options.port, cwd },
      }, cwd, life);
      return { spec, jobId, agentTaskId: options.agentTaskId };
    });

    if (server.spec !== spec) {
      return {
        processId: key,
        status: "port_in_use",
        ready: false,
        logsTail: `Port ${options.port} is already used by another server (${server.spec}). Pick a different port.`,
      };
    }
    let ready = false;
    const deadline = Date.now() + options.readyTimeoutMs;
    while (Date.now() < deadline) {
      life.throwIfAborted();
      try {
        const response = await this.container
          .getTcpPort(options.port)
          .fetch("http://server/", { signal: AbortSignal.any([life, AbortSignal.timeout(1000)]) });
        await response.body?.cancel();
        ready = true;
        break;
      } catch {
        await wait();
      }
    }
    life.throwIfAborted();
    if (server.jobId) {
      const job = await this.readSandboxCommandJob(server.jobId);
      const status = job?.status ?? "exited";
      return {
        processId: key,
        ...(server.agentTaskId === options.agentTaskId ? { jobId: server.jobId } : {}),
        status,
        ready: ready && status === "running",
        logsTail: [job?.stdout, job?.stderr, job?.error].filter(Boolean).join("\n").slice(-2000),
      };
    }
    const [status, ...logs] = (await processStatus(this.container, dir, life)).split("\n");
    return { processId: key, status, ready, logsTail: logs.join("\n") };
  }

  async openTunnel(port: number) {
    this.checkPort(port);
    return this.shareStart(`tunnel-${port}`, async () => {
      const life = this.lifeForStart();
      await this.ensureRunning();
      const dir = `${SANDBOX_STATE_DIR}/tunnels/${port}`;
      await startProcess(this.container, dir, [
        "cloudflared",
        "tunnel",
        "--no-autoupdate",
        "--url",
        `http://localhost:${port}`,
      ], undefined, "", life);
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const status = await connectedTunnelUrl(this.container, dir, life);
        if (status) return status.split("\n")[0];
        await wait();
      }
      throw new Error("Preview tunnel did not connect within 30 seconds");
    });
  }

  private shareStart<T>(key: string, start: () => Promise<T>): Promise<T> {
    const existing = this.starting.get(key);
    if (existing) return existing as Promise<T>;
    const run = start().finally(() => {
      if (this.starting.get(key) === run) this.starting.delete(key);
    });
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
