/**
 * file_write — cloud port of apps/server/src/ai/tools/file-write/index.ts.
 *
 * Goes through sandbox.writeFile(); the sandbox creates parent
 * directories on its own. We mirror the server's "no-op when content
 * matches" behaviour by reading first and skipping the write when the
 * content is already what was requested.
 */
import { Type } from "@sinclair/typebox";
import type { CloudToolDef, ToolCtx } from "./types";

const Parameters = Type.Object({
  path: Type.String({
    description: "Path to the file, relative to the workspace root.",
  }),
  content: Type.String({ description: "Content to write to the file." }),
});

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

export const fileWriteTool: CloudToolDef<typeof Parameters> = {
  name: "file_write",
  description:
    "Write content to a file inside the workspace. Creates parent directories as needed and reports whether the file was created or updated.",
  label: "File Write",
  category: "files",
  parameters: Parameters,
  isReadOnly: false,
  prompt: `Writes a file to the workspace filesystem.

Usage:
- The path must stay inside one of the project's workspaces. Relative paths resolve from the default workspace root; absolute paths are allowed inside project workspaces.
- This tool creates parent directories as needed.
- It overwrites the target file completely.
- Prefer file_edit for targeted changes to an existing file.
- Prefer file_write for new files and deliberate full rewrites.
- Read an existing file first before overwriting it so you understand the full current contents.
- This tool refuses likely binary files and large overwrite targets.
- Avoid creating new documentation or README-style files unless the user explicitly asked for them.`,
  createExecute: (ctx: ToolCtx) => async (_id, args) => {
    // B.3: paths are always workspace-relative. Strip a leading slash or
    // legacy `/workspace/` prefix; the per-agent Workspace owns the root.
    const path = args.path
      .replace(/^\/+/, "")
      .replace(/^workspace\//, "");
    const relativePath = args.path;

    if (isLikelyBinaryPath(path)) {
      throw new Error(
        `Refusing to overwrite likely binary file ${relativePath}.`,
      );
    }

    const existing = await ctx.workspace.readFile(path);
    if (existing !== null && existing === args.content) {
      return {
        content: [
          {
            type: "text",
            text: `No changes for ${relativePath} (${args.content.length} chars)`,
          },
        ],
        details: {},
      };
    }

    await ctx.workspace.writeFileBytes(
      path,
      new TextEncoder().encode(args.content),
    );

    const existed = existing !== null;
    const text = `${existed ? "Updated" : "Created"} ${relativePath} (${args.content.length} chars)`;
    return {
      content: [{ type: "text", text }],
      details: {},
    };
  },
};
