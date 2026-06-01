import { type AuthEnv, type AuthedUser, createAuth } from "./auth-server";

export class UnauthenticatedError extends Error {
  constructor() {
    super("authentication required");
    this.name = "UnauthenticatedError";
  }
}

// Resolves the authenticated user from a Better-Auth session cookie,
// or throws UnauthenticatedError. Decoupled from Hono so the env
// type doesn't have to satisfy Context's invariant Bindings shape.
export async function getAuthedUser(
  env: AuthEnv,
  headers: Headers,
): Promise<AuthedUser> {
  const auth = await createAuth(env);
  const session = await auth.api.getSession({ headers });
  if (!session) throw new UnauthenticatedError();
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  };
}
