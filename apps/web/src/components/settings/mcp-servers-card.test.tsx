import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { McpServersCard } from "./mcp-servers-card";

const addServer = vi.fn();
const deleteServer = vi.fn();
const refreshServer = vi.fn();
const refetchServers = vi.fn();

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
    refetch: refetchServers,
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
    refetchServers.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists connected MCP servers with discovered tool counts", () => {
    render(<McpServersCard />);

    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("https://mcp.github.com/mcp")).toBeInTheDocument();
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(screen.getByText("1 tool")).toBeInTheDocument();
  });

  it("submits a new MCP server URL from settings", async () => {
    const popup = createPopup();
    vi.spyOn(window, "open").mockReturnValue(popup);
    addServer.mockResolvedValue({ state: "ready" });
    render(<McpServersCard />);

    fireEvent.change(screen.getByLabelText("settings.mcp.name"), {
      target: { value: "Notion" },
    });
    fireEvent.change(screen.getByLabelText("settings.mcp.url"), {
      target: { value: "https://mcp.notion.so/mcp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "settings.mcp.add" }));

    await waitFor(() => {
      expect(addServer).toHaveBeenCalledWith({
        name: "Notion",
        url: "https://mcp.notion.so/mcp",
        headers: [],
      });
    });
    expect(popup.close).toHaveBeenCalled();
  });

  it("opens OAuth authorization in a popup when the server requires auth", async () => {
    const popup = createPopup();
    const open = vi.spyOn(window, "open").mockReturnValue(popup);
    addServer.mockResolvedValue({
      state: "authenticating",
      authUrl: "https://auth.example.com/oauth",
    });
    render(<McpServersCard />);

    fireEvent.change(screen.getByLabelText("settings.mcp.name"), {
      target: { value: "Smithery" },
    });
    fireEvent.change(screen.getByLabelText("settings.mcp.url"), {
      target: {
        value: "https://server.smithery.ai/@smithery-ai/national-weather-service/mcp",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "settings.mcp.add" }));

    await waitFor(() => {
      expect(popup.location.href).toBe("https://auth.example.com/oauth");
    });
    expect(open).toHaveBeenCalledWith(
      "about:blank",
      "liaoran-mcp-oauth",
      expect.stringContaining("popup=yes"),
    );
  });

  it("shows a blocked-popup error when OAuth cannot open a popup", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    addServer.mockResolvedValue({
      state: "authenticating",
      authUrl: "https://auth.example.com/oauth",
    });
    render(<McpServersCard />);

    fireEvent.change(screen.getByLabelText("settings.mcp.name"), {
      target: { value: "Smithery" },
    });
    fireEvent.change(screen.getByLabelText("settings.mcp.url"), {
      target: {
        value: "https://server.smithery.ai/@smithery-ai/national-weather-service/mcp",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "settings.mcp.add" }));

    expect(
      await screen.findByText("settings.mcp.popupBlocked"),
    ).toBeInTheDocument();
  });

  it("refreshes MCP state when the OAuth popup reports completion", () => {
    render(<McpServersCard />);

    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: { type: "liaoran:mcp-oauth-complete", status: "connected" },
      }),
    );

    expect(refetchServers).toHaveBeenCalled();
  });
});

function createPopup(): Window {
  let closed = false;
  const popup = {
    get closed() {
      return closed;
    },
    close: vi.fn(() => {
      closed = true;
    }),
    focus: vi.fn(),
    location: { href: "about:blank" },
  };
  return popup as unknown as Window;
}
