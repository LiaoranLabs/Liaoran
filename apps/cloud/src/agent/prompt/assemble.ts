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

export type SandboxState = "available" | "blocked" | "none";

export const SANDBOX_BLOCKED_REASON =
  "Sandbox tools (build/run/test) are only available for tasks that belong to a PROJECT — this task has none, and there is no general-purpose sandbox. Ask the user to move this task into a project (or do it via task_update with a projectId), then retry — the sandbox itself starts automatically on first use.";

export function buildWorkspacePrimer({
  projectDir,
  codeExecutionAllowed,
  sandbox,
}: {
  projectDir: string | null;
  codeExecutionAllowed: boolean;
  sandbox: SandboxState;
}): string {
return [
    "",
    "Workspace:",
    "You have one user-level workspace that you and the user share. All file tools (read / write / edit / list / find / grep / delete) operate on it. Treat it like a unix home directory and use absolute paths.",
    "",
    "  • Each project has a `dir` (its workspace directory). The user sees it under the same path. Put project deliverables there. Look up `dir` via projects_list.",
    "  • Anywhere else is free space. The system does not auto-wipe anything. If you need scratch, make a sensible directory and clean up after yourself.",
    "",
    projectDir
      ? `For this task: the project's directory is ${projectDir}.`
      : `This run has no project binding: deliver results in a task_comment, not a file. Write files only when the user names a project — find its dir via projects_list.`,

    ...(codeExecutionAllowed
      ? [
          "",
          "Batch operations: when a task needs many tool calls (e.g. triaging dozens of tasks), prefer the execute_code tool — write one TypeScript program that calls tools.* / state.* instead of issuing tool calls one by one.",
        ]
      : []),

    ...(sandbox === "available"
      ? [
          "",
          "Sandbox (`sandbox` tool): a SEPARATE Linux container filesystem — NOT the workspace above.",
          "  • `sandbox` runs shell commands inside the container. Its paths live under /workspace; /workspace/project is the default working directory and starts EMPTY — nothing is copied from the workspace automatically. Files get into the container by the user (workbench upload / terminal), by you via `sandbox` (git clone, curl, writing files), or by `sandbox_cp` (below). There is NO sync in either direction: workspace writes don't appear in the container, container writes don't appear in the workspace.",
          "  • The file tools (read / write / edit / list / grep) CANNOT see container files, and `sandbox` cannot see workspace paths like the project dir.",
          "  • The ONLY crossing is `sandbox_cp(src, dest)` with scheme'd paths (workspace:///<abs>, sandbox:///<abs under /workspace>). workspace→sandbox: a file or a directory's contents (≤200 files) — use it when a `sandbox` command needs a task attachment or user-uploaded data. sandbox→workspace: ONE file — use it to bring a container ARTIFACT (build output, generated chart) into the workspace, which you must do before attach_to_task. Copies are snapshots, never synced — re-copy after edits. Write text deliverables (reports, plans) with the workspace file tools directly, not inside the container.",
          "  • Division of labor: write deliverables with the file tools in the workspace; use `bash` for shell-style work over WORKSPACE files (no network); use `sandbox` only when you need the container — installing dependencies, building, testing, real network; use execute_code for batching GTD tool calls (it is NOT a shell).",
          `  • To let the user TRY a web app you built: ${VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE} Then start its server with \`start_server(command, port)\` — it runs the server in the background and waits for the port (do NOT background it yourself via \`sandbox\`; a server run through it blocks the run). Once it reports ready, call \`expose_preview(port)\` and share the returned *.trycloudflare.com URL. It is temporary (idle sleep ends it; restarts change it).`,
          "  • The container is scratch; /workspace survives recycling via snapshots, but snapshots expire after ~30 idle days.",
          "  • The sandbox starts AUTOMATICALLY on your first `sandbox`/`start_server`/`sandbox_cp` call (creating or reviving the container — the first call may take extra seconds). Never ask the user to start it.",
        ]
      : sandbox === "blocked"
        ? [
            "",

            `Sandbox: BLOCKED for this run. ${SANDBOX_BLOCKED_REASON} If the task involves building, running, or testing code, tell the user this FIRST before planning around it.`,
          ]
        : []),
  ].join("\n");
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
  recurringTaskScopeId?: string;
  responseLanguage: string;
  memoryContext: string;
  skillsContext: string;
  workspacePrimer: string;
  runtimeContext: string;
}): string {
  const scheduledSystem = withScheduledAutomationContract(
    buildCoreSystemPrompt(input.personaPrompt),
    {
      scheduledAutomation: input.scheduledAutomation,
      quietScheduledAutomation: input.quietScheduledAutomation,
    },
  );
  const baseSystem = input.recurringTaskScopeId
    ? `${scheduledSystem}\n\nRECURRING TASK SCOPE: This run is exclusively for task ${input.recurringTaskScopeId}. Do not execute, update, complete, assign, comment on, attach files to, or otherwise act on any other recurring task.`
    : scheduledSystem;
  return buildAgentSystemPrompt({
    baseSystem,
    workspacePrimer: [
      input.memoryContext,
      input.skillsContext,
      input.workspacePrimer,
    ]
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
  task?: Parameters<typeof currentTaskLine>[0] & {
    projectId?: string | null;
  } | null;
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
