import type { AuthEnv, AuthedUser } from "./auth-server";
import { assertAccountAvailable } from "./account-state";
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

export async function resolveAuth(
  env: AuthEnv,
  headers: Headers,
): Promise<ResolvedAuth> {
  const accessToken = getAccessTokenFromHeaders(headers);
  if (!accessToken) throw new UnauthenticatedError();

  let claims: AccessTokenClaims;
  try {
    claims = await verifyAccessToken(env, accessToken);
  } catch {
    throw new UnauthenticatedError();
  }
  await assertAccountAvailable(env.HYPERDRIVE, claims.userId);
  return {
    user: {
      id: claims.userId,
      email: claims.email,
      name: claims.name,
    },
    sessionId: claims.sessionId,
    accessTokenClaims: claims,
  };
}

export async function getAuthedUser(
  env: AuthEnv,
  headers: Headers,
): Promise<AuthedUser> {
  return (await resolveAuth(env, headers)).user;
}
