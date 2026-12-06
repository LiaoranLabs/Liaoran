import { readExecEvents } from "../../agent/sandbox/exec";
import {
  COMMAND_JOB_MAX_MS,
  COMMAND_JOB_WAIT_MS,
  COMMAND_OUTPUT_CAP,
  commandJobPending,
  type SandboxCommandJob,
} from "../../agent/sandbox/command-job";
import {
  stripAnsi,
  toolErr,
  toolOk,
  type SandboxExecResult,
} from "@liaoran/shared/agent/tool-results";
import { Type, type Static } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";
import { asBillingLimitError } from "../billing/errors";
import { errorMessage } from "../log";
import { deriveStableEntityId } from "../stable-entity-id";

const BROADCAST_INTERVAL_MS = 250;
const COMMAND_JOB_RESULT_GRACE_MS = 60_000;

const Parameters = Type.Object({
  command: Type.String({
    description:
      "Shell command. cwd defaults to the project workspace directory.",
  }),
  cwd: Type.Optional(Type.String()),
  timeoutSeconds: Type.Optional(
    Type.Number({ minimum: 1, maximum: 3600, description: "Command execution limit in seconds. Default 300. Max 3600." }),
  ),
  waitSeconds: Type.Optional(
    Type.Number({ minimum: 0, maximum: 60, description: "How long to wait for a result before returning a job ID. Default 10. Use 0 to return immediately." }),
  ),
});
type Args = Static<typeof Parameters>;

