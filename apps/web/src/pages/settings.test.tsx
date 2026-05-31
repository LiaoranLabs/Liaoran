import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "opener", {
      value: null,
      configurable: true,
    });
  });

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

  it("closes MCP OAuth popup callback windows after notifying the opener", () => {
    const opener = { postMessage: vi.fn() };
    Object.defineProperty(window, "opener", {
      value: opener,
      configurable: true,
    });
    const close = vi.spyOn(window, "close").mockImplementation(() => undefined);

    render(
      <MemoryRouter initialEntries={["/settings?mcp=connected"]}>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(opener.postMessage).toHaveBeenCalledWith(
      { type: "liaoran:mcp-oauth-complete", status: "connected" },
      window.location.origin,
    );
    expect(close).toHaveBeenCalled();
  });
});
