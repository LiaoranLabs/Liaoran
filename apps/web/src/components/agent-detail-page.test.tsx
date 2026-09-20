// @vitest-environment jsdom

import { translate } from "@liaoran/shared/locales";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import type { AgentTaskDetail } from "@/hooks/use-agents";
import { showQuotaAwareErrorToast } from "@/lib/billing-errors";
import { AgentDetailPage } from "./agent-detail-page";

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));

vi.mock("@/api/client", () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: Parameters<typeof translate>[1]) => translate("en", key),
  }),
}));
vi.mock("@/lib/billing-errors", () => ({
  showQuotaAwareErrorToast: vi.fn(),
}));
vi.mock("@/hooks/use-agent-review", () => ({
  useAutoAckTaskOnMount: vi.fn(),
}));
vi.mock("@/stores/ui", () => ({ useUiStore: () => vi.fn() }));
vi.mock("@/hooks/use-agent-task-chat", () => ({
  useAgentTaskChat: (agentTaskId: string) => ({
    messages: [],
    isStreaming: false,
    sendMessage: (message: { text: string }) =>
      sendMessage(agentTaskId, message),
    stop: vi.fn(),
  }),
}));
vi.mock("@/components/agent/run-feed", () => ({
  RunFeed: () => <div>Transcript</div>,
  LivePlan: () => null,
  RunHeader: () => null,
}));

function run(id: string): AgentTaskDetail {
  return {
    id,
    agentId: "agent-1",
    agentName: "Test agent",
    taskId: null,
    kind: "chat",
    status: "completed",
    summary: id,
    error: null,
    startedAt: null,
    completedAt: "2026-09-01T00:00:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    workspaceProjectId: null,
    workspaceProjectName: null,
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let serverRuns: AgentTaskDetail[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  serverRuns = [run("last-run")];
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === "/agents/agent-1")
      return { id: "agent-1", name: "Test agent", botConfig: null } as never;
    if (path.startsWith("/agents/tasks?"))
      return { rows: [...serverRuns], total: serverRuns.length } as never;
    const detail = serverRuns.find((row) => path === `/agents/tasks/${row.id}`);
    if (detail) return detail as never;
    throw new Error("Run not found");
  });
  vi.mocked(api.delete).mockImplementation(async (path) => {
    serverRuns = serverRuns.filter((row) => path !== `/agents/tasks/${row.id}`);
    return { ok: true } as never;
  });
  vi.mocked(api.post).mockImplementation(async () => {
    serverRuns = [
      { ...run("new-chat"), status: "discussion", completedAt: null },
      ...serverRuns,
    ];
    return { agentTaskId: "new-chat", agentId: "agent-1" } as never;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderPage() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/agent/agent-1"]}>
          <Routes>
            <Route path="/agent/:agentId" element={<AgentDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

async function eventually(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    check();
  });
}

function button(text: string) {
  const found = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(text),
  );
  expect(found, `Missing button: ${text}`).toBeDefined();
  return found!;
}

async function click(text: string) {
  await act(async () => button(text).click());
}

describe("agent run history", () => {
  it("replaces the deleted last run with a new-chat action and sends to the new session", async () => {
    await renderPage();
    await eventually(() =>
      expect(container.querySelector("input")).not.toBeNull(),
    );

    await click("Delete run");
    await eventually(() => {
      expect(api.delete).toHaveBeenCalledWith("/agents/tasks/last-run");
      expect(container.querySelector("input")).toBeNull();
      expect(button("New Chat").disabled).toBe(false);
    });

    await click("New Chat");
    await eventually(() => {
      expect(api.post).toHaveBeenCalledWith("/agents/agent-1/chats", {});
      expect(container.querySelector("main h2")?.textContent).toBe("new-chat");
      expect(container.querySelector("input")).not.toBeNull();
    });

    const input = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "Hello again");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("new-chat", {
      text: "Hello again",
    });
  });

  it("selects a remaining run when the selected run is deleted", async () => {
    serverRuns = [run("newest-run"), run("older-run")];
    await renderPage();
    await eventually(() =>
      expect(container.querySelector("main h2")?.textContent).toBe(
        "newest-run",
      ),
    );
    await click("older-run");
    expect(container.querySelector("main h2")?.textContent).toBe("older-run");

    await click("Delete run");
    await eventually(() => {
      expect(container.querySelector("main h2")?.textContent).toBe(
        "newest-run",
      );
      expect(container.querySelector("input")).not.toBeNull();
      expect(container.textContent).not.toContain("older-run");
    });
  });

  it("keeps the current run selected when a newer run arrives", async () => {
    await renderPage();
    await eventually(() =>
      expect(container.querySelector("main h2")?.textContent).toBe("last-run"),
    );
    serverRuns = [run("newer-run"), ...serverRuns];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["agent-tasks"] });
    });
    await eventually(() => {
      expect(button("newer-run")).toBeDefined();
      expect(container.querySelector("main h2")?.textContent).toBe("last-run");
    });
  });

  it("keeps the empty state usable when creating a chat fails", async () => {
    serverRuns = [];
    const error = new Error("Chat unavailable");
    vi.mocked(api.post).mockRejectedValueOnce(error);
    await renderPage();
    await eventually(() => expect(button("New Chat").disabled).toBe(false));
    await click("New Chat");
    await eventually(() => {
      expect(showQuotaAwareErrorToast).toHaveBeenCalledWith(
        expect.any(Function),
        error,
        error.message,
      );
      expect(container.querySelector("input")).toBeNull();
      expect(button("New Chat").disabled).toBe(false);
    });
  });
});
