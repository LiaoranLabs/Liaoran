import { describe, expect, it, vi } from "vitest";

import {
  buildMcpAddServerOptions,
  UserWorkspace,
} from "../src/agent/user-workspace";

describe("UserWorkspace MCP server connection options", () => {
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
