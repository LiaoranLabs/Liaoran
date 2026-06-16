import { describe, expect, it, vi } from "vitest";

describe("protected collection startup", () => {
  it("does not fetch protected data endpoints while booting the unauthenticated app", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      location: { origin: "https://liaoran.test" },
      navigator: { language: "en-US" },
    });
    const head = { appendChild: vi.fn() };
    vi.stubGlobal("document", {
      getElementById: vi.fn(() => ({})),
      getElementsByTagName: vi.fn((tagName: string) =>
        tagName === "head" ? [head] : [],
      ),
      createElement: vi.fn(() => ({
        appendChild: vi.fn(),
        setAttribute: vi.fn(),
        styleSheet: undefined,
      })),
      createTextNode: vi.fn((text: string) => ({ text })),
    });
    const get = vi.fn().mockResolvedValue([]);
    vi.doMock("@/api/client", () => ({
      api: {
        get,
        post: vi.fn(),
        patch: vi.fn(),
        delete: vi.fn(),
      },
    }));
    vi.doMock("@/lib/posthog", () => ({
      identifyPostHogUser: vi.fn(),
      initPostHog: vi.fn(),
    }));
    vi.doMock("react-dom/client", () => ({
      createRoot: vi.fn(() => ({ render: vi.fn() })),
    }));

    await import("../main");

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(get).not.toHaveBeenCalled();
  });
});
