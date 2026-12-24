import type { TaskSnapshotRow } from "@liaoran/shared";
import { buildTaskSnapshot } from "@liaoran/shared";
import { buildAgentSystemPrompt } from "../../lib/agent-language";
import { VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE } from "../../lib/agent-tools/preview-guidance";
import {
  currentTaskLine,
  currentTimeLine,
  todaySnapshotLine,
} from "../runtime-context";
import { withScheduledAutomationContract } from "../scheduled-automation";
import { buildCoreSystemPrompt, CHAT_TURN_GUIDANCE } from "./core";

export const SANDBOX_BLOCKED_REASON =
  "Sandbox tools (build/run/test) are only available for tasks that belong to a PROJECT — this task has none, and there is no general-purpose sandbox. Ask the user to move this task into a project (or do it via task_update with a projectId), then retry — the sandbox itself starts automatically on first use.";

const SANDBOX_PRIMER = {
  available: [
    "",
    "Sandbox (`sandbox` tool): a Linux container with the shared /workspace filesystem.",
    "  • The container and file tools use the same absolute /workspace paths. Changes synchronize before commands and after they finish. Use the current project workspace directory as cwd; generated files can be attached directly after the command completes.",
    "  • Division of labor: write deliverables with the file tools in the workspace. Call `sandbox` only when the work requires running a program — installing dependencies, building, running tests or scripts, git. Never call it to read, list, search, or write files, to fetch a URL or search the web (fetch_url and web_search do that), or to check a file you just wrote; planning, writing, research, and organizing tasks never need it. Use execute_code for batching GTD tool calls (it is NOT a shell).",
    `  • To let the user TRY a web app you built: ${VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE} Use \`start_server(command, port)\` to launch a background job and wait for the port. Use \`sandbox_job\` to view its output or stop it. Once it reports ready, call \`expose_preview(port)\` and share the returned *.trycloudflare.com URL. The URL expires when the workbench sleeps and changes after a restart.`,
    "  • Shared files persist in UserWorkspace. node_modules, .venv, __pycache__, and .cache stay local to the container and are covered by its expiring dependency backups. Prefer those directories for dependency installs. .git also stays local to the container, so push commits to a remote to keep them.",
    "  • The sandbox starts automatically on the first sandbox or start_server call. The first call can take extra seconds. Never ask the user to start it.",
  ],
  blocked: [
    "",
    `Sandbox: BLOCKED for this run. ${SANDBOX_BLOCKED_REASON} If the task involves building, running, or testing code, tell the user this FIRST before planning around it.`,
  ],
};

const CODE_EXECUTION_PRIMER = [
  "",
  "Use direct tools for individual actions. For computation or many related calls, batch the work in one execute_code JavaScript program using tools.*. Title each program with its user-facing purpose in the response language, omitting intermediate file operations. Reuse the title for retries or further batches of the same step.",
];

const NO_PROJECT_LINE =
  "This run has no project binding: deliver results in a task_comment, not a file. Write files only when the user names a project — find its dir via projects_list.";

export function buildWorkspacePrimer({
  projectDir,
  codeExecutionAllowed,
  sandboxAllowed,
}: {
  projectDir: string | null;
  codeExecutionAllowed: boolean;
  sandboxAllowed: boolean;
}): string {
  const lines = [
    "",
    "Workspace:",
    "You have one user-level workspace that you and the user share. All file tools (read / write / edit / list / find / grep / delete) operate on it. Its root is /workspace; use absolute paths under that root.",
    "",
    "  • Each project has a `dir` (its workspace directory). The user sees it under the same path. Put project deliverables there. Look up `dir` via projects_list.",
    "  • Anywhere else is free space. The system does not auto-wipe anything. If you need scratch, make a sensible directory and clean up after yourself.",
    "",
  ];
  if (projectDir) {
    lines.push(`For this task: the project's directory is ${projectDir}.`);
  } else {
    lines.push(NO_PROJECT_LINE);
  }
  if (codeExecutionAllowed) lines.push(...CODE_EXECUTION_PRIMER);
  if (sandboxAllowed) {
    lines.push(...SANDBOX_PRIMER[projectDir ? "available" : "blocked"]);
  }
  return lines.join("\n");
}

export function buildProjectMemoryContext(memoryText: string | null): string {
  if (memoryText === null) return "";
  return [
    "## Project Memory",
    '(Shared across runs and agents; you own it. Update it with the set_context tool, label "memory" — mode "replace" to rewrite the digest, "append" for quick additions. Record durable facts as you discover them. For discrete facts worth archiving with provenance, use memory_save; search the archive with memory_recall.)',
    "",
    memoryText.trim() || "(empty — nothing recorded for this project yet)",
  ].join("\n");
}

export function assembleSystemPrompt(input: {
  personaPrompt?: string;
  scheduledAutomation: boolean;
  quietScheduledAutomation: boolean;
  responseLanguage: string;
  context: string;
  workspacePrimer: string;
  runtimeContext: string;
}): string {
  const baseSystem = withScheduledAutomationContract(
    buildCoreSystemPrompt(input.personaPrompt),
    {
      scheduledAutomation: input.scheduledAutomation,
      quietScheduledAutomation: input.quietScheduledAutomation,
    },
  );
  return buildAgentSystemPrompt({
    baseSystem,
    workspacePrimer: [input.context, input.workspacePrimer]
      .filter(Boolean)
      .join("\n\n"),
    responseLanguage: input.responseLanguage,
    runtimeContext: input.runtimeContext,
  });
}

export function buildTurnContextLines(input: {
  now: Date;
  timezone: string;
  snapshotRows: readonly TaskSnapshotRow[];
  chat: boolean;
  agentId: string;
  task?:
    | (Parameters<typeof currentTaskLine>[0] & {
        projectId?: string | null;
      })
    | null;
  showCurrentTask: boolean;
  projects: readonly { id: string; name: string }[];
}): string[] {
  const { task } = input;
  return [
    currentTimeLine(input.now, input.timezone),
    todaySnapshotLine(
      buildTaskSnapshot(input.snapshotRows, {
        now: input.now,
        timezone: input.timezone,
      }),
    ),
    input.chat && CHAT_TURN_GUIDANCE,
    task &&
      input.showCurrentTask &&
      currentTaskLine(task, {
        agentId: input.agentId,
        projectName: input.projects.find(
          (project) => project.id === task.projectId,
        )?.name,
      }),
  ].filter((line): line is string => Boolean(line));
}
