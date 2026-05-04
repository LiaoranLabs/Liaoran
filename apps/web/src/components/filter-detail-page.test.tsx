import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { AwaitingReviewEmptyState } from "./filter-detail-page";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe("AwaitingReviewEmptyState", () => {
  it("renders the calm copy and a CTA link to /inbox", () => {
    render(
      <MemoryRouter>
        <AwaitingReviewEmptyState />
      </MemoryRouter>,
    );
    expect(screen.getByText("filters.toReview.empty.title")).toBeInTheDocument();
    const cta = screen.getByRole("link", { name: /filters\.toReview\.empty\.cta/i });
    expect(cta).toHaveAttribute("href", "/inbox");
  });
});
