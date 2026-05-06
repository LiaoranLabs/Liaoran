/**
 * shell — cloud port of apps/server/src/ai/tools/shell/index.ts.
 *
 * Executes inside the per-run @cloudflare/sandbox via sandbox.exec().
 * Same blocked-pattern set + smartTruncate output as the server tool;
 * the cwd resolves against ctx.workspaceDir (the project workspace
 * mount) instead of a host-side resolveWorkspaceDirectory call.
 */
import { Type } from "@sinclair/typebox";
import type { CloudToolDef, ToolCtx } from "./types";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 600_000;
const MAX_OUTPUT = 50_000;

const BLOCKED_SHELL_PATTERNS = [
  {
    pattern: /\bgit\s+reset\s+--hard\b/i,
    reason: "Refusing to run destructive git reset --hard.",
  },
  {
    pattern: /\bgit\s+push\b[^\n]*\s(--force|--force-with-lease|-f)\b/i,
    reason: "Refusing to force-push.",
  },
  {
    pattern: /\bgit\s+commit\b[^\n]*\s--amend\b/i,
    reason: "Refusing to amend commits. Create a new commit instead.",
  },
  {
    pattern: /\bgit\s+(checkout|restore)\b[^\n]*\s--\s*\.?($|\s)/i,
    reason:
      "Refusing to discard working tree changes. Be explicit about which files to restore.",
  },
  {
    pattern: /\bgit\s+stash\s+(drop|clear)\b/i,
    reason: "Refusing to permanently drop stash entries.",
  },
  {
    pattern: /\bgit\s+branch\b[^\n]*\s-D\b/i,
    reason: "Refusing to force-delete branches. Use -d for safe deletion.",
  },
  {
    pattern: /\bgit\s+add\s+(-A|\.)\s*$/i,
    reason:
      "Refusing to stage everything with git add -A or git add .. Stage specific files instead.",
  },
  {
    pattern: /\bgit\b[^\n]*\s(--no-verify|--no-gpg-sign)(\s|$)/i,
    reason: "Refusing to skip git safety hooks or signatures.",
  },
  {
    pattern: /\bgit\s+(add|checkout|branch|rebase|commit)\b[^\n]*\s-i\b/i,
    reason:
      "Refusing to run interactive git commands — they require user input which is not supported.",
  },
  {
    pattern: /\bgit\s+clean\s+-f/i,
    reason:
      "Refusing to run git clean -f. This permanently deletes untracked files.",
  },
  {
    pattern: /(^|[;&|]\s*)rm\s+-[^\n]*\/(\s|$)/i,
    reason:
      "Refusing to run a recursive remove against the filesystem root.",
  },
  {
    pattern: /\b(shutdown|reboot|halt|poweroff)\b/i,
    reason: "Refusing to run host power-management commands.",
  },
  {
    pattern: /\bmkfs(\.[a-z0-9_+-]+)?\b/i,
    reason: "Refusing to run filesystem-formatting commands.",
  },
  {
    pattern: /\bdd\b[^\n]*\bof=\/dev\//i,
    reason: "Refusing to write directly to block devices.",
  },
  {
    pattern: /(^|\s)(sudo|su)(\s|$)/i,
    reason: "Refusing to escalate privileges from the shell tool.",
  },
  {
    pattern: /^\s*sleep\s+\d/i,
    reason:
      "Refusing to run standalone sleep command — it blocks execution without doing useful work.",
  },
  {
    pattern: /\b(pkill|killall|kill\s+-9|kill\s+-KILL)\b/i,
    reason:
      "Refusing to kill processes — this can crash the host application or other agents.",
  },
  {
    pattern: /\b(npm|pnpm|yarn|npx)\s+(run\s+)?(dev|start|serve)\b/i,
    reason:
      "Refusing to start a dev server — long-lived processes block execution and can conflict with the running app.",
  },
  {
    pattern: /\b(vite|next\s+dev|nuxt\s+dev|webpack\s+serve)\b/i,
    reason:
      "Refusing to start a dev server — use build/test commands instead.",
  },
  {
    pattern: /^\s*(grep|rg)\b/i,
    reason: "Refusing to run shell grep/rg. Use the grep tool for content searches.",
  },
  {
    pattern: /^\s*find\b/i,
    reason: "Refusing to run shell find. Use the glob or ls tool to inspect workspace paths.",
  },
  {
    pattern: /^\s*(ls|tree)\b/i,
    reason: "Refusing to run shell ls/tree. Use the ls tool for directory listings.",
  },
  {
    pattern: /^\s*(cat|head|tail|less|more)\b/i,
    reason: "Refusing to read files through the shell. Use the file_read tool instead.",
  },
  {
    pattern: /^\s*(sed|awk)\b/i,
    reason:
      "Refusing to use shell text-processing for workspace edits. Use file_read, grep, or file_edit instead.",
  },
];

function smartTruncate(output: string, max: number = MAX_OUTPUT): string {
  if (output.length <= max) return output;

  const headSize = Math.floor(max * 0.7);
  const tailSize = Math.floor(max * 0.2);
  const headCut = output.lastIndexOf("\n", headSize);
  const headEnd = headCut > headSize * 0.5 ? headCut : headSize;
  const head = output.slice(0, headEnd);

  const tailStart = output.indexOf("\n", output.length - tailSize);
  const tailBegin = tailStart > 0 ? tailStart + 1 : output.length - tailSize;
  const tail = output.slice(tailBegin);

  const omittedChars = output.length - head.length - tail.length;
  const totalLines = output.split("\n").length;
  const headLines = head.split("\n").length;
  const tailLines = tail.split("\n").length;
  const omittedLines = totalLines - headLines - tailLines;

  return `${head}\n\n... [${omittedLines} lines / ${omittedChars} chars truncated] ...\n\n${tail}`;
}

