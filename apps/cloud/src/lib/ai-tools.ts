/**
 * Tool registry — exactly the tools cloud actually serves at runtime.
 * Two sources, both auto-merged into every turn:
 *   - 7 workspace tools wired by @cloudflare/think off this.workspace
 *     (read/write/edit/delete + list/find/grep). Names match Think's
 *     keys verbatim — the previous "file_read"/"glob"/"ls" labels here
 *     didn't match what the model actually sees.
 *   - 7 GTD tool builders in agent-tools/index.ts.
 *
 * Anything else that used to live here (browser_*, lsp, execute_code,
 * memory_*, web_*, skill_*) was metadata-only — no implementation, so
 * picking them in the agent dialog did nothing. Removed.
 */

export type ToolCategory = "files" | "gtd" | "search";

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
  category: ToolCategory;
}

const TOOLS: ToolInfo[] = [
  // --- workspace (Think) ---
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
    name: "set_workspace",
    description:
      "Bind subsequent file ops to a specific project's shared workspace (or null to return to per-task scratch).",
    isReadOnly: false,
    category: "files",
  },
  {
    name: "get_current_workspace",
    description: "Report which workspace file ops are currently bound to.",
    isReadOnly: true,
    category: "files",
  },
  // --- GTD ---
  {
    name: "tasks_list",
    description:
      "List GTD tasks across one or all projects, filtered by status / project / assignee.",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "task_view",
    description:
      "Read a single task's full state, including attachments (files attached to the task with their workspace paths).",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "task_create",
    description: "Create a new task in the GTD inbox or a specific project.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "task_update",
    description:
      "Update fields on an existing task (status, priority, contexts, project, etc.).",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "task_assign",
    description: "Assign a task to an agent for dispatch.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "task_comment",
    description: "Post a comment on a task — the agent's voice in the task UI.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "attach_to_task",
    description:
      "Pin a file written to the bound project workspace onto a task's attachments list, so the user finds it from the task itself.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "projects_list",
    description: "List the user's projects.",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "project_view",
    description:
      "Read a project's metadata, task summary, and aggregated attachments across all its tasks.",
    isReadOnly: true,
    category: "gtd",
  },
  // --- Search ---
  {
    name: "web_search",
    description:
      "Search the public web via Brave Search and read back the top result titles, URLs, and snippets.",
    isReadOnly: true,
    category: "search",
  },
  {
    name: "web_fetch",
    description:
      "Fetch an http(s) URL and return its body as markdown-flavored text. Pair with web_search: search to find the URL, fetch to read it.",
    isReadOnly: true,
    category: "search",
  },
];

export async function getAllToolDefs(): Promise<ToolInfo[]> {
  return TOOLS;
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
