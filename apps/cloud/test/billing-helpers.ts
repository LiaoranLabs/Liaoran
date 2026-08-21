import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../src/db/control/schema";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";

// Provisions a fresh user and returns a signed access token for it —
// the shared fixture for billing route tests across providers.
export async function createBillingFixture(sessionId: string): Promise<{
  userId: string;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const token = await signAccessToken(env, {
    userId,
    sessionId,
  });
  return { userId, token };
}

/** Writes (or clears) the admin quota-override blob on a provisioned
 * user's entitlement row. */
export async function setQuotaOverride(
  userId: string,
  override: Record<string, unknown> | null,
): Promise<void> {
  const controlDb = drizzle(env.liaoran_control, { schema: control });
  await controlDb
    .update(control.userEntitlements)
    .set({
      overrideJson: override == null ? null : JSON.stringify(override),
      updatedAt: new Date(),
    })
    .where(eq(control.userEntitlements.userId, userId));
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
