import type { SandboxExecResult } from "@liaoran/shared/agent/tool-results";
import {
  isSandboxJobPending,
  SANDBOX_JOB_STATUS_LABEL_KEYS,
  type SandboxJobStatus,
} from "@liaoran/shared/agent/sandbox-tools";
import { capture, CURRENT_PROCESS, startProcess, wait } from "./processes";
import { SANDBOX_STATE_DIR } from "./staging";
import { encodeExecEvent, type SandboxExecEvent } from "./exec";

export const COMMAND_JOB_MAX_MS = 60 * 60_000;
export const COMMAND_JOB_WAIT_MS = 10_000;
export const COMMAND_JOB_MAX_WAIT_MS = 60_000;
export const COMMAND_OUTPUT_CAP = 64 * 1024;

export type SandboxCommandJob = SandboxExecResult & {
  jobId: string;
  status: SandboxJobStatus;
  stoppedByUser?: true;
};

export function commandJobOutcome(job: unknown) {
  const { status, exitCode } = (job ?? {}) as Record<string, unknown>;
  return PROCESS_STATUSES.includes(status) &&
    !isSandboxJobPending(status as SandboxJobStatus) &&
    (exitCode === null || Number.isInteger(exitCode))
    ? { status: status as SandboxJobStatus, exitCode: exitCode as number | null }
    : null;
}

export function commandJobPending(job: Pick<SandboxCommandJob, "status">) {
  return isSandboxJobPending(job.status);
}

export type CommandProcessState = Pick<
  SandboxCommandJob,
  "status" | "exitCode" | "stdout" | "stderr" | "truncated" | "error"
> & { updatedAt: number };

const RUNNER = String.raw`
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const [dir, timeout, cap, command] = process.argv.slice(1);
const state = { status: 'running', exitCode: null, stdout: '', stderr: '', truncated: false };
function save() {
  fs.writeFileSync(dir + '/state.tmp', JSON.stringify({ ...state, updatedAt: Date.now() }));
  fs.renameSync(dir + '/state.tmp', dir + '/state');
}
if (fs.existsSync(dir + '/cancel')) {
  state.status = 'cancelled';
  save();
  process.exit(0);
}
const service = timeout === '0';
const args = service ? ['-lc', command] : ['--signal=TERM', '--kill-after=5s', timeout + 's', 'bash', '-lc', command];
const child = spawn(service ? 'bash' : 'timeout', args, {
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
if (child.pid !== undefined) fs.writeFileSync(dir + '/group', String(child.pid));
let killTimer;
function signalService(signal) {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') state.error = error.message;
  }
}
let changed = true;
for (const stream of ['stdout', 'stderr']) {
  child[stream].setEncoding('utf8').on('data', (chunk) => {
    const room = Number(cap) - state[stream].length;
    const cut = chunk.length > room;
    changed ||= room > 0 || (cut && !state.truncated);
    state[stream] = service
      ? (state[stream] + chunk).slice(-Number(cap))
      : state[stream] + chunk.slice(0, Math.max(0, room));
    state.truncated ||= cut;
  });
}
let publishedAt = Date.now();
save();
const timer = setInterval(() => {
  if (state.status === 'running' && fs.existsSync(dir + '/cancel')) {
    state.status = 'stopping';
    if (service) {
      signalService('SIGTERM');
      killTimer = setTimeout(() => signalService('SIGKILL'), 5000);
    } else child.kill('SIGTERM');
    changed = true;
  }
  if (changed || Date.now() - publishedAt >= 5000) {
    save();
    publishedAt = Date.now();
    changed = false;
  }
}, 250);
child.on('error', (error) => {
  state.error = error.message;
});
child.on('close', (code, signal) => {
  clearInterval(timer);
  clearTimeout(killTimer);
  state.exitCode = code;
  if (state.status === 'stopping') {
    if (service) signalService('SIGKILL');
    state.status = 'cancelled';
  }
  else if (state.error || signal) {
    state.status = 'failed';
    state.error ||= 'Command terminated by ' + signal;
  } else state.status = 'completed';
  save();
});
`;

function jobDirectory(id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
    throw new TypeError("Invalid sandbox job ID");
  return `${SANDBOX_STATE_DIR}/commands/${id}`;
}

