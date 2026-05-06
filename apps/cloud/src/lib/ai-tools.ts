/**
 * Tool registry — cloud-side port of the static metadata returned by
 * apps/server/src/ai/tools/index.ts → getAllToolDefs().
 *
 * The server registry mixes UI metadata (name/description/isReadOnly/
 * category — what apps/web's agent config form renders) with runtime
 * factories (createExecute, parameter schemas, sandbox bindings). The
 * apps/web GET /ai/tools surface is metadata-only, so this file inlines
 * just the UI fields. Filesystem-bound tools (file_read, shell, etc.)
 * are still listed because they describe what the sandbox-side runner
 * can do — agents are configured here and execute over there.
 *
 * Tools in the source registry that depend on apps/server-only
 * filesystem helpers (skill_invoke, discover_skills, browser_*) keep
 * appearing in the list because the description still ports cleanly;
 * actual execution lives on the sandbox side and gets added when the
 * cloud run-driver gains parity with the server's runner.
 */

export type ToolCategory =
  | "files"
  | "search"
  | "shell"
  | "gtd"
  | "memory"
  | "web"
  | "agent"
  | "code"
  | "browser";

export interface ToolInfo {
  name: string;
  description: string;
  isReadOnly: boolean;
  category: ToolCategory;
}

const TOOLS: ToolInfo[] = [
  // --- shell ---
  {
    name: "shell",
    description:
      "Run a shell command in the project workspace. Use for builds, tests, installs, and CLI tasks that cannot be handled by a more specific tool.",
    isReadOnly: false,
    category: "shell",
  },
  // --- files ---
  {
    name: "file_read",
    description: "Read a file from the workspace filesystem.",
    isReadOnly: true,
    category: "files",
  },
  {
    name: "file_write",
    description: "Write a file to the workspace filesystem.",
    isReadOnly: false,
    category: "files",
  },
  {
    name: "file_edit",
    description: "Edit a file inside the workspace by exact string replacement.",
    isReadOnly: false,
    category: "files",
  },
  // --- search ---
  {
    name: "glob",
    description:
      "Fast file pattern matching tool for finding workspace files by glob.",
    isReadOnly: true,
    category: "search",
  },
  {
    name: "grep",
    description:
      "A ripgrep-based content search tool for files inside the workspace.",
    isReadOnly: true,
    category: "search",
  },
  {
    name: "ls",
    description: "List a directory in the workspace without invoking the shell.",
    isReadOnly: true,
    category: "search",
  },
  {
    name: "tool_search",
    description:
      "Search the registered tool catalog by tool name and usage description.",
    isReadOnly: true,
    category: "search",
  },
  // --- web ---
  {
    name: "web_fetch",
    description:
      "Fetch a public HTTP(S) URL and return status, selected headers, and body text.",
    isReadOnly: true,
    category: "web",
  },
  {
    name: "web_search",
    description:
      "Search the web and return results with titles, URLs, and snippets.",
    isReadOnly: true,
    category: "web",
  },
  // --- memory ---
  {
    name: "memory_write",
    description:
      "Save a memory to your persistent memory store. Memories persist across runs.",
    isReadOnly: false,
    category: "memory",
  },
  {
    name: "memory_read",
    description: "Read your memory index or a specific memory file.",
    isReadOnly: true,
    category: "memory",
  },
  {
    name: "memory_delete",
    description: "Delete a memory from your persistent memory store.",
    isReadOnly: false,
    category: "memory",
  },
  // --- agent / skills ---
  {
    name: "discover_skills",
    description:
      "List or search the currently available skills before loading one in full.",
    isReadOnly: true,
    category: "agent",
  },
  {
    name: "skill_invoke",
    description: "Load a skill's full content to guide your workflow.",
    isReadOnly: true,
    category: "agent",
  },
  // --- code ---
  {
    name: "lsp",
    description:
      "Interact with Language Server Protocol (LSP) servers to get code intelligence features.",
    isReadOnly: true,
    category: "code",
  },
  {
    name: "execute_code",
    description:
      "Execute Python or JavaScript code in a sandboxed subprocess. Use for data processing, calculations, file transformations, or tasks that benefit from programmatic execution.",
    isReadOnly: false,
    category: "code",
  },
  // --- gtd ---
  {
    name: "task_view",
    description:
      "Read a GTD task by id. Returns title, status, priority, dates, description, and recent comments. Defaults to the task you were assigned.",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "task_update",
    description:
      "Update a GTD task — status, description, contexts, priority, due date, blocker reason, or move it between projects/sections. Use to mark a task done, move to in_progress, set a blocker, or process inbox items.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "task_comment",
    description:
      "Post a comment on a GTD task. Use to reply to the human, flag something the description can't carry, or hand off context to another agent.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "task_create",
    description:
      "Create a new GTD task. Defaults to a subtask of your current task, inheriting its project. Use to break work into smaller pieces or capture follow-ups.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "project_view",
    description:
      "List a GTD project's open tasks and public agents. Use to see sibling work, find unblocked tasks, discover task IDs, or choose an agent for task_assign.",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "task_assign",
    description:
      "Assign a task to a public agent and queue it for execution. Use to dispatch independent subtasks to specialized agents.",
    isReadOnly: false,
    category: "gtd",
  },
  {
    name: "tasks_list",
    description:
      "List GTD tasks across one or all projects, filtered by status / project / assignee. Use to summarize the inbox, drive a weekly review, or find candidate work.",
    isReadOnly: true,
    category: "gtd",
  },
  {
    name: "projects_list",
    description:
      "List GTD projects (id, name, description, area). Use to find the right project to move an inbox task into, or to get project IDs for project_view.",
    isReadOnly: true,
    category: "gtd",
  },
  // --- browser ---
  {
    name: "browser_navigate",
    description:
      "Navigate to a URL in the browser. Initializes the session and loads the page. Must be called before other browser tools. For simple information retrieval, prefer web_search or web_extract (faster, cheaper). Use browser tools when you need to interact with a page (click, fill forms, dynamic content). Returns a compact page snapshot with interactive elements and ref IDs — no need to call browser_snapshot separately after navigating.",
    isReadOnly: true,
    category: "browser",
  },
  {
    name: "browser_snapshot",
    description:
      "Get a text-based snapshot of the current page's accessibility tree. Returns interactive elements with ref IDs (like @e1, @e2) for browser_click and browser_type.",
    isReadOnly: true,
    category: "browser",
  },
  {
    name: "browser_click",
    description:
      "Click on an element identified by its ref ID from the snapshot (e.g., '@e5'). Requires browser_navigate and browser_snapshot to be called first.",
    isReadOnly: false,
    category: "browser",
  },
  {
    name: "browser_type",
    description:
      "Type text into an input field identified by its ref ID. Clears the field first, then types the new text. Requires browser_navigate and browser_snapshot to be called first.",
    isReadOnly: false,
    category: "browser",
  },
  {
    name: "browser_press",
    description:
      "Press a keyboard key. Useful for submitting forms (Enter), navigating (Tab), or keyboard shortcuts. Requires browser_navigate to be called first.",
    isReadOnly: false,
    category: "browser",
  },
  {
    name: "browser_scroll",
    description:
      "Scroll the page in a direction. Use this to reveal more content that may be below or above the current viewport. Requires browser_navigate to be called first.",
    isReadOnly: false,
    category: "browser",
  },
  {
    name: "browser_back",
    description:
      "Navigate back to the previous page in browser history. Requires browser_navigate to be called first.",
    isReadOnly: false,
    category: "browser",
  },
  {
    name: "browser_console",
    description:
      "Get browser console output and JavaScript errors from the current page. Returns console.log/warn/error/info messages and uncaught JS exceptions.",
    isReadOnly: true,
    category: "browser",
  },
  {
    name: "browser_vision",
    description:
      "Take a screenshot of the current page and analyze it with vision AI. Use for CAPTCHAs, visual verification, complex layouts, or when text snapshots miss visual info. Requires browser_navigate first.",
    isReadOnly: true,
    category: "browser",
  },
  {
    name: "browser_get_images",
    description:
      "Get a list of all images on the current page with their URLs and alt text. Useful for finding images to analyze with the vision tool. Requires browser_navigate to be called first.",
    isReadOnly: true,
    category: "browser",
  },
];

export async function getAllToolDefs(): Promise<ToolInfo[]> {
  return TOOLS;
}
