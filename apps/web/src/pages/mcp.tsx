import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { McpServersCard } from "@/components/settings/mcp-servers-card";
import { MCP_OAUTH_COMPLETE_EVENT } from "@/lib/mcp-oauth";

export default function McpPage() {
  const [searchParams] = useSearchParams();
  const mcpOAuthStatus = searchParams.get("mcp");

  useEffect(() => {
    if (mcpOAuthStatus !== "connected" && mcpOAuthStatus !== "error") return;
    if (!window.opener || window.opener === window) return;
    window.opener.postMessage(
      { type: MCP_OAUTH_COMPLETE_EVENT, status: mcpOAuthStatus },
      window.location.origin,
    );
    window.close();
  }, [mcpOAuthStatus]);

  return (
    <div className="p-6">
      <McpServersCard />
    </div>
  );
}
