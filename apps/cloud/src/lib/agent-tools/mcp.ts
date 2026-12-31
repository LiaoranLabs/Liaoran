import { tool, type ToolSet } from "ai";
import { z } from "zod";

export interface McpToolDescriptor {
  serverId: string;
  name: string;
  description?: string;
  title?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
}

export type McpToolCallParams = {
  serverId: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type McpToolCallResult = {
  isError?: boolean;
  content?: Array<
    | { type: "text"; text?: string }
    | { type: "image"; data?: string; mimeType?: string }
    | { type: "audio"; data?: string; mimeType?: string }
    | { type: string; [key: string]: unknown }
  >;
  [key: string]: unknown;
};

export type McpToolCaller = (
  params: McpToolCallParams,
) => Promise<McpToolCallResult>;

export const MCP_TOOL_TOGGLE = "mcp";

export function getMcpAIToolName(serverId: string, toolName: string): string {
  return `tool_${serverId.replace(/-/g, "")}_${toolName}`;
}

export function isExplicitMcpToolRequest(text: string | null | undefined) {
  return /^\s*mcp\s+\S+/i.test(text ?? "");
}

export function shouldEnableMcpTools(
  configuredTools: readonly string[],
  latestUserText: string | null | undefined,
): boolean {
  return (
    configuredTools.length === 0 ||
    configuredTools.includes(MCP_TOOL_TOGGLE) ||
    isExplicitMcpToolRequest(latestUserText)
  );
}

function objectArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function inputSchemaFromJson(jsonSchema: unknown) {
  try {
    return z.fromJSONSchema(
      (jsonSchema ?? { type: "object" }) as Parameters<
        typeof z.fromJSONSchema
      >[0],
    );
  } catch {
    return z.object({}).passthrough();
  }
}

function mcpErrorMessage(result: McpToolCallResult): string {
  const firstText = result.content?.find(
    (item): item is { type: "text"; text?: string } => item.type === "text",
  );
  return firstText?.text || "MCP tool call failed";
}

export function buildMcpToolSet(
  mcpTools: McpToolDescriptor[],
  callMcpTool: McpToolCaller,
): ToolSet {
  const out: ToolSet = {};
  for (const mcpTool of mcpTools) {
    const toolName = getMcpAIToolName(mcpTool.serverId, mcpTool.name);
    const description =
      mcpTool.description ??
      `Call MCP tool ${mcpTool.name} from server ${mcpTool.serverId}.`;
    out[toolName] = tool({
      description:
        mcpTool.serverId === "composio"
          ? `${description}\nUse this for requested app actions. If an account is missing or expired, ask the space owner to connect it in Settings → Apps. Confirm the account, destination and content with the user before sending or publishing.`
          : `${description}\nUse this when the user asks for "mcp ${mcpTool.name}".`,
      inputSchema: inputSchemaFromJson(mcpTool.inputSchema),
      execute: async (args: unknown) => {
        const result = await callMcpTool({
          serverId: mcpTool.serverId,
          name: mcpTool.name,
          arguments: objectArgs(args),
        });
        if (result.isError) {
          throw new Error(mcpErrorMessage(result));
        }
        return result;
      },
    });
  }
  return out;
}