export function createSandboxTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox) return null;

  if ("blockedReason" in sandbox) {
    return tool({
      description:
        "Run a shell command in the user's sandbox container. CURRENTLY DISABLED for this run — calls return the reason instead of executing.",
      inputSchema: typeboxSchema(Parameters),
      execute: async () => toolErr("sandbox_disabled", sandbox.blockedReason),
    });
  }
  const execDeps = sandbox;

  let execChain: Promise<unknown> = Promise.resolve();
  return tool({
    description:
      "Run a shell command in the user's Linux container, shared by all of their projects. Starting the container is slow and its running time is billed to the user. Use this for installing dependencies, building, running tests or scripts, git or another CLI. Use file and web tools for their own operations. /workspace is synchronized before execution and after the command stops. cwd defaults to the project workspace directory. Dependencies in node_modules or .venv stay local to the container. A command still running after waitSeconds returns a jobId. It continues in the background and this run is notified when it finishes. Use sandbox_job to list, check or cancel jobs. Wait for completion before using its outputs or starting a dependent command. Non-zero exit codes are returned as data. If a result has stoppedByUser, leave that command stopped until the user asks to run it again.",
    inputSchema: typeboxSchema(Parameters),
    execute: (args, options) => {
      const run = execChain.then(() => runExec(args, options));
      execChain = run.catch(() => {});

      return run.then((r) => toolOk(r));
    },

    toModelOutput: ({ output }: { output: unknown }) => ({
      type: "text" as const,
      value: typeof output === "string" ? output : JSON.stringify(output),
    }),
  });

  async function runExec(
    args: Args,
    options: { toolCallId?: string; abortSignal?: AbortSignal },
  ): Promise<SandboxExecResult> {
    const started = Date.now();
    const command = args.command;
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let exitCode: number | null = null;
    let error: string | undefined;
    let lastFlush = 0;
    let job: SandboxCommandJob | undefined;

    const push = async (stream: "stdout" | "stderr", data: string) => {
      const cur = stream === "stdout" ? stdout : stderr;
      if (cur.length + data.length > COMMAND_OUTPUT_CAP) {
        data = data.slice(0, Math.max(0, COMMAND_OUTPUT_CAP - cur.length));
        truncated = true;
      }
      if (stream === "stdout") stdout += data;
      else stderr += data;
      const now = Date.now();
      if (data && now - lastFlush >= BROADCAST_INTERVAL_MS) {
        lastFlush = now;

        void deps
          .broadcast({
            type: "sandbox.exec.chunk",
            agentTaskId: deps.agentTaskId,
            stream,
            data,
          })
          .catch(() => {});
      }
    };

    const timeoutMs = Math.min((args.timeoutSeconds ?? 300) * 1000, COMMAND_JOB_MAX_MS);
    const waitMs = args.waitSeconds === undefined ? COMMAND_JOB_WAIT_MS : args.waitSeconds * 1000;

    const abort = new AbortController();
    let abortTimer: ReturnType<typeof setTimeout> | undefined;
    let id: string | undefined;
    const signal = options.abortSignal
      ? AbortSignal.any([options.abortSignal, abort.signal])
      : abort.signal;
    try {
      signal.throwIfAborted();
      const session = await execDeps.getExec();
      signal.throwIfAborted();
      id = await deriveStableEntityId(
        "sandbox-command", deps.agentTaskId, options.toolCallId ?? crypto.randomUUID(),
      );
      const stream = await session.execStream(command, {
        cwd: args.cwd,
        timeout: timeoutMs,
        job: { id, agentTaskId: deps.agentTaskId, waitMs },
      });
      abortTimer = setTimeout(() => abort.abort(), waitMs + COMMAND_JOB_RESULT_GRACE_MS);
      for await (const event of readExecEvents(stream, signal)) {
        if (event.type === "stdout" || event.type === "stderr") await push(event.type, event.data);
        else if (event.type === "job") {
          job = event.job;
          exitCode = job.exitCode;
          if (!commandJobPending(job)) continue;
          signal.throwIfAborted();
          await execDeps.jobs.watch(job.jobId);
        }
      }
    } catch (e) {
      if (id && (options.abortSignal?.aborted || (job && commandJobPending(job))))
        await execDeps.jobs.get(id, true).catch(() => {});
      const billing = asBillingLimitError(e);
      if (billing) throw billing;
      error = errorMessage(e);
      if (abort.signal.aborted) error = "Sandbox command result was not received within the wait window";
    } finally {
      clearTimeout(abortTimer);
    }

    const jobResult = job && !error ? cleanJobOutput(job) : undefined;
    if (jobResult && commandJobPending(jobResult)) return jobResult;

    await deps
      .broadcast({
        type: "sandbox.exec.done",
        agentTaskId: deps.agentTaskId,
        exitCode,
      })
      .catch(() => {});

    return jobResult ?? {
      kind: "sandbox",
      command,
      exitCode,
      stdout: stripAnsi(stdout),
      stderr: stripAnsi(stderr),
      truncated,
      durationMs: Date.now() - started,
      ...(error ? { error } : {}),
    };
  }
}

function cleanJobOutput(job: SandboxCommandJob): SandboxCommandJob {
  return { ...job, stdout: stripAnsi(job.stdout), stderr: stripAnsi(job.stderr) };
}

export function createSandboxJobTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox || "blockedReason" in sandbox) return null;
  const jobs = sandbox.jobs;
  return tool({
    description: "List active and recent shell jobs and preview servers from this run by omitting jobId. Pass a jobId to read its status and retained output, and set cancel to request that it stop. Leave a command with stoppedByUser stopped until the user asks to run it again.",
    inputSchema: typeboxSchema(Type.Object({
      jobId: Type.Optional(Type.String()),
      cancel: Type.Optional(Type.Boolean()),
    })),
    execute: async ({ jobId, cancel }) => {
      try {
        if (!jobId) return cancel
          ? toolErr("sandbox_job_id_required", "Pass a jobId to stop a sandbox job")
          : toolOk(await jobs.list());
        const job = await jobs.get(jobId, cancel);
        return job ? toolOk(cleanJobOutput(job)) : toolErr("sandbox_job_not_found", "Sandbox job not found in this run");
      } catch (error) {
        return toolErr("sandbox_job_failed", errorMessage(error));
      }
    },
  });
}
