import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { InboxCoachBar } from "./inbox-coach-bar";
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
}));

function wrap(initialData: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["coach", "inbox-last"], initialData);
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/inbox"]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("InboxCoachBar", () => {
  it("shows the idle CTA when there's no last run", () => {
    const Wrapper = wrap(null);
    render(<Wrapper><InboxCoachBar /></Wrapper>);
    // Idle state shows "inbox.coach.title" key (i18n mock returns the key)
    expect(screen.getByText("inbox.coach.title")).toBeInTheDocument();
  });

  it("shows running state when last run is running", () => {
    const Wrapper = wrap({
      id: "r1", agentId: "a1", agentName: "Coach", kind: "gtd-inbox",
      status: "running", coachSummary: null, unreviewedCount: 0,
      startedAt: null, completedAt: null, createdAt: new Date().toISOString(),
    });
    render(<Wrapper><InboxCoachBar /></Wrapper>);
    expect(screen.getByText("inbox.coach.running.title")).toBeInTheDocument();
  });

  it("shows done-with-unreviewed when unreviewedCount > 0", () => {
    const Wrapper = wrap({
      id: "r1", agentId: "a1", agentName: "Coach", kind: "gtd-inbox",
      status: "completed",
      coachSummary: { touchedTasks: [{ taskId: "t1", fields: ["status"] }], comments: [], completedAt: new Date().toISOString() },
      unreviewedCount: 1,
      startedAt: null, completedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    });
    render(<Wrapper><InboxCoachBar /></Wrapper>);
    // Done state's body uses "inbox.coach.done.bodyReview" with {count} substitution
    expect(screen.getByText(/inbox\.coach\.done\.bodyReview|to review/i)).toBeInTheDocument();
  });
});
