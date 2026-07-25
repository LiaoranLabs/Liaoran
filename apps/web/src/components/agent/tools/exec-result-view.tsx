import {
  stripAnsi,
  type SandboxExecResult,
} from "@liaoran/shared/agent/tool-results";

export function ExecResultView({ payload }: { payload: SandboxExecResult }) {
  const ok = payload.exitCode === 0 && !payload.error;
  const stdout = payload.stdout ? stripAnsi(payload.stdout) : "";
  const stderr = payload.stderr ? stripAnsi(payload.stderr) : "";
  return (
    <div className="rounded-md border border-border bg-tool/40 p-2 text-sm">
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-tool-foreground">
          $ {payload.command}
        </code>
        <span
          className={
            ok
              ? "rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-xs text-emerald-600 dark:text-emerald-400"
              : "rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-xs text-red-600 dark:text-red-400"
          }
        >
          {payload.error ? "error" : `exit ${payload.exitCode}`}
        </span>
      </div>
      {(stdout || stderr || payload.error) && (
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs leading-5 text-tool-foreground">
          {stdout}
          {stderr ? `\n[stderr]\n${stderr}` : ""}
          {payload.error ? `\n[error] ${stripAnsi(payload.error)}` : ""}
          {payload.truncated ? "\n[output truncated]" : ""}
        </pre>
      )}
    </div>
  );
}
