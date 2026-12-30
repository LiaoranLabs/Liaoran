import { describe, expect, it, vi } from "vitest";

import {
  buildMcpAddServerOptions,
  UserWorkspace,
} from "../src/agent/user-workspace";

describe("UserWorkspace MCP server connection options", () => {
  it("keeps legacy Composio registrations out of the custom catalog and agent tools", async () => {
    const servers = {
      composio: { server_url: "https://connect.composio.dev/mcp" },
      legacy: { server_url: "https://connect.composio.dev/mcp/?source=old" },
      custom: { server_url: "https://example.org/mcp" },
    };
    const entries = Object.keys(servers).map((serverId) => ({ serverId, name: "search" }));
    const workspace = {
      env: { COMPOSIO_API_KEY: "test" },
      apps: { listTools: async () => [{ serverId: "composio", name: "COMPOSIO_SEARCH_TOOLS" }] },
      getMcpServers: () => ({
        servers,
        tools: entries,
        prompts: entries,
        resources: entries,
        resourceTemplates: entries,
      }),
      mcp: {
        waitForConnections: async () => {},
        listServers: () => Object.entries(servers).map(([id, server]) => ({ id, ...server })),
        listTools: ({ serverId }: { serverId: string[] }) =>
          entries.filter((entry) => serverId.includes(entry.serverId)),
      },
    };
    const view = await UserWorkspace.prototype.getUserMcpState.call(workspace);
    expect(view.servers.map((server) => server.id)).toEqual(["custom"]);
    for (const items of [view.tools, view.prompts, view.resources, view.resourceTemplates])
      expect(items.map((entry) => entry.serverId)).toEqual(["custom"]);
    const tools = await UserWorkspace.prototype.listReadyMcpTools.call(workspace);
    expect(tools.map((tool) => tool.name)).toEqual(["search", "COMPOSIO_SEARCH_TOOLS"]);
  });

  it("directs public Composio connections to Apps", async () => {
    await expect(UserWorkspace.prototype.connectMcpServer.call({}, {
      name: "Composio",
      url: "https://connect.composio.dev/mcp",
    })).rejects.toThrow("Settings → Apps");
  });

  it("passes the request origin as the OAuth callback host", () => {
    const options = buildMcpAddServerOptions({
      name: "Smithery NWS",
      url: "https://server.smithery.ai/@smithery-ai/national-weather-service/mcp",
      callbackHost: "https://app.example.com",
      transportType: "streamable-http",
      headers: [{ name: "Authorization", value: "Bearer token" }],
    });

    expect(options).toEqual({
      callbackHost: "https://app.example.com",
      transport: {
        type: "streamable-http",
        headers: { Authorization: "Bearer token" },
      },
    });
  });

  it("uses those options when connecting through the Cloudflare Agents SDK", async () => {
    const addMcpServer = vi.fn(async () => ({
      id: "server-1",
      state: "ready",
    }));

    await UserWorkspace.prototype.connectMcpServer.call(
      { addMcpServer },
      {
        name: "Smithery NWS",
        url: "https://server.smithery.ai/@smithery-ai/national-weather-service/mcp",
        callbackHost: "https://app.example.com",
      },
    );

    expect(addMcpServer).toHaveBeenCalledWith(
      "Smithery NWS",
      "https://server.smithery.ai/@smithery-ai/national-weather-service/mcp",
      {
        callbackHost: "https://app.example.com",
        transport: {
          type: "auto",
          headers: {},
        },
      },
    );
  });
});
