/**
 * Passwordless email auth over the Better Auth REST endpoints. Sign-in
 * and sign-up are the same flow: send a code, verify it. Verifying
 * creates a verified account for a new email or signs an existing one
 * in — no password anywhere. The session token from the verify step
 * feeds applySession, which exchanges it for the Liaoran access token
 * and boots the offline runtime.
 */
import { api } from "../api/client";
import { applySession } from "./session";

interface SessionResponse {
  token?: string | null;
}

/** Send the login code (sign-up and sign-in are one flow). */
export async function sendLoginOtp(email: string): Promise<void> {
  await api.post("/auth/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
}

/** Verify the code — signs an existing account in or creates a new
 * verified one — and land the app session. */
export async function verifyLoginOtp(
  email: string,
  otp: string,
): Promise<void> {
  const res = await api.post<SessionResponse>("/auth/sign-in/email-otp", {
    email,
    otp,
  });
  if (!res.token) {
    throw new Error("Auth response did not include a session token");
  }
  await applySession(res.token);
}
