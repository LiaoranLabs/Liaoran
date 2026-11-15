import type { AuthEnv, AuthedUser } from "./auth-server";
import { HTTPException } from "hono/http-exception";
import { getAvailableAccount } from "./account-state";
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
  const user = await getAvailableAccount(env.HYPERDRIVE, claims.userId);
  if (!user) throw new HTTPException(401, { message: "Account is unavailable" });
  return {
    user,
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
