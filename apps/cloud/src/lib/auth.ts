import type { AuthEnv, AuthedUser } from "./auth-server";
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
  accessTokenClaims: AccessTokenClaims;
};

// Business APIs authenticate only with Liaoran access JWTs. Better Auth
// sessions are accepted by /api/auth/access-token, where they are
// exchanged for this token.
export async function resolveAuth(
  env: AuthEnv,
  headers: Headers,
): Promise<ResolvedAuth> {
  const accessToken = getAccessTokenFromHeaders(headers);
  if (!accessToken) throw new UnauthenticatedError();

  try {
    const claims = await verifyAccessToken(env, accessToken);
    return {
      user: {
        id: claims.userId,
        email: claims.email,
        name: claims.name,
      },
      sessionId: claims.sessionId,
      accessTokenClaims: claims,
    };
  } catch {
    throw new UnauthenticatedError();
  }
}

export async function getAuthedUser(
  env: AuthEnv,
  headers: Headers,
): Promise<AuthedUser> {
  return (await resolveAuth(env, headers)).user;
}
