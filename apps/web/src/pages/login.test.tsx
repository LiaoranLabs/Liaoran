import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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

  it("renders the logo, brand name, and slogan", async () => {
    renderLoginPage();

    expect(screen.getByRole("img", { name: "login.logoAlt" })).toHaveAttribute(
      "src",
      "/logo.svg",
    );
    expect(screen.getByRole("heading", { name: "brand.displayName" })).toBeInTheDocument();
    expect(screen.getByText("login.title")).toBeInTheDocument();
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

  it("uses provider-specific OAuth button styling", async () => {
    mockAuthModes(["github", "google", "apple"]);

    renderLoginPage();

    const github = await screen.findByRole("button", {
      name: "login.continueWithGithub",
    });
    const google = screen.getByRole("button", {
      name: "login.continueWithGoogle",
    });
    const apple = screen.getByRole("button", {
      name: "login.continueWithApple",
    });

    expect(github).toHaveAttribute("data-provider", "github");
    expect(github).toHaveClass(
      "bg-oauth-github",
      "justify-center",
      "text-oauth-github-foreground",
    );
    expect(github).not.toHaveClass("justify-start");
    expect(screen.getByText("login.continueWithGithub")).toHaveClass(
      "text-left",
    );
    expect(
      screen.getByText("login.continueWithGithub").parentElement,
    ).toHaveClass("grid", "w-56", "text-left");
    const githubLogo = within(github).getByTestId("oauth-logo-github");
    expect(githubLogo).toHaveAttribute(
      "src",
      "/oauth/github-invertocat-white.svg",
    );
    expect(githubLogo.parentElement).toHaveClass("size-5", "shrink-0");
    expect(githubLogo.parentElement).not.toHaveClass("absolute", "left-4");
    expect(github).not.toHaveTextContent("GH");
    expect(google).toHaveAttribute("data-provider", "google");
    expect(google).toHaveClass(
      "bg-oauth-google",
      "justify-center",
      "text-oauth-google-foreground",
    );
    expect(screen.getByText("login.continueWithGoogle").parentElement).toHaveClass(
      "grid",
      "w-56",
      "text-left",
    );
    expect(within(google).getByTestId("oauth-logo-google")).toHaveAttribute(
      "src",
      "/oauth/google-g.svg",
    );
    expect(google).not.toHaveTextContent(/^Glogin/);
    expect(apple).toHaveAttribute("data-provider", "apple");
    expect(apple).toHaveClass(
      "bg-oauth-apple",
      "justify-center",
      "text-oauth-apple-foreground",
    );
    expect(screen.getByText("login.continueWithApple").parentElement).toHaveClass(
      "grid",
      "w-56",
      "text-left",
    );
    expect(within(apple).getByTestId("oauth-logo-apple")).toHaveAttribute(
      "src",
      "/oauth/apple-logo-white.svg",
    );
    expect(within(apple).getByTestId("oauth-logo-apple")).toHaveClass("size-5");
    expect(
      within(apple).getByTestId("oauth-logo-apple").parentElement,
    ).toHaveClass("size-5", "shrink-0");
    expect(
      within(apple).getByTestId("oauth-logo-apple").parentElement,
    ).not.toHaveClass("absolute", "left-4");
    expect(apple).not.toHaveTextContent(/^Alogin/);
  });

  it("renders OAuth buttons alongside the dev sign-in form", async () => {
    mockAuthModes(["github", "google", "apple"], { emailAndPassword: true });

    renderLoginPage();

    expect(
      await screen.findByPlaceholderText("login.namePlaceholder"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "login.continue" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "login.continueWithGithub" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "login.continueWithGoogle" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "login.continueWithApple" }),
    ).toBeInTheDocument();
  });
});
