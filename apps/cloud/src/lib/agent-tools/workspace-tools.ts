import { createWorkspaceTools } from "@cloudflare/think/tools/workspace";
import type { Tool, ToolSet } from "ai";
import { stripAnsi } from "@liaoran/shared/agent/tool-results";
import { wrapToolEnvelope } from "./envelope-wrap";
import type { ToolDeps } from "./types";

function stripExecAnsi(out: unknown): unknown {
  if (!out || typeof out !== "object") return out;
  const o = out as Record<string, unknown>;
  if (typeof o.stdout !== "string" && typeof o.stderr !== "string") return out;
  return {
    ...o,
    ...(typeof o.stdout === "string" ? { stdout: stripAnsi(o.stdout) } : {}),
    ...(typeof o.stderr === "string" ? { stderr: stripAnsi(o.stderr) } : {}),
  };
}

const ABSOLUTE_PATHS =
  "Paths are absolute from the workspace root (/plans/launch.html, not plans/launch.html).";

const WORKSPACE_TOOL_GUIDANCE: Partial<Record<string, string>> = {
  write: `${ABSOLUTE_PATHS} For a big file, write a minimal skeleton first, then fill sections with edit — one oversized call gets truncated. Use rich .html for detailed user-facing deliverables (guides, reports, plans, comparisons, checklists); Markdown only when the user asks for it, when editing an existing Markdown file, or for repo docs like README.md.`,
  edit: `${ABSOLUTE_PATHS} Prefer several focused edits over rewriting a large file.`,
};

export function createEnvelopedWorkspaceTools(
  deps: Pick<ToolDeps, "workspace">,
): ToolSet {
  const tools = createWorkspaceTools(
    deps.workspace as unknown as Parameters<typeof createWorkspaceTools>[0],
  );
  const out: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (!tool) continue;
    const described = {
      ...tool,
      description: [tool.description, WORKSPACE_TOOL_GUIDANCE[name]]
        .filter(Boolean)
        .join("\n\n"),
    };
    out[name] = wrapToolEnvelope(name, described as Tool, stripExecAnsi);
  }
  return out;
}
