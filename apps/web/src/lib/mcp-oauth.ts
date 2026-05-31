export const MCP_OAUTH_COMPLETE_EVENT = "liaoran:mcp-oauth-complete";

export type McpOAuthCompleteStatus = "connected" | "error";

export interface McpOAuthCompleteMessage {
  type: typeof MCP_OAUTH_COMPLETE_EVENT;
  status: McpOAuthCompleteStatus;
}

export function openMcpOAuthPopup(url = "about:blank"): Window | null {
  const width = 520;
  const height = 720;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
  return window.open(
    url,
    "liaoran-mcp-oauth",
    [
      "popup=yes",
      `width=${width}`,
      `height=${height}`,
      `left=${Math.round(left)}`,
      `top=${Math.round(top)}`,
      "resizable=yes",
      "scrollbars=yes",
    ].join(","),
  );
}

export function isMcpOAuthCompleteMessage(
  value: unknown,
): value is McpOAuthCompleteMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === MCP_OAUTH_COMPLETE_EVENT
  );
}