function interpretExitCode(
  command: string,
  exitCode: number | string,
): string | undefined {
  const code =
    typeof exitCode === "number" ? exitCode : Number.parseInt(exitCode, 10);
  if (Number.isNaN(code) || code === 0) return undefined;

  const cmd = command.trim().split(/\s+/)[0];

  if (cmd === "diff" && code === 1)
    return "Files differ (this is normal for diff, not an error)";
  if ((cmd === "grep" || cmd === "rg") && code === 1)
    return "No matches found (this is normal for grep, not an error)";
  if (cmd === "test" && code === 1) return "Test condition was false";
  if (["npm", "pnpm", "yarn"].includes(cmd) && code === 1) {
    return "Command failed — check output above for details";
  }

  return undefined;
}

function getBlockedShellReason(command: string): string | undefined {
  return BLOCKED_SHELL_PATTERNS.find((entry) => entry.pattern.test(command))
    ?.reason;
}

function formatShellResponse(workDir: string, output: string): string {
  return output
    ? `PWD: ${workDir}\n\n${output}`
    : `PWD: ${workDir}\n\n(no output)`;
}

function formatCommandResult(stdout: string, stderr: string): string {
  if (stdout && stderr) return `${stdout}\n--- stderr ---\n${stderr}`;
  return stdout || stderr || "";
}

const Parameters = Type.Object({
  command: Type.String({
    description: "The shell command to execute in the project workspace.",
  }),
  cwd: Type.Optional(
    Type.String({
      description:
        "Optional working directory. Relative paths resolve from the default workspace root; absolute paths are allowed inside project workspaces.",
    }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({
      description:
        "Optional timeout in milliseconds. Defaults to 60000.",
    }),
  ),
});

export const shellTool: CloudToolDef<typeof Parameters> = {
  name: "shell",
  description:
    "Run a shell command in the project workspace. Supports an optional timeout_ms. Use this for builds, tests, installs, and other CLI tasks that cannot be handled by a more specific tool.",
  label: "Shell",
  category: "shell",
  parameters: Parameters,
  isReadOnly: false,
  prompt: `Executes a bash command in the project workspace and returns its output.

IMPORTANT: Avoid using this tool for tasks that have a dedicated tool:
- Directory listings: Use ls (NOT ls or tree in shell)
- Path search: Use glob (NOT find in shell)
- Content search: Use grep (NOT grep or rg in shell)
- Read files: Use file_read (NOT cat/head/tail/less)
- Edit files: Use file_edit (NOT sed/awk for workspace edits)
- Write files: Use file_write (NOT echo/cat with heredoc)
Use this tool for builds, tests, package installs, git operations, and other CLI tasks.

# Instructions
- The command runs in the project workspace directory by default.
- You may pass cwd to run in another project workspace. Relative cwd values resolve from the default workspace root; absolute cwd values are allowed when they stay inside the project's workspace list.
- Always quote file paths that contain spaces with double quotes.
- You may specify timeout_ms (default 60000ms, max 600000ms) for longer commands.
- When issuing multiple commands:
  - Use && to chain sequential dependent commands in a single call.
  - Use ; only when you don't care if earlier commands fail.
- For git commands:
  - Prefer creating new commits rather than amending.
  - Never skip hooks (--no-verify) or force-push unless explicitly asked.
  - Never run destructive commands (reset --hard, checkout ., clean -f) without good reason.
  - Stage specific files by name rather than using "git add -A" or "git add .".
- Do not run long-lived processes (dev servers, watch mode) — they block execution.
- Do not use sleep — diagnose issues rather than waiting.
- Prefer shell for builds, tests, git, package managers, and bounded inspection commands that have no dedicated tool.
- If you are about to use shell only to search, list, or read workspace files, stop and use grep/glob/ls/file_read instead.
- Long output is automatically truncated (head + tail with line count of omitted section).
- Some commands (diff, grep, test) use non-zero exit codes for normal results — the tool explains these.`,
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    const command = args.command;
    if (!command) throw new Error("Missing or invalid 'command' argument");

    const timeoutMs = Math.min(
      Math.max(args.timeout_ms ?? DEFAULT_TIMEOUT_MS, 1),
      MAX_TIMEOUT_MS,
    );
    const blockedReason = getBlockedShellReason(command);
    if (blockedReason) throw new Error(blockedReason);

    // Resolve cwd against the workspace root. Absolute paths are
    // honored as-is; relative paths join from workspaceDir. The
    // sandbox container enforces actual filesystem boundaries.
    const cwd = args.cwd
      ? args.cwd.startsWith("/")
        ? args.cwd
        : `${ctx.workspaceDir.replace(/\/$/, "")}/${args.cwd}`
      : ctx.workspaceDir;

    const result = await ctx.sandbox.exec(command, {
      cwd,
      timeout: timeoutMs,
    });

    const combined = smartTruncate(
      formatCommandResult(result.stdout, result.stderr),
    );

    if (!result.success || result.exitCode !== 0) {
      const interpretation = interpretExitCode(command, result.exitCode);
      const errorMsg = interpretation
        ? `Exit code ${result.exitCode}: ${interpretation}`
        : `Command exited with code ${result.exitCode}`;
      throw new Error(`${errorMsg}\n${formatShellResponse(cwd, combined)}`);
    }

    return {
      content: [
        { type: "text", text: formatShellResponse(cwd, combined) },
      ],
      details: { command, exitCode: result.exitCode },
    };
  },
};
