import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./login";

const authMock = vi.hoisted(() => ({
  signInSocial: vi.fn(),
  signInEmail: vi.fn(),
  signUpEmail: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  signIn: {
    social: authMock.signInSocial,
    email: authMock.signInEmail,
  },
  signUp: {
    email: authMock.signUpEmail,
  },
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

describe("LoginPage social providers", () => {
  function renderLoginPage() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/login"]}>
          <LoginPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  function mockAuthModes(
    socialProviders: string[],
    options: { emailAndPassword?: boolean } = {},
  ) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          emailAndPassword: options.emailAndPassword ?? false,
          socialProviders,
        }),
      })),
    );
  }

  beforeEach(() => {
    authMock.signInSocial.mockReset();
    authMock.signInEmail.mockReset();
    authMock.signUpEmail.mockReset();
    authMock.signInSocial.mockResolvedValue({});
    mockAuthModes(["apple"]);
  });

  it("redirects mobile browsers on liaoran.com to the mobile web login", () => {
    const assign = vi.fn();
    const originalLocation = window.location;
    const originalNavigator = window.navigator;

    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        hostname: "liaoran.com",
        pathname: "/login",
        search: "",
        assign,
      },
    });
    Object.defineProperty(window, "navigator", {
      configurable: true,
      value: {
        ...originalNavigator,
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    });

    try {
      renderLoginPage();
      expect(assign).toHaveBeenCalledWith("https://m.liaoran.com/");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
      Object.defineProperty(window, "navigator", {
        configurable: true,
        value: originalNavigator,
      });
    }
  });

  it("renders Apple sign-in and starts the Apple social flow", async () => {
    renderLoginPage();

    fireEvent.click(await screen.findByText("login.continueWithApple"));

    await waitFor(() => {
      expect(authMock.signInSocial).toHaveBeenCalledWith({
        provider: "apple",
        callbackURL: "/onboarding",
      });
    });
  });

  it("hides all social provider buttons while social login is pending", async () => {
    let resolveSocial: ((value: object) => void) | null = null;
    authMock.signInSocial.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSocial = resolve;
        }),
    );
    mockAuthModes(["github", "google", "apple"]);

    renderLoginPage();

    fireEvent.click(await screen.findByText("login.continueWithGoogle"));

    await waitFor(() => {
      expect(screen.getByTestId("login-submit-loading")).toBeTruthy();
    });
    expect(screen.queryByText("login.continueWithGithub")).toBeNull();
    expect(screen.queryByText("login.continueWithGoogle")).toBeNull();
    expect(screen.queryByText("login.continueWithApple")).toBeNull();

    resolveSocial?.({});
  });

});
