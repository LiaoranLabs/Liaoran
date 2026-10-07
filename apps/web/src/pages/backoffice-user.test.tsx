import type { BackofficeUserDetailResponse } from "@liaoran/shared";
import { translate } from "@liaoran/shared/locales";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BackofficeUserPage from "./backoffice-user";
import { formatCredits } from "@/lib/backoffice-format";

const query = vi.hoisted(() => ({
  data: null as BackofficeUserDetailResponse | null,
  isLoading: false,
  isError: false,
}));
vi.mock("@/hooks/use-backoffice", () => ({
  useBackofficeMe: () => ({ data: { admin: true }, isError: false }),
  useBackofficeUserDetail: () => query,
  useBackofficeUsers: vi.fn(),
  useSetBackofficeUserPlan: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: Parameters<typeof translate>[1]) => translate("en", key),
  }),
}));
vi.mock("@/components/backoffice/backoffice-schedules", () => ({
  BackofficeSchedules: () => null,
}));

beforeEach(() => {
  const periodStart = "2026-09-22T09:21:28.961Z";
  const periodEnd = "2026-10-22T09:21:28.961Z";
  query.data = {
    user: {
      id: "user-1",
      email: "user@example.test",
      name: "User",
      image: null,
      createdAt: periodStart,
      updatedAt: periodStart,
    },
    entitlement: {
      effectivePlan: "free",
      effectiveSource: "baseline_override",
      baselinePlan: "free",
      planOverride: null,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      quotaOverride: null,
      activeSubscriptions: [],
      quotas: {
        aiCredits: 3,
        agentAutoRunsPerDay: 5,
        workspaceBytes: 1000,
        maxFileBytes: 100,
      },
    },
    usage: {
      periodStart,
      periodEnd,
      aiCreditsUsed: 0.095362,
      aiCost: 0.07946663266240003,
      aiInputTokens: 413996,
      aiOutputTokens: 5498,
      aiCacheReadTokens: 284672,
      aiRunCount: 32,
      aiDecisionCount: 1,
      aiDecisionCost: 0.000055398,
      aiDecisionCredits: 0.000067,
      workspaceBytesSnapshot: 0,
      workspaceSnapshotAt: null,
      updatedAt: periodStart,
    },
  };
});

function renderPage() {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/backoffice/users/user-1"]}>
      <Routes>
        <Route
          path="/backoffice/users/:userId"
          element={<BackofficeUserPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("backoffice AI usage", () => {
  it("shows precise credits and the decision breakdown without adding it to totals again", () => {
    const html = renderPage();
    expect(html).toContain("9.5362 Credits / 300 Credits");
    expect(html).toContain("$0.079467");
    expect(html).toContain("Patrol decisions");
    expect(html).toContain("Decision cost (USD)");
    expect(html).toContain("$0.000055");
    expect(html).toContain("Decision credits used");
    expect(html).toContain("0.0067 Credits");
    expect(html).toContain("Cache read tokens");
    expect(html).toContain("284,672");
    // The user list and its compact layout use this same formatter.
    expect(formatCredits(0.000001)).toBe("0.0001 Credits");
  });

  it("keeps absent usage distinct from known zero usage", () => {
    query.data!.usage = null;
    const html = renderPage();
    expect(html).toContain("- / 300 Credits");
    expect(html).not.toContain(">0 Credits<");
    expect(html).not.toContain("$0.00");
    expect(formatCredits(0)).toBe("0 Credits");
  });
});
