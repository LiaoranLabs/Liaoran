import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { AppThemeProvider } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";
import { THEME_STORAGE_KEY } from "@/lib/themes";

function renderToggle() {
  return render(
    <AppThemeProvider>
      <ThemeToggle />
    </AppThemeProvider>,
  );
}

describe("ThemeToggle", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("shows every supported theme and applies a selected theme", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "midnight");

    renderToggle();

    fireEvent.click(screen.getByRole("button", { name: /theme/i }));

    for (const label of ["Daylight", "Midnight", "Sepia", "Forest"]) {
      expect(await screen.findByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("System")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Sepia"));

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("sepia");
    expect(
      screen.getByRole("button", { name: "Theme: Sepia" }),
    ).toBeInTheDocument();
  });

  it("migrates a legacy system selection to the default named theme", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");

    renderToggle();

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("midnight");
    expect(
      screen.getByRole("button", { name: "Theme: Midnight" }),
    ).toBeInTheDocument();
  });
});
