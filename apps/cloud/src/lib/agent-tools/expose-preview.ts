/**
 * expose_preview — publish a container port behind a temporary public
 * *.trycloudflare.com URL (Cloudflare quick tunnel) so the user can
 * try a web app the agent built in the sandbox.
 */
import { Type, type Static } from "@sinclair/typebox";
import { tool } from "ai";
import { toolText, toolErr } from "@liaoran/shared/agent/tool-results";
import { typeboxSchema } from "./schema";
import { VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE } from "./preview-guidance";
import type { ToolDeps } from "./types";

const Parameters = Type.Object({
  port: Type.Number({
    description: "Container port the server is listening on (1-65535).",
  }),
});
type Args = Static<typeof Parameters>;

export function createExposePreviewTool(deps: ToolDeps) {
  const sandbox = deps.sandbox;
  if (!sandbox) return null;
  // Same gating story as the sandbox tool: projectless runs get a
  // stub that only explains itself.
  if ("blockedReason" in sandbox) {
    return tool({
      description:
        "Publish a sandbox container port behind a temporary public URL. CURRENTLY DISABLED for this run — calls return the reason instead of executing.",
      inputSchema: typeboxSchema(Parameters),
      execute: async () => toolErr("sandbox_disabled", sandbox.blockedReason),
    });
  }
  return tool({
    description:
      "Publish a sandbox container port behind a temporary public *.trycloudflare.com URL so the user can try a web app built in the sandbox. " +
      VITE_TRYCLOUDFLARE_ALLOWED_HOSTS_GUIDANCE +
      " Start the server FIRST with `start_server(command, port)` — it runs the server in the background and waits for the port; once it reports ready, call this with the same port and share the returned URL with the user. The URL is TEMPORARY: the workbench's idle sleep ends it, and it changes after a container restart.",
    inputSchema: typeboxSchema(Parameters),
    execute: async (args: Args) => {
      const port = Math.trunc(args.port);
      if (port < 1 || port > 65535) {
        return toolErr("invalid_port", `Invalid port ${args.port} — expected 1-65535.`);
      }
      let url: string;
      try {
        url = await sandbox.getPreviewUrl(port);
      } catch (e) {
        // The quick tunnel's first-call cold start can outlast the
        // bound. The setup keeps running in the background and the
        // result is cached, so a retry usually returns the URL — steer
        // the model to retry rather than treating this as fatal.
        const reason = e instanceof Error ? e.message : String(e);
        return toolErr(
          "tunnel_not_ready",
          `The preview tunnel for port ${port} did not come up in time (${reason}). ` +
            "The server is unaffected and the tunnel is still being set up in the background — " +
            "call expose_preview again in a few seconds to get the URL. " +
            "If it keeps timing out, the container may lack outbound network for the tunnel.",
          true,
        );
      }
      return toolText(
        `Preview live: ${url} (container port ${port}). Share this URL with the user. ` +
          "It is temporary — the workbench's idle sleep ends it and a restart changes it. " +
          "Keep the server process running in the background.",
      );
    },
  });
}
