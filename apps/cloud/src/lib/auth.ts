import { type AuthEnv, type AuthedUser, createAuth } from "./auth-server";
import {
  type AccessTokenClaims,
  getAccessTokenFromHeaders,
  verifyAccessToken,
} from "./access-token";

export class UnauthenticatedError extends Error {
  constructor() {
    super("authentication required");
    this.name = "UnauthenticatedError";
  }
}

export type ResolvedAuth = {
  user: AuthedUser;
  sessionId: string;
  accessTokenClaims?: AccessTokenClaims;
};

function readSessionId(session: unknown): string {
  const value = session as
    | {
        session?: { id?: unknown; token?: unknown };
      }
    | null
    | undefined;
  const token = value?.session?.token;
  if (typeof token === "string" && token) return token;
  const id = value?.session?.id;
  if (typeof id === "string" && id) return id;
  return "";
}

// Resolves the authenticated user from a Liaoran access JWT first, then
// falls back to Better-Auth session cookie / bearer auth. Decoupled
// from Hono so the env type doesn't have to satisfy Context's invariant
// Bindings shape.
export async function resolveAuth(
  env: AuthEnv,
  headers: Headers,
): Promise<ResolvedAuth> {
  const accessToken = getAccessTokenFromHeaders(headers);
  if (accessToken) {
    try {
      const claims = await verifyAccessToken(env, accessToken);
      return {
        user: { id: claims.userId, email: "", name: "" },
        sessionId: claims.sessionId,
        accessTokenClaims: claims,
      };
    } catch {
      // A stale or corrupted access token should not block a still-valid
      // Better-Auth session from refreshing it.
    }
  }

  const auth = await createAuth(env);
  const session = await auth.api.getSession({ headers });
  if (!session) throw new UnauthenticatedError();
  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
    },
    sessionId: readSessionId(session) || session.user.id,
  };
}

export async function getAuthedUser(
  env: AuthEnv,
  headers: Headers,
): Promise<AuthedUser> {
  return (await resolveAuth(env, headers)).user;
}
