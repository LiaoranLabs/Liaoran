/**
 * `sandbox` — run a shell command in the project's sandbox workbench
 * (per-run session). Registered like every
 * cloud tool; deps.sandbox is present only when the agent opted in via
 * botConfig.tools AND the env has the Sandbox binding — absent, the
 * builder returns null and the name is skipped. Plan gating (max) is
 * call-time via the catalog planGate; blocked calls substitute a plain
 * string, so toModelOutput MUST tolerate strings.
 */
import { parseSSEStream, type ExecEvent } from "@cloudflare/sandbox";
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

const OUTPUT_CAP_BYTES = 64 * 1024;
const MAX_TIMEOUT_MS = 10 * 60_000;
const BROADCAST_INTERVAL_MS = 250;
/** Extra time past the container-side timeout before the worker aborts
 * the stream itself. The container kill is preferred (clean complete/
 * error event); the abort is the guarantee that a sandbox call — and
 * the serial exec chain queued behind it — can never hang forever. */
const TIMEOUT_ABORT_GRACE_MS = 10_000;

const Parameters = Type.Object({
  command: Type.String({
    description: "Shell command. cwd defaults to /workspace/project.",
  }),
  cwd: Type.Optional(Type.String()),
  timeoutSeconds: Type.Optional(
    Type.Number({ description: "Default 300. Max 600." }),
  ),
});
type Args = Static<typeof Parameters>;

export function createSandboxTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox) return null;
  // Project hasn't opted in: register sandbox as a stub so the model can
  // EXPLAIN the situation instead of hallucinating around a missing
  // tool. Never provisions a container (cost control).
  if ("blockedReason" in sandbox) {
    return tool({
      description:
        "Run a shell command in the project's sandbox container. CURRENTLY DISABLED for this run — calls return the reason instead of executing.",
      inputSchema: typeboxSchema(Parameters),
      execute: async () => toolErr("sandbox_disabled", sandbox.blockedReason),
    });
  }
  const execDeps = sandbox;
  // The model may emit several exec calls in ONE message; the per-run
  // session runs commands serially, so interleaved streams would
  // corrupt each other. Chain whole executions (command → stream fully
  // drained) through this per-toolset lock — callers still see their
  // own result/rejection.
  let execChain: Promise<unknown> = Promise.resolve();
  return tool({
    description:
      "Run a shell command in the project's sandbox CONTAINER — a separate filesystem from the workspace (file tools can't see container paths; this tool can't see workspace paths). /workspace/project is the default working dir and starts empty — files arrive via the user (workbench upload / terminal), this tool itself (git clone, curl), or sandbox_cp; sandbox_cp also copies a container file back to the workspace (needed before attach_to_task). Write text deliverables with the workspace file tools directly. Install dependencies project-locally (under /workspace) — only /workspace survives recycling. Commands run one at a time, in call order. Non-zero exit codes are data — inspect and continue.",
    inputSchema: typeboxSchema(Parameters),
    execute: (args) => {
      const run = execChain.then(() => runExec(args));
      execChain = run.catch(() => {});
      // Envelope-wrap like the rest of the tool family. Non-zero exits
      // stay ok:true — they're data, carried in `data` (kind:"sandbox").
      return run.then((r) => toolOk(r));
    },
    // AI SDK passes the result WRAPPED as `{ output }`. Serialize our
    // envelope to JSON for the model (structured stdout/exitCode it can
    // branch on); pass plan-gate block strings through unchanged.
    toModelOutput: ({ output }: { output: unknown }) => ({
      type: "text" as const,
      value:
        typeof output === "string"
          ? output // plan-gate block substitutes a reason string
          : JSON.stringify(output),
    }),
  });

  async function runExec(args: Args): Promise<SandboxExecResult> {
    const started = Date.now();
    const command = args.command;
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let exitCode: number | null = null;
    let error: string | undefined;
    let lastFlush = 0;

    const push = async (stream: "stdout" | "stderr", data: string) => {
      const cur = stream === "stdout" ? stdout : stderr;
      if (cur.length + data.length > OUTPUT_CAP_BYTES) {
        data = data.slice(0, Math.max(0, OUTPUT_CAP_BYTES - cur.length));
        truncated = true;
      }
      if (stream === "stdout") stdout += data;
      else stderr += data;
      const now = Date.now();
      if (data && now - lastFlush >= BROADCAST_INTERVAL_MS) {
        lastFlush = now;
        // Fire-and-forget: the live-output broadcast must not slow
        // stream draining, and its error is swallowed anyway.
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

    const timeoutMs = Math.min(
      (args.timeoutSeconds ?? 300) * 1000,
      MAX_TIMEOUT_MS,
    );
    // The container-side timeout is advisory — a stream that keeps
    // emitting output (or a container that ignores the kill) would
    // otherwise pin this for-await forever. On abort, parseSSEStream
    // cancels the underlying reader and throws.
    const abort = new AbortController();
    const abortTimer = setTimeout(
      () => abort.abort(),
      timeoutMs + TIMEOUT_ABORT_GRACE_MS,
    );
    try {
      const session = await execDeps.getExec();
      const stream = await session.execStream(command, {
        cwd: args.cwd ?? "/workspace/project",
        timeout: timeoutMs,
      });
      for await (const event of parseSSEStream<ExecEvent>(stream, abort.signal)) {
        if (event.type === "stdout") await push("stdout", event.data ?? "");
        else if (event.type === "stderr") await push("stderr", event.data ?? "");
        else if (event.type === "complete") exitCode = event.exitCode ?? null;
        else if (event.type === "error") error = event.error ?? "unknown error";
      }
    } catch (e) {
      error = abort.signal.aborted
        ? `timed out after ${Math.round(timeoutMs / 1000)}s — the sandbox never reported completion; the process may still be running`
        : e instanceof Error
          ? e.message
          : String(e);
    } finally {
      clearTimeout(abortTimer);
    }

    await deps
      .broadcast({
        type: "sandbox.exec.done",
        agentTaskId: deps.agentTaskId,
        exitCode,
      })
      .catch(() => {});

    return {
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
