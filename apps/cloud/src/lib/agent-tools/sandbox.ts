import { readExecEvents } from "../../agent/sandbox/exec";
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

const OUTPUT_CAP_BYTES = 64 * 1024;
const MAX_TIMEOUT_MS = 10 * 60_000;
const BROADCAST_INTERVAL_MS = 250;

const TIMEOUT_ABORT_GRACE_MS = 10_000;

const Parameters = Type.Object({
  command: Type.String({
    description:
      "Shell command. cwd defaults to the project workspace directory.",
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
      "Run a shell command in the user's Linux container, shared by all of their projects. Starting the container is slow and its running time is billed to the user, so call this only when the task requires running a program: installing dependencies, building, running tests or scripts, git or another CLI. Do not call it to read, list, search, create, or edit files (use the file tools), to fetch a URL or search the web (use fetch_url and web_search), for dates or arithmetic, or to check a file you just wrote. Planning, writing, research, and organizing tasks never need it. /workspace is shared with the file tools and synchronized before and after execution. Use the same absolute project paths for commands, uploads, generated files, and attachments. cwd defaults to the project workspace directory. Dependencies in node_modules or .venv stay local to this container. Commands run one at a time in call order. Non-zero exit codes are returned as data.",
    inputSchema: typeboxSchema(Parameters),
    execute: (args) => {
      const run = execChain.then(() => runExec(args));
      execChain = run.catch(() => {});

      return run.then((r) => toolOk(r));
    },

    toModelOutput: ({ output }: { output: unknown }) => ({
      type: "text" as const,
      value: typeof output === "string" ? output : JSON.stringify(output),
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

    const abort = new AbortController();
    const abortTimer = setTimeout(
      () => abort.abort(),
      timeoutMs + TIMEOUT_ABORT_GRACE_MS,
    );
    try {
      const session = await execDeps.getExec();
      const stream = await session.execStream(command, {
        cwd: args.cwd,
        timeout: timeoutMs,
      });
      for await (const event of readExecEvents(stream, abort.signal)) {
        if (event.type === "stdout") await push("stdout", event.data);
        else if (event.type === "stderr") await push("stderr", event.data);
        else if (event.type === "complete") exitCode = event.exitCode;
        else if (event.type === "error") error = event.error;
      }
    } catch (e) {
      const billing = asBillingLimitError(e);
      if (billing) throw billing;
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
