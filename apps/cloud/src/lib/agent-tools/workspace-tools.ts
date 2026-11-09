import {
  createAITools,
  type CreateAIToolsOptions,
} from "@cloudflare/computer/tools/ai-sdk";
import type { Tool, ToolSet } from "ai";
import { stripAnsi } from "@liaoran/shared/agent/tool-results";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { wrapToolEnvelope } from "./envelope-wrap";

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

const PATH_GUIDANCE = `Paths resolve under ${WORKSPACE_ROOT}; write ${WORKSPACE_ROOT}/plans/launch.html or plans/launch.html, never /plans/launch.html.`;

const WORKSPACE_TOOL_GUIDANCE: Partial<Record<string, string>> = {
  write: `${PATH_GUIDANCE} For a big file, write a minimal skeleton first, then fill sections with edit — one oversized call gets truncated. Use rich .html for detailed user-facing deliverables (guides, reports, plans, comparisons, checklists); Markdown only when the user asks for it, when editing an existing Markdown file, or for repo docs like README.md.`,
  edit: `${PATH_GUIDANCE} Prefer several focused edits over rewriting a large file.`,
};

type ToolWorkspace = CreateAIToolsOptions["workspace"];

function withLocalFs(workspace: ToolWorkspace): ToolWorkspace {
  const remote = workspace.fs as unknown as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  const fs = new Proxy({} as ToolWorkspace["fs"], {
    get: (_, name) =>
      typeof name === "string" && name !== "then"
        ? (...args: unknown[]) => remote[name](...args)
        : undefined,
  });
  return { ...workspace, fs };
}

export function createEnvelopedWorkspaceTools(
  workspace: ToolWorkspace,
): ToolSet {
  const {
    ls: list,
    exec: bash,
    ...tools
  } = createAITools({
    workspace: withLocalFs(workspace),
    root: WORKSPACE_ROOT,
    exec: { shell: {} },
    assets: false,
  });
  tools.list = list;
  if (bash) {
    const { execute } = bash;
    tools.bash = {
      ...bash,
      execute:
        execute &&
        ((args, options) =>
          execute({ ...args, cwd: args.cwd ?? WORKSPACE_ROOT }, options)),
    };
  }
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
