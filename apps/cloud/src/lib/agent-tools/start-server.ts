/**
 * start_server — launch a long-running server/watcher in the sandbox
 * container as a MANAGED BACKGROUND PROCESS and (optionally) wait until
 * its port is listening. This is the reliable counterpart to running a
 * dev server through `sandbox`: that tool streams a foreground command
 * and only returns when its stdio closes, so a server started there
 * blocks the run until its timeout. start_server returns immediately
 * with a process handle, then TCP-probes the port so the caller can
 * hand the port straight to `expose_preview` without racing an
 * un-booted server.
 *
 * Same gating story as `sandbox`: present only when the agent opted into the
 * sandbox and env.Sandbox exists; a `blockedReason` variant registers a
 * stub that explains itself instead of executing.
 */
import { Type, type Static } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText, toolErr } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import type { ToolDeps } from "./types";

const DEFAULT_READY_TIMEOUT_S = 30;
const MAX_READY_TIMEOUT_S = 120;

const Parameters = Type.Object({
  command: Type.String({
    description:
      "Server start command, e.g. `npm run dev`. Runs in the background — do NOT add `&`/`nohup`; the tool detaches it for you. cwd defaults to /workspace/project.",
  }),
  port: Type.Number({
    description:
      "Port the server will listen on. The tool waits for this port to accept connections before returning.",
  }),
  cwd: Type.Optional(Type.String()),
  readyTimeoutSeconds: Type.Optional(
    Type.Number({ description: "How long to wait for the port. Default 30, max 120." }),
  ),
});
type Args = Static<typeof Parameters>;

export function createStartServerTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox) return null;
  if ("blockedReason" in sandbox) {
    return tool({
      description:
        "Start a long-running server in the sandbox container as a background process. CURRENTLY DISABLED for this run — calls return the reason instead of executing.",
      inputSchema: typeboxSchema(Parameters),
      execute: async () => toolErr("sandbox_disabled", sandbox.blockedReason),
    });
  }
  const serverDeps = sandbox;
  return tool({
    description:
      "Start a long-running server or watcher (e.g. `npm run dev`) in the sandbox CONTAINER as a managed background process, then wait for its port to come up. Use this instead of `sandbox` for anything that doesn't exit on its own — a server run through `sandbox` blocks until its timeout. Pass the plain command (no `&`/`nohup`). On success, call `expose_preview(port)` to get a public URL to share. The process keeps running in the background after this returns.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args: Args) => {
      const port = Math.trunc(args.port);
      if (port < 1 || port > 65535) {
        return toolErr("invalid_port", `Invalid port ${args.port} — expected 1-65535.`);
      }
      const readyTimeoutMs =
        Math.min(
          Math.max(Math.trunc(args.readyTimeoutSeconds ?? DEFAULT_READY_TIMEOUT_S), 1),
          MAX_READY_TIMEOUT_S,
        ) * 1000;

      const result = await serverDeps.startServer({
        command: args.command,
        cwd: args.cwd,
        port,
        readyTimeoutMs,
      });

      const logs = result.logsTail ? `\n\nRecent output:\n${result.logsTail}` : "";
      if (result.ready) {
        return toolText(
          `Server started in the background (process ${result.processId}); ` +
            `port ${port} is accepting connections. ` +
            `Call expose_preview(${port}) to get a public URL to share with the user. ` +
            `It keeps running until the workbench sleeps or restarts.${logs}`,
        );
      }
      return toolText(
        `Started process ${result.processId} for \`${args.command}\`, but port ${port} ` +
          `did not come up within ${Math.round(readyTimeoutMs / 1000)}s (status: ${result.status}). ` +
          `It may still be starting, need a different port, or have crashed — inspect the output, ` +
          `then retry (bump readyTimeoutSeconds) or fix the command.${logs}`,
      );
    },
  });
}
