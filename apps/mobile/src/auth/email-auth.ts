import { api } from "../api/client";
import { applySession } from "./session";

interface SessionResponse {
  token?: string | null;
}

export async function sendLoginOtp(email: string): Promise<void> {
  await api.post("/auth/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
}

export async function verifyLoginOtp(
  email: string,
  otp: string,
  agreementVersion?: string,
): Promise<void> {
  const res = await api.post<SessionResponse>("/auth/sign-in/email-otp", {
    email,
    otp,
    agreementVersion,
  });
  if (!res.token) {
    throw new Error("Auth response did not include a session token");
  }
  await applySession(res.token);
}
