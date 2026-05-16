import { api } from "../api/client";
import { tokens } from "./tokens";

// Mirrors apps/web/src/pages/login.tsx's dev flow: derive a local email
// from the display name, try sign-in, fall back to sign-up. Gated on
// the cloud reporting `emailAndPassword: true` (i.e. IS_DEV=1).
const LOCAL_DOMAIN = "local.liaoran.com";
const LOCAL_PASSWORD = "liaoran-local-auth";

interface SignInResponse {
  user: { id: string; email: string; name: string };
  token: string;
}

function toSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[@\s]+/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .replace(/^-|-$/g, "") || "user"
  );
}

export async function signInDev(displayName: string): Promise<void> {
  const name = displayName.trim();
  if (!name) throw new Error("Display name required");

  const email = `${toSlug(name)}@${LOCAL_DOMAIN}`;

  let result: SignInResponse;
  try {
    result = await api.post<SignInResponse>("/api/auth/sign-in/email", {
      email,
      password: LOCAL_PASSWORD,
    });
  } catch {
    // User doesn't exist — sign up (Better Auth auto-issues a session).
    result = await api.post<SignInResponse>("/api/auth/sign-up/email", {
      name,
      email,
      password: LOCAL_PASSWORD,
    });
  }

  await tokens.setBearer(result.token);
}
