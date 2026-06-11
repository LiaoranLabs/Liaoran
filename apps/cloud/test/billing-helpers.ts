import { env } from "cloudflare:test";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getD1Manager } from "../src/lib/d1-manager";
import { provisionUser } from "../src/lib/provision";

// Provisions a fresh user and returns a signed access token for it —
// the shared fixture for billing route tests across providers.
export async function createBillingFixture(sessionId: string): Promise<{
  userId: string;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const d1 = getD1Manager(env);
  const provisioned = await provisionUser(env.liaoran_control, d1, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const token = await signAccessToken(env, {
    userId,
    databaseId: provisioned.databaseId,
    sessionId,
  });
  return { userId, token };
}

export function routeEnv(
  providerEnv: Record<string, string>,
  overrides: Partial<Env> = {},
): Env {
  return {
    ...env,
    ...providerEnv,
    ...overrides,
  } as unknown as Env;
}

export function authedGet(token: string): RequestInit {
  return {
    method: "GET",
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
    },
  };
}

export function authedPost(token: string, body?: unknown): RequestInit {
  return {
    method: "POST",
    headers: {
      Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
