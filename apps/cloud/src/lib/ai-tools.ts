/**
 * Tool catalog — exactly the tools cloud actually serves at runtime.
 * The single-sourcing contract lives on CLOUD_TOOL_INFO below. The
 * only literal names outside it are the 7 workspace tools Think
 * auto-registers off `this.workspace` (their names are Think's,
 * verbatim) and the MCP policy toggle (`MCP_TOOL_TOGGLE`), which
 * expands at runtime to tools discovered from the user's MCP servers.
 */
import type { ToolCategory, ToolInfo } from "@liaoran/shared/agent/tools";
import { MCP_TOOL_TOGGLE } from "./agent-tools/mcp";
import { VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE } from "./agent-tools/preview-guidance";
import type { BillingFeature } from "./billing/plan-features";

export type { ToolCategory, ToolInfo };

/** Catalog entry: shared display metadata plus `planGate`, the
 * billing feature that unlocks the tool at call time (cloud-only —
 * clients render gating from the [plan-upgrade-required] marker, not
 * this field). The feature's human name is i18n copy — see
 * planGateLabel in agent/plan-gated-tools.ts. */
export interface CloudToolInfo extends ToolInfo {
  planGate?: BillingFeature;
}

/**
 * THE tool descriptors — every cloud tool's name exists exactly once,
 * as a key of this object; `planGate` here is the single declaration
 * point for plan gating (agent/plan-gated-tools.ts derives its
 * enforcement map from these entries). CLOUD_TOOL_NAMES and the
 * CloudToolName type are derived from the keys, and the builder
 * registry (agent-tools/index.ts) is locked to them via a TYPE-ONLY
 * import (erased at compile time — a runtime import would recreate
 * the ai-tools → index → builders → services → personas → ai-tools
 * module cycle vitest caught).
 */
export const CLOUD_TOOL_INFO = {
  // --- GTD ---
  tasks_list: {
    description:
      "List GTD tasks across one or all projects, filtered by status / project / assignee.",
    isReadOnly: true,
    category: "gtd",
  },
  task_view: {
    description:
      "Read a single task's full state, including attachments (files attached to the task with their workspace paths).",
    isReadOnly: true,
    category: "gtd",
  },
  task_create: {
    description: "Create a new task in the GTD inbox or a specific project.",
    isReadOnly: false,
    category: "gtd",
  },
  task_update: {
    description:
      "Update fields on an existing task (status, priority, contexts, project, etc.).",
    isReadOnly: false,
    category: "gtd",
  },
  task_assign: {
    description: "Assign a task to an agent for dispatch.",
    isReadOnly: false,
    category: "gtd",
  },
  task_comment: {
    description:
      "Post a comment on a task — the agent's voice in the task UI.",
    isReadOnly: false,
    category: "gtd",
  },
  update_plan: {
    description:
      "Maintain a short live checklist of this run's steps, shown to the user as a pinned plan with progress. No persisted effect.",
    isReadOnly: true,
    category: "gtd",
  },
  attach_to_task: {
    description:
      "Pin a file written to the bound project workspace onto a task's attachments list, so the user finds it from the task itself.",
    isReadOnly: false,
    category: "gtd",
  },
  projects_list: {
    description: "List the user's projects.",
    isReadOnly: true,
    category: "gtd",
  },
  project_view: {
    description:
      "Read a project's metadata, task summary, and aggregated attachments across all its tasks.",
    isReadOnly: true,
    category: "gtd",
  },
  // --- Memory ---
  memory_save: {
    description:
      "Save or update a project memory as markdown under /.liaoran/memory in the user's shared workspace. Title/content should follow the user's dominant language; topic should stay a stable ASCII slug.",
    isReadOnly: false,
    category: "memory",
  },
  memory_recall: {
    description:
      "Recall project memory from markdown files under /.liaoran/memory.",
    isReadOnly: true,
    category: "memory",
  },
  // --- Search ---
  web_search: {
    description:
      "Search the public web via Brave Search and read back the top result titles, URLs, and snippets.",
    isReadOnly: true,
    category: "search",
    planGate: "webAccess",
  },
  fetch_url: {
    // Our string-tolerant wrapper around Think's fetch tool — a
    // regular registry tool (lib/agent-tools/fetch-url.ts).
    description:
      "Fetch an http(s) URL and return its body as markdown-flavored text. Pair with web_search: search to find the URL, fetch to read it.",
    isReadOnly: true,
    category: "search",
    planGate: "webAccess",
  },
  // --- Codemode ---
  execute_code: {
    description:
      "Run an LLM-written program in an isolated sandbox that calls the same allowlisted tools (tools.*) — one program instead of long chains of tool-call round trips.",
    isReadOnly: false,
    category: "codemode",
    planGate: "codeExecution",
  },
  // --- Sandbox (Task Workbench container) ---
  sandbox: {
    description:
      "Run a shell command in the project's sandbox CONTAINER (Python 3.11, Node 20, git; open network) — a separate filesystem from the workspace: the file tools (read/write/edit) cannot see it, and it cannot see workspace paths. /workspace/project is the default working dir and starts empty; files arrive via the user (workbench upload / terminal), this tool itself (git clone, curl), or sandbox_cp (copies workspace files in); no sync with the workspace. Install dependencies PROJECT-LOCALLY (node_modules / venv under /workspace) — only /workspace survives recycling via snapshots. Non-zero exit codes come back as data, not errors.",
    isReadOnly: false,
    category: "sandbox",
    planGate: "sandbox",
  },
  sandbox_cp: {
    description:
      "Copy between the workspace and the sandbox container: sandbox_cp(workspace:///abs, sandbox:///workspace/...) copies files/directories in; sandbox_cp(sandbox:///workspace/..., workspace:///abs) copies ONE container file out (e.g. an artifact to attach_to_task). One-way snapshots, never synced.",
    isReadOnly: false,
    category: "sandbox",
    planGate: "sandbox",
  },
  start_server: {
    description:
      "Start a long-running server or watcher (e.g. `npm run dev`) in the sandbox container as a managed background process and wait for its port to come up. Use instead of the sandbox tool for anything that doesn't exit on its own. Then call expose_preview to share it.",
    isReadOnly: false,
    category: "sandbox",
    planGate: "sandbox",
  },
  expose_preview: {
    description:
      "Publish a sandbox container port behind a temporary public *.trycloudflare.com URL so the user can try what was built. " +
      VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE +
      " Requires a server already running in the container (start it with start_server).",
    isReadOnly: false,
    category: "sandbox",
    planGate: "sandbox",
  },
  // --- Skills (instances constructed by Think's skill registry) ---
  activate_skill: {
    description:
      "Load a local skill's full instructions from /.liaoran/skills when a listed skill matches the user's request.",
    isReadOnly: true,
    category: "skills",
    planGate: "skills",
  },
  read_skill_resource: {
    description:
      "Read a file bundled with an activated skill (references, templates, scripts) by skill name and relative path.",
    isReadOnly: true,
    category: "skills",
    planGate: "skills",
  },
  run_skill_script: {
    description:
      "Run a script bundled with an activated skill inside the workspace.",
    isReadOnly: false,
    category: "skills",
    planGate: "skills",
  },
} satisfies Record<string, Omit<CloudToolInfo, "name">>;

