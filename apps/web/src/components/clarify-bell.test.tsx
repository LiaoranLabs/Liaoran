import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClarifyBell } from "./clarify-bell";
import type { ReactNode } from "react";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    locale: "en",
    locales: ["en", "zh-CN"],
    localeLabels: { en: "English", "zh-CN": "中文" },
    setLocale: () => {},
    t: (key: string) => key,
  }),
}));

vi.mock("@/stores/ui", () => ({
  useUiStore: (selector: (s: { openAgentTerminal: () => void; openTaskDetail: () => void }) => unknown) =>
    selector({ openAgentTerminal: () => {}, openTaskDetail: () => {} }),
}));

vi.mock("react-router", () => ({
  useNavigate: () => () => {},
}));

function wrap(notifications: unknown[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["notifications"], notifications);
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const NOW = new Date().toISOString();

describe("ClarifyBell", () => {
  it("renders the bell with no dot when there are no unread notifications", () => {
    const Wrapper = wrap([]);
    render(<Wrapper><ClarifyBell /></Wrapper>);
    expect(screen.getByRole("button", { name: /liaoran\.bell\.title/i })).toBeInTheDocument();
    expect(screen.queryByTestId("clarify-bell-dot")).not.toBeInTheDocument();
  });

  it("renders the dot when any notification is unread", () => {
    const Wrapper = wrap([
      {
        id: "n1",
        kind: "clarify",
        taskId: null,
        entityId: "at1",
        actorId: "a1",
        payload: {
          agentId: "a1",
          agentName: "Liaoran",
          runKind: "gtd-inbox",
          status: "completed",
          summary: null,
        },
        readAt: null,
        dismissedAt: null,
        createdAt: NOW,
      },
    ]);
    render(<Wrapper><ClarifyBell /></Wrapper>);
    expect(screen.getByTestId("clarify-bell-dot")).toBeInTheDocument();
  });

  it("hides the dot when all notifications are read", () => {
    const Wrapper = wrap([
      {
        id: "n1",
        kind: "clarify",
        taskId: null,
        entityId: "at1",
        actorId: "a1",
        payload: { agentName: "Liaoran", runKind: "gtd-inbox", status: "completed" },
        readAt: NOW,
        dismissedAt: null,
        createdAt: NOW,
      },
    ]);
    render(<Wrapper><ClarifyBell /></Wrapper>);
    expect(screen.queryByTestId("clarify-bell-dot")).not.toBeInTheDocument();
  });
});
