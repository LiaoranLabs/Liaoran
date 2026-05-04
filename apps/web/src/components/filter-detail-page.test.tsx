import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { CoachReviewEmptyState } from "./filter-detail-page";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe("CoachReviewEmptyState", () => {
  it("renders the calm copy and a CTA link to /inbox", () => {
    render(
      <MemoryRouter>
        <CoachReviewEmptyState />
      </MemoryRouter>,
    );
    expect(screen.getByText("filters.coachReview.empty.title")).toBeInTheDocument();
    const cta = screen.getByRole("link", { name: /filters\.coachReview\.empty\.cta/i });
    expect(cta).toHaveAttribute("href", "/inbox");
  });
});
