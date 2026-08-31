import { describe, expect, it, vi } from "vitest";

import {
  buildMcpToolSet,
  getMcpAIToolName,
  shouldEnableMcpTools,
} from "../src/lib/agent-tools/mcp";

describe("MCP AI tool proxying", () => {
  it("namespaces MCP tools and delegates calls to the user MCP manager", async () => {
    const callMcpTool = vi.fn(async () => ({
      content: [{ type: "text", text: "found it" }],
    }));
    const tools = buildMcpToolSet(
      [
        {
          serverId: "github-123",
          name: "search",
          description: "Search issues",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string" } },
            required: ["query"],
          },
        },
      ],
      callMcpTool,
    );

    const toolName = getMcpAIToolName("github-123", "search");
    expect(toolName).toBe("tool_github123_search");
    expect(Object.keys(tools)).toEqual([toolName]);

    const result = await tools[toolName]!.execute!(
      { query: "bug" },
      {
        toolCallId: "call-1",
        messages: [],
        abortSignal: undefined,
        experimental_context: undefined,
      },
    );

    expect(callMcpTool).toHaveBeenCalledWith({
      serverId: "github-123",
      name: "search",
      arguments: { query: "bug" },
    });
    expect(result).toEqual({ content: [{ type: "text", text: "found it" }] });
  });

  it("surfaces MCP tool errors as thrown tool failures", async () => {
    const tools = buildMcpToolSet(
      [
        {
          serverId: "github-123",
          name: "create_issue",
          description: "Create issue",
          inputSchema: { type: "object" },
        },
      ],
      async () => ({
        isError: true,
        content: [{ type: "text", text: "permission denied" }],
      }),
    );

    await expect(
      tools[getMcpAIToolName("github-123", "create_issue")]!.execute!(
        {},
        {
          toolCallId: "call-2",
          messages: [],
          abortSignal: undefined,
          experimental_context: undefined,
        },
      ),
    ).rejects.toThrow("permission denied");
  });
});

describe("MCP tool enablement", () => {
  it("enables MCP when the agent allowlist includes the MCP toggle", () => {
    expect(shouldEnableMcpTools(["web_search", "mcp"], "weather")).toBe(true);
  });

  it("enables MCP for explicit MCP command prompts", () => {
    expect(
      shouldEnableMcpTools(
        ["web_search"],
        "mcp get_current_weather 40.7128,-74.0060",
      ),
    ).toBe(true);
  });

  it("keeps MCP disabled for restricted agents without an explicit MCP command", () => {
    expect(shouldEnableMcpTools(["web_search"], "weather in New York")).toBe(
      false,
    );
  });
});
