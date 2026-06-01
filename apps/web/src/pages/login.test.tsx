import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  beforeEach(() => {
    authMock.signInSocial.mockReset();
    authMock.signInEmail.mockReset();
    authMock.signUpEmail.mockReset();
    authMock.signInSocial.mockResolvedValue({});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          emailAndPassword: false,
          socialProviders: ["apple"],
        }),
      })),
    );
  });

  it("renders Apple sign-in and starts the Apple social flow", async () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText("login.continueWithApple"));

    await waitFor(() => {
      expect(authMock.signInSocial).toHaveBeenCalledWith({
        provider: "apple",
        callbackURL: "/onboarding",
      });
    });
  });
});