export type CloudToolName = keyof typeof CLOUD_TOOL_INFO;
export const CLOUD_TOOL_NAMES = Object.keys(
  CLOUD_TOOL_INFO,
) as CloudToolName[];

// Think-owned workspace tools: auto-registered off `this.workspace`;
// names match Think's keys verbatim (not ours to derive).
const WORKSPACE_TOOLS: CloudToolInfo[] = [
  {
    name: "read",
    description: "Read a file from the workspace.",
    isReadOnly: true,
    category: "files",
  },
  {
    name: "write",
    description: "Write a file (creates or overwrites).",
    isReadOnly: false,
    category: "files",
  },
  {
    name: "edit",
    description: "Edit a file by exact-string replacement.",
    isReadOnly: false,
    category: "files",
  },
  {
    name: "delete",
    description: "Delete a file or directory.",
    isReadOnly: false,
    category: "files",
  },
  {
    name: "list",
    description: "List the files in a directory.",
    isReadOnly: true,
    category: "files",
  },
  {
    name: "find",
    description: "Find files matching a glob pattern.",
    isReadOnly: true,
    category: "files",
  },
  {
    name: "grep",
    description: "Search file contents (regex or literal).",
    isReadOnly: true,
    category: "files",
  },
  {
    // Think's built-in workspace bash: mounts workspace files into a
    // just-bash virtual FS (no network) and writes changes back — the
    // official "one filesystem" answer for shell-style workflows over
    // workspace files. Heavy toolchains (installs, builds, real
    // network) belong in the sandbox container via `sandbox`.
    name: "bash",
    description:
      "Run a sandboxed Bash script against WORKSPACE files (no network; changes write back to the workspace). For shell-style workflows over workspace files — use `sandbox` (the container) for installs, builds, and anything needing network.",
    isReadOnly: false,
    category: "files",
  },
];

const TOOLS: CloudToolInfo[] = [
  ...WORKSPACE_TOOLS,
  ...CLOUD_TOOL_NAMES.map((name) => ({ name, ...CLOUD_TOOL_INFO[name] })),
  {
    name: MCP_TOOL_TOGGLE,
    description:
      "Enable tools discovered from the user's connected MCP servers. Individual MCP tool names are generated dynamically per run.",
    isReadOnly: false,
    category: "mcp",
  },
];

export async function getAllToolDefs(): Promise<ToolInfo[]> {
  return TOOLS;
}

/** Names of every runtime tool in the registry. */
export function getAllToolNames(): string[] {
  return TOOLS.map((t) => t.name);
}

/** Names of every tool in the listed categories. */
export function getToolNamesByCategory(...categories: ToolCategory[]): string[] {
  const set = new Set(categories);
  return TOOLS.filter((t) => set.has(t.category)).map((t) => t.name);
}

/** Read-only subset of `getToolNamesByCategory` — drops mutating tools. */
export function getReadOnlyToolNamesByCategory(
  ...categories: ToolCategory[]
): string[] {
  const set = new Set(categories);
  return TOOLS.filter((t) => set.has(t.category) && t.isReadOnly).map(
    (t) => t.name,
  );
}
