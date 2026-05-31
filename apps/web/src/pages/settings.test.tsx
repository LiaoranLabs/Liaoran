import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import SettingsPage from "./settings";

vi.mock("@/components/settings/agents-card", () => ({
  AgentsCard: () => <div data-testid="agents-card" />,
}));

vi.mock("@/components/settings/skills-card", () => ({
  SkillsCard: () => <div data-testid="skills-card" />,
}));

vi.mock("@/components/settings/mcp-servers-card", () => ({
  McpServersCard: () => <div data-testid="mcp-servers-card" />,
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
    expect(screen.getByTestId("skills-card")).toBeInTheDocument();
  });
});
