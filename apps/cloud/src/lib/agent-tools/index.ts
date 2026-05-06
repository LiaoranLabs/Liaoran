/**
 * Cloud-side tool catalog. Tools are pi-agent-core AgentTool[] returned
 * from `buildAgentTools(ctx, allowed?)`. The agent loop runs in the
 * worker (lib/run-driver.ts) so tools can use the per-user db, the
 * sandbox stub, and the broadcast helper directly.
 */
import type { AgentTool } from "@mariozechner/pi-agent-core";
import { fileReadTool } from "./file-read";
import { fileWriteTool } from "./file-write";
import { projectsListTool } from "./projects-list";
import { shellTool } from "./shell";
import { taskAssignTool } from "./task-assign";
import { taskCommentTool } from "./task-comment";
import { taskCreateTool } from "./task-create";
import { taskUpdateTool } from "./task-update";
import { taskViewTool } from "./task-view";
import { tasksListTool } from "./tasks-list";
import type { CloudToolDef, ToolCtx } from "./types";

export type { CloudToolDef, ToolCtx } from "./types";

const ALL_TOOLS: CloudToolDef[] = [
  // GTD
  tasksListTool as CloudToolDef,
  taskViewTool as CloudToolDef,
  taskCreateTool as CloudToolDef,
  taskUpdateTool as CloudToolDef,
  taskAssignTool as CloudToolDef,
  taskCommentTool as CloudToolDef,
  projectsListTool as CloudToolDef,
  // Shell + files (sandbox-driven)
  shellTool as CloudToolDef,
  fileReadTool as CloudToolDef,
  fileWriteTool as CloudToolDef,
];

export const CLOUD_TOOL_NAMES = ALL_TOOLS.map((t) => t.name);

/**
 * Build the AgentTool[] passed to pi-agent-core's Agent.
 *
 * @param ctx run context (db, sandbox, userId, broadcast, etc.)
 * @param allowed optional whitelist; if omitted, every tool is enabled
 */
export function buildAgentTools(
  ctx: ToolCtx,
  allowed?: string[],
): AgentTool[] {
  const filter = allowed ? new Set(allowed) : null;
  const out: AgentTool[] = [];
  for (const def of ALL_TOOLS) {
    if (filter && !filter.has(def.name)) continue;
    out.push({
      name: def.name,
      description: def.description,
      label: def.label,
      parameters: def.parameters,
      execute: def.createExecute(ctx),
    });
  }
  return out;
}
