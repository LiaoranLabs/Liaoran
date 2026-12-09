import {
  createAITools,
  type CreateAIToolsOptions,
} from "@cloudflare/computer/tools/ai-sdk";
import type { Tool, ToolSet } from "ai";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { wrapToolEnvelope } from "./envelope-wrap";

const PATH_GUIDANCE = `Paths resolve under ${WORKSPACE_ROOT}; write ${WORKSPACE_ROOT}/plans/launch.html or plans/launch.html, never /plans/launch.html.`;

const WORKSPACE_TOOL_GUIDANCE: Partial<Record<string, string>> = {
  write: `${PATH_GUIDANCE} For a big file, write a minimal skeleton first, then fill sections with edit — one oversized call gets truncated. Use rich .html for detailed user-facing deliverables (guides, reports, plans, comparisons, checklists); Markdown only when the user asks for it, when editing an existing Markdown file, or for repo docs like README.md.`,
  edit: `${PATH_GUIDANCE} Prefer several focused edits over rewriting a large file.`,
};

const MODEL_FILES_MAX_CHARS = 8 * 1024 * 1024;
const FILE_GONE_NOTE =
  "The file's contents are not attached to this result. Read it again to view it.";
const FILE_TOO_LARGE_NOTE =
  "The file is too large to view. Say so instead of describing its contents.";

type ToolWorkspace = CreateAIToolsOptions["workspace"];
type FileRead = { kind: "image" | "file"; data?: string };

function isFileRead(value: unknown): value is FileRead {
  const kind = (value as FileRead | null)?.kind;
  return kind === "image" || kind === "file";
}

function readWithModelFiles(read: Tool): Tool {
  const { execute, toModelOutput } = read;
  if (!execute || !toModelOutput) return wrapToolEnvelope("read", read);
  const files = new Map<string, FileRead & { data: string }>();
  const enveloped = wrapToolEnvelope("read", {
    ...read,
    execute: (async (args, options) => {
      const out = await execute(args, options);
      if (!isFileRead(out)) return out;
      const { data, ...summary } = out;
      if (!data) return { ...summary, note: FILE_TOO_LARGE_NOTE };
      files.set(options.toolCallId, { ...out, data });
      let chars = 0;
      for (const file of files.values()) chars += file.data.length;
      for (const [id, oldest] of files) {
        if (chars <= MODEL_FILES_MAX_CHARS) break;
        files.delete(id);
        chars -= oldest.data.length;
      }
      return summary;
    }) as Tool["execute"],
  } as Tool);
  return {
    ...enveloped,
    toModelOutput: ({ toolCallId, input, output }) => {
      const file = files.get(toolCallId);
      if (file) return toModelOutput({ toolCallId, input, output: file });
      const summary = (output as { data?: unknown } | null)?.data;
      if (isFileRead(summary) && !("note" in summary))
        return {
          type: "text",
          value: `${JSON.stringify(output)}\n${FILE_GONE_NOTE}`,
        };
      return { type: "json", value: output as never };
    },
  } as Tool;
}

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

function describedWorkspaceTools(workspace: ToolWorkspace): ToolSet {
  const { ls: list, ...tools } = createAITools({
    workspace: withLocalFs(workspace),
    root: WORKSPACE_ROOT,
    assets: false,
  });
  tools.list = list;
  const out: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    if (!tool) continue;
    out[name] = {
      ...tool,
      description: [tool.description, WORKSPACE_TOOL_GUIDANCE[name]]
        .filter(Boolean)
        .join("\n\n"),
    } as Tool;
  }
  return out;
}

export function createEnvelopedWorkspaceTools(
  workspace: ToolWorkspace,
): ToolSet {
  return Object.fromEntries(
    Object.entries(describedWorkspaceTools(workspace)).map(([name, tool]) => [
      name,
      wrapToolEnvelope(name, tool),
    ]),
  );
}

export function createModelWorkspaceTools(workspace: ToolWorkspace): ToolSet {
  const { read, ...tools } = describedWorkspaceTools(workspace);
  return {
    ...Object.fromEntries(
      Object.entries(tools).map(([name, tool]) => [
        name,
        wrapToolEnvelope(name, tool),
      ]),
    ),
    ...(read ? { read: readWithModelFiles(read) } : {}),
  };
}
