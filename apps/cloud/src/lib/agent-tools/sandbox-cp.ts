/**
 * sandbox_cp — copy between the workspace and the sandbox container
 * with cp-style scheme'd paths (`workspace:///abs`, `sandbox:///abs`).
 * The schemes make the direction self-describing (bare paths on the
 * old sandbox_import invited the two-filesystems confusion the primer
 * fights).
 *
 * workspace→sandbox: file, or a directory's contents (capped file
 * count, enforced in SandboxExecDeps.copyFromWorkspace).
 * sandbox→workspace: ONE file (user re-opened the reverse direction
 * 2026-07-10 — the attach_to_task flow needs container artifacts in
 * the workspace; quota-checked by writeFileStream).
 *
 * Copies are one-way snapshots, never synced. Registration/gating
 * mirrors the sandbox tool (deps.sandbox presence + blocked stub +
 * call-time plan gate); errors come back as data so the model
 * inspects and continues.
 */
import { formatByteSize } from "@liaoran/shared";
import { toolText, toolErr } from "@liaoran/shared/agent/tool-results";
import { Type } from "@sinclair/typebox";
import { tool } from "ai";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  src: Type.String({
    description:
      "Source — workspace:///<absolute path> (file or directory) or sandbox:///<absolute path under /workspace> (file only).",
  }),
  dest: Type.String({
    description:
      "Destination on the OTHER side — sandbox:///… or workspace:///…. A trailing slash means 'into this directory' (appends the source basename).",
  }),
});

/** `scheme:///abs/path` → "/abs/path"; tolerant of `scheme://abs/path`
 *  (missing third slash). Null when the scheme doesn't match. */
function parseUri(uri: string, scheme: "workspace" | "sandbox"): string | null {
  const prefix = `${scheme}://`;
  if (!uri.startsWith(prefix)) return null;
  const rest = uri.slice(prefix.length);
  return `/${rest.replace(/^\/+/, "")}`;
}

/** Trailing-slash dest = "into this directory": append src's basename. */
function resolveDest(rawDest: string, src: string): string {
  if (!rawDest.endsWith("/") || rawDest === "/") return rawDest;
  const base = src.replace(/\/+$/, "").split("/").pop() || "file";
  return `${rawDest.replace(/\/+$/, "")}/${base}`;
}

export function createSandboxCpTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox) return null;
  if ("blockedReason" in sandbox) {
    return tool({
      description:
        "Copy files between the workspace and the sandbox container. CURRENTLY DISABLED for this run — calls return the reason instead of executing.",
      inputSchema: typeboxSchema(Parameters),
      execute: async () => toolErr("sandbox_disabled", sandbox.blockedReason),
    });
  }
  const execDeps = sandbox;
  return tool({
    description:
      "Copy between the workspace and the sandbox container. workspace:///<abs> → sandbox:///<abs under /workspace>: a file, or a directory's contents (capped at 200 files — over that, fetch via the sandbox tool instead). sandbox:///<abs under /workspace> → workspace:///<abs>: ONE file — use this to bring a container artifact into the workspace, e.g. before attach_to_task (attachments must live in the workspace). Trailing slash on dest = into that directory. Copies are one-way snapshots, never synced — re-copy after edits.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args) => {
      const srcUri = args.src.trim();
      const destUri = args.dest.trim();
      const wsSrc = parseUri(srcUri, "workspace");
      const sbxSrc = parseUri(srcUri, "sandbox");
      const wsDest = parseUri(destUri, "workspace");
      const sbxDest = parseUri(destUri, "sandbox");

      if (wsSrc && wsDest) {
        return toolErr(
          "invalid_args",
          "both sides are workspace:// — use the workspace file tools (read/write/mv) instead.",
        );
      }
      if (sbxSrc && sbxDest) {
        return toolErr(
          "invalid_args",
          "both sides are sandbox:// — run `cp` via the sandbox tool instead.",
        );
      }

      try {
        // Plain-text results (like start_server / expose_preview):
        // the model and every log surface read the same line — no
        // per-surface JSON rendering needed.
        if (wsSrc && sbxDest) {
          const { copied } = await execDeps.copyFromWorkspace({
            src: wsSrc.replace(/\/+$/, "") || "/",
            dest: resolveDest(sbxDest, wsSrc),
          });
          const bytes = copied.reduce((sum, f) => sum + f.size, 0);
          return toolText(
            [
              `Copied ${copied.length} file${copied.length === 1 ? "" : "s"} (${formatByteSize(bytes)}) into the sandbox:`,
              // Enough for the model to reference paths; capped so a
              // 200-file copy doesn't flood the transcript.
              ...copied.slice(0, 20).map((f) => `  ${f.dest}`),
              ...(copied.length > 20 ? [`  … +${copied.length - 20} more`] : []),
            ].join("\n"),
          );
        }
        if (sbxSrc && wsDest) {
          const r = await execDeps.copyToWorkspace({
            src: sbxSrc.replace(/\/+$/, ""),
            dest: resolveDest(wsDest, sbxSrc),
          });
          return toolText(
            `Copied to workspace: ${r.dest} (${formatByteSize(r.size)})`,
          );
        }
      } catch (e) {
        return toolErr(
          "copy_failed",
          `sandbox_cp failed: ${e instanceof Error ? e.message : String(e)}`,
          true,
        );
      }
      return toolErr(
        "invalid_args",
        `src/dest must be one workspace:///<abs path> and one sandbox:///<abs path under /workspace>. Got src=${args.src} dest=${args.dest}`,
      );
    },
  });
}
