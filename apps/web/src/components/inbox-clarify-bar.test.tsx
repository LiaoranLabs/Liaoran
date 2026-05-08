import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { InboxClarifyBar } from "./inbox-clarify-bar";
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
  useUiStore: (selector: (s: { openAgentTerminal: (id: string) => void }) => unknown) =>
    selector({ openAgentTerminal: () => {} }),
}));

vi.mock("@/hooks/use-tasks", () => ({
  useProcessInbox: () => ({
    mutate: () => {},
    isPending: false,
    error: null,
  }),
  // The bar reads inbox length to gate the Clarify button. Tests don't
  // care about the value beyond "non-empty"; return one stub task so
  // the button is enabled.
  useTasks: () => ({ data: [{ id: "stub" }] }),
}));

function wrap(initialData: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["liaoran", "inbox-last"], initialData);
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/inbox"]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("InboxClarifyBar", () => {
  it("shows the idle CTA when there's no last run", () => {
    const Wrapper = wrap(null);
    render(<Wrapper><InboxClarifyBar /></Wrapper>);
    // Idle state shows "inbox.liaoran.title" key (i18n mock returns the key)
    expect(screen.getByText("inbox.liaoran.title")).toBeInTheDocument();
  });

  it("shows running state when last run is running", () => {
    const Wrapper = wrap({
      id: "r1", agentId: "a1", agentName: "Liaoran", kind: "gtd-inbox",
      status: "running", clarifySummary: null, unreviewedCount: 0,
      startedAt: null, completedAt: null, createdAt: new Date().toISOString(),
    });
    render(<Wrapper><InboxClarifyBar /></Wrapper>);
    expect(screen.getByText("inbox.liaoran.running.title")).toBeInTheDocument();
  });

  it("shows done-with-unreviewed when unreviewedCount > 0", () => {
    const Wrapper = wrap({
      id: "r1", agentId: "a1", agentName: "Liaoran", kind: "gtd-inbox",
      status: "completed",
      clarifySummary: { touchedTasks: [{ taskId: "t1", fields: ["status"] }], comments: [], completedAt: new Date().toISOString() },
      unreviewedCount: 1,
      startedAt: null, completedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    });
    render(<Wrapper><InboxClarifyBar /></Wrapper>);
    // Done state's body uses "inbox.liaoran.done.bodyReview" with {count} substitution
    expect(screen.getByText(/inbox\.liaoran\.done\.bodyReview|to review/i)).toBeInTheDocument();
  });
});
