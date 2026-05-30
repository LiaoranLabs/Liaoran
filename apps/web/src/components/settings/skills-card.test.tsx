import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { SkillsCard } from "./skills-card";

vi.mock("@/hooks/use-workspace-skills", () => ({
  useWorkspaceSkills: () => ({
    data: [
      {
        id: "/.liaoran/skills/autoplan/SKILL.md",
        name: "autoplan",
        description: "Create an execution plan",
        path: "/.liaoran/skills/autoplan/SKILL.md",
      },
    ],
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-workspace-files", () => ({
  useUploadWorkspaceFiles: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe("SkillsCard", () => {
  it("links each installed skill to its workspace markdown detail", () => {
    renderWithRouter(<SkillsCard />);

    fireEvent.click(screen.getByRole("link", { name: /autoplan/i }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/workspace?path=%2F.liaoran%2Fskills%2Fautoplan%2FSKILL.md",
    );
  });
});

function renderWithRouter(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route
            path="/settings"
            element={
              <>
                {ui}
                <LocationProbe />
              </>
            }
          />
          <Route path="/workspace" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
    </div>
  );
}
