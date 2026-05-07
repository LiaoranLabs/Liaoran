/**
 * file_read — cloud port of apps/server/src/ai/tools/file-read/index.ts.
 *
 * Reads via sandbox.readFile(). The server tool streams large files
 * with node:readline; here we lean on the sandbox's own size limits and
 * line-based offset/limit slicing on the returned string.
 */
import { Type } from "@sinclair/typebox";
import type { CloudToolDef, ToolCtx } from "./types";

const MAX_CHARS = 100_000;

const Parameters = Type.Object({
  path: Type.String({
    description: "Path to the file, relative to the workspace root.",
  }),
  offset: Type.Optional(
    Type.Number({
      description: "Optional 1-based line number to start reading from.",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: "Optional number of lines to read starting at offset.",
    }),
  ),
});

function validatePositiveInteger(
  name: string,
  value: number | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

function buildLineExcerpt(
  content: string,
  startLine: number,
  limit?: number,
): string {
  const lines = content.split(/\r?\n/);
  if (content.endsWith("\n")) lines.pop();
  const startIndex = Math.max(startLine - 1, 0);
  const slice =
    limit === undefined
      ? lines.slice(startIndex)
      : lines.slice(startIndex, startIndex + limit);
  if (slice.length === 0) return "(requested range is empty)";
  return slice
    .map((line, index) => `${startIndex + index + 1}\t${line}`)
    .join("\n");
}

function truncateOutput(content: string, max: number): string {
  if (content.length <= max) return content;
  const omitted = content.length - max;
  return `${content.slice(0, max)}\n\n... [${omitted} chars truncated] ...`;
}

function isLikelyBinaryPath(path: string): boolean {
  const lower = path.toLowerCase();
  const binaryExts = [
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".pdf",
    ".zip",
    ".tar",
    ".gz",
    ".tgz",
    ".bz2",
    ".7z",
    ".exe",
    ".dll",
    ".so",
    ".dylib",
    ".bin",
    ".sqlite",
    ".db",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".eot",
    ".mp3",
    ".mp4",
    ".mov",
    ".avi",
    ".webm",
  ];
  return binaryExts.some((e) => lower.endsWith(e));
}

export const fileReadTool: CloudToolDef<typeof Parameters> = {
  name: "file_read",
  description:
    "Read a file inside the workspace. Supports optional 1-based offset and limit line ranges for large files.",
  label: "File Read",
  category: "files",
  parameters: Parameters,
  isReadOnly: true,
  prompt: `Reads a file from the workspace filesystem.

Usage:
- The path must stay inside one of the project's workspaces. Relative paths resolve from the default workspace root; absolute paths are allowed inside project workspaces.
- Prefer reading the whole file when it is reasonably small and you still need broad context.
- When you already know where to look, use offset and limit to read only the relevant lines.
- Results are returned with 1-based line numbers when reading a range.
- This tool only reads files, not directories.
- Binary files (images, archives, executables, databases, etc.) are rejected.
- Files larger than 10 MB require offset and limit so the tool can stream only the requested lines.
- Use the ls tool to inspect directories and the grep tool to search content before reading large files.`,
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    // B.3: paths are always workspace-relative. Strip a leading slash or
    // legacy `/workspace/` prefix; the per-agent Workspace owns the root.
    const path = args.path
      .replace(/^\/+/, "")
      .replace(/^workspace\//, "");
    const offset = validatePositiveInteger("offset", args.offset);
    const limit = validatePositiveInteger("limit", args.limit);

    if (isLikelyBinaryPath(path)) {
      throw new Error("Refusing to read a likely binary file as UTF-8 text.");
    }

    const content = await ctx.workspace.readFile(path);
    if (content === null) {
      throw new Error(`File not found: ${path}`);
    }

    const output =
      offset !== undefined || limit !== undefined
        ? buildLineExcerpt(content, offset ?? 1, limit)
        : truncateOutput(content, MAX_CHARS);

    return {
      content: [{ type: "text", text: output }],
      details: {},
    };
  },
};
