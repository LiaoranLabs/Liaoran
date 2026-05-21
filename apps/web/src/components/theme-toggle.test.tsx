import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppThemeProvider } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";
import { THEME_STORAGE_KEY } from "@/lib/themes";

function setSystemColorScheme(matchesDarkScheme: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: matchesDarkScheme,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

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
    setSystemColorScheme(false);
  });

  it("shows every supported theme and applies a selected theme", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "midnight");

    renderToggle();

    fireEvent.click(screen.getByRole("button", { name: /theme/i }));

    for (const label of ["System", "Daylight", "Midnight", "Sepia", "Forest"]) {
      expect(await screen.findByText(label)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByText("Sepia"));

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("sepia");
    expect(
      screen.getByRole("button", { name: "Theme: Sepia" }),
    ).toBeInTheDocument();
  });

  it("uses the effective system theme metadata for the trigger label", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");

    renderToggle();

    expect(
      screen.getByRole("button", { name: "Theme: Daylight" }),
    ).toBeInTheDocument();
  });
});
