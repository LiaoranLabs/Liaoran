import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CoachBell } from "./coach-bell";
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

function wrap(runs: unknown[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["coach", "runs"], runs);
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe("CoachBell", () => {
  it("renders the bell with no dot when there are no unreviewed runs", () => {
    const Wrapper = wrap([]);
    render(<Wrapper><CoachBell /></Wrapper>);
    expect(screen.getByRole("button", { name: /coach\.bell\.title/i })).toBeInTheDocument();
    expect(screen.queryByTestId("coach-bell-dot")).not.toBeInTheDocument();
  });

  it("renders the dot when any run is unreviewed", () => {
    const Wrapper = wrap([
      {
        id: "r1", agentId: "a1", agentName: "Coach", kind: "gtd-inbox",
        status: "completed", coachSummary: null, unreviewedCount: 1,
        startedAt: null, completedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ]);
    render(<Wrapper><CoachBell /></Wrapper>);
    expect(screen.getByTestId("coach-bell-dot")).toBeInTheDocument();
  });
});