export function launchCommandJob(
  container: Container,
  jobId: string,
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const dir = jobDirectory(jobId);
  return startProcess(
    container,
    dir,
    ["node", "-e", RUNNER, "--", dir, String(timeoutMs / 1000), String(COMMAND_OUTPUT_CAP), command],
    cwd,
    "",
    signal,
  );
}

const READ = `${CURRENT_PROCESS}
if [ "$2" != read ]; then mkdir -p "$1" && touch "$1/cancel"; fi
status=gone
if current "$1"; then
  group=$(cat "$1/group" 2>/dev/null)
  runner() { kill -s 0 "$pid" 2>/dev/null; }
  workload() { [ -n "$group" ] && kill -s 0 -- "-$group" 2>/dev/null; }
  if [ "$2" = kill ]; then kill -s KILL "$pid" 2>/dev/null; fi
  if ! runner && workload; then kill -s KILL -- "-$group" 2>/dev/null; fi
  if runner || workload; then status=alive; fi
fi
echo "$status"
if [ -f "$1/state" ]; then cat "$1/state"; fi`;

export async function readCommandJob(
  container: Container,
  jobId: string,
  action: "read" | "cancel" | "kill",
  signal?: AbortSignal,
): Promise<{ alive: boolean; state: CommandProcessState | null }> {
  const dir = jobDirectory(jobId);
  const deadline = AbortSignal.timeout(5000);
  const [alive, raw] = (await capture(
    container,
    ["sh", "-c", READ, "sh", dir, action],
    { signal: signal ? AbortSignal.any([signal, deadline]) : deadline },
  )).split("\n");
  return { alive: alive === "alive", state: raw ? parseProcessState(JSON.parse(raw)) : null };
}

const PROCESS_STATUSES: readonly unknown[] = Object.keys(SANDBOX_JOB_STATUS_LABEL_KEYS);

function parseProcessState(value: unknown): CommandProcessState {
  const state = value as Record<string, unknown> | null;
  if (
    typeof state !== "object" || state === null ||
    !PROCESS_STATUSES.includes(state.status) ||
    !(state.exitCode === null || Number.isInteger(state.exitCode)) ||
    typeof state.stdout !== "string" || typeof state.stderr !== "string" ||
    typeof state.truncated !== "boolean" || typeof state.updatedAt !== "number" ||
    !(state.error === undefined || typeof state.error === "string")
  )
    throw new Error("Sandbox job state is not valid");
  return {
    status: state.status as SandboxJobStatus,
    exitCode: state.exitCode as number | null,
    stdout: state.stdout.slice(0, COMMAND_OUTPUT_CAP),
    stderr: state.stderr.slice(0, COMMAND_OUTPUT_CAP),
    truncated: state.truncated,
    updatedAt: state.updatedAt,
    ...(state.error === undefined ? {} : { error: state.error.slice(0, 2000) }),
  };
}

export function removeCommandJob(container: Container, jobId: string, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(5000);
  return capture(container, ["rm", "-rf", "--", jobDirectory(jobId)], {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
}

export function streamCommandJob(
  initial: SandboxCommandJob,
  read: () => Promise<SandboxCommandJob>,
  cancel: () => Promise<unknown>,
  waitMs: number,
) {
  const deadline = Date.now() + waitMs;
  const expired = wait(waitMs);
  const offset = { stdout: 0, stderr: 0 };
  let last = initial;
  let ended = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const send = (event: SandboxExecEvent) =>
        controller.enqueue(encodeExecEvent(event));
      for (;;) {
        const job = await Promise.race([read().catch(() => last), expired.then(() => last)]);
        last = job;
        if (ended) return;
        let wroteOutput = false;
        for (const type of ["stdout", "stderr"] as const) {
          const data = job[type].slice(offset[type]);
          offset[type] = job[type].length;
          if (data) {
            send({ type, data });
            wroteOutput = true;
          }
        }
        if (!commandJobPending(job) || Date.now() >= deadline) {
          ended = true;
          send({ type: "job", job });
          controller.close();
          return;
        }
        await wait(Math.min(500, Math.max(0, deadline - Date.now())));
        if (ended || wroteOutput) return;
      }
    },
    async cancel() {
      if (ended) return;
      ended = true;
      await cancel();
    },
  });
}
