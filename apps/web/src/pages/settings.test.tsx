import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import SettingsPage from "./settings";

vi.mock("@/components/settings/agents-card", () => ({
  AgentsCard: () => <div data-testid="agents-card" />,
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    locale: "en",
    locales: ["en", "zh-CN"],
    localeLabels: { en: "English", "zh-CN": "中文" },
    setLocale: () => undefined,
    t: (key: string) => key,
  }),
}));

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, "..");

function readWeb(path: string): string {
  return readFileSync(resolve(webRoot, path), "utf8");
}

describe("SettingsPage appearance settings", () => {
  it("shows theme and language settings in the settings page", () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("settings.appearance")).toBeInTheDocument();
    expect(screen.getByText("settings.theme")).toBeInTheDocument();
    expect(screen.getByText("settings.language")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Theme:/ })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /settings\.language:/ }),
    ).toBeInTheDocument();
  });

  it("keeps theme and language controls out of the header", () => {
    const source = readWeb("components/layout/header.tsx");

    expect(source).not.toContain("ThemeToggle");
    expect(source).not.toContain("Languages");
    expect(source).not.toContain("common.language");
    expect(source).not.toContain("setLocale");
  });

  it("keeps settings inside the user menu instead of the header chrome", () => {
    const source = readWeb("components/layout/header.tsx");

    expect(source).toContain('DropdownMenuItem render={<Link to="/settings" />}');
    expect(source).not.toContain("useLocation");
    expect(source).not.toContain("location.pathname ===");
  });
});
