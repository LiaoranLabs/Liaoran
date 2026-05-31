import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { McpServersCard } from "./mcp-servers-card";

const addServer = vi.fn();
const deleteServer = vi.fn();
const refreshServer = vi.fn();

vi.mock("@/hooks/use-mcp-servers", () => ({
  useMcpServers: () => ({
    data: {
      servers: [
        {
          id: "github-123",
          name: "GitHub",
          url: "https://mcp.github.com/mcp",
          state: "ready",
          error: null,
          authUrl: null,
        },
      ],
      tools: [{ serverId: "github-123", name: "search" }],
    },
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useAddMcpServer: () => ({ mutateAsync: addServer, isPending: false }),
  useDeleteMcpServer: () => ({ mutate: deleteServer, isPending: false }),
  useRefreshMcpServer: () => ({ mutate: refreshServer, isPending: false }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe("McpServersCard", () => {
  beforeEach(() => {
    addServer.mockReset();
    deleteServer.mockReset();
    refreshServer.mockReset();
  });

  it("lists connected MCP servers with discovered tool counts", () => {
    render(<McpServersCard />);

    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("https://mcp.github.com/mcp")).toBeInTheDocument();
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(screen.getByText("1 tool")).toBeInTheDocument();
  });

  it("submits a new MCP server URL from settings", async () => {
    addServer.mockResolvedValue({ state: "ready" });
    render(<McpServersCard />);

    fireEvent.change(screen.getByLabelText("settings.mcp.name"), {
      target: { value: "Notion" },
    });
    fireEvent.change(screen.getByLabelText("settings.mcp.url"), {
      target: { value: "https://mcp.notion.so/mcp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "settings.mcp.add" }));

    expect(addServer).toHaveBeenCalledWith({
      name: "Notion",
      url: "https://mcp.notion.so/mcp",
      headers: [],
    });
  });
});
